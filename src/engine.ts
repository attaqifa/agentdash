import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { stat } from 'node:fs/promises';
import type { Db } from './db/db.js';
import { tx } from './db/db.js';
import type { Adapter, AdapterEvent, Harness, SourceFile } from './model/types.js';
import type { Tables } from './metrics/tables.js';
import { endsLineAt, headFingerprint, readNewLines } from './adapters/jsonl.js';
import { isCompressed } from './adapters/compressed.js';
import { applyEvents, deleteFileRows, sessionIdOf } from './ingest/builder.js';
import { rollupSession } from './ingest/rollup.js';

export interface EngineOptions {
  db: Db;
  adapters: Adapter[];
  tables: Tables;
  pollMs?: number;
  rescanMs?: number;
  maxBytes?: number;
  now?: () => number;
}

export interface AdapterHealth {
  harness: Harness;
  found: boolean;
  root: string;
  files: number;
  filesMissing: number;
  linesRead: number;
  linesSkipped: number;
  olderFormatFiles: number;
  lastReadMs: number | null;
  harnessVersion: string | null;
}

interface FileRow {
  path: string;
  harness: Harness;
  session_id: string | null;
  agent_key: string | null;
  size: number;
  mtime_ms: number;
  offset: number;
  lines_read: number;
  lines_skipped: number;
  fingerprint: string | null;
  state_json: string | null;
  present: number;
  last_read_ms: number | null;
}

const FP_BYTES = 256;
const tick = () => new Promise<void>((r) => setImmediate(r));

/** Backfills harness logs into the index and follows them as they grow. */
export class Engine {
  private readonly db: Db;
  private readonly adapters: Adapter[];
  private readonly tables: Tables;
  private readonly pollMs: number;
  private readonly rescanMs: number;
  private readonly maxBytes: number | undefined;
  private readonly now: () => number;
  private walked = false;
  private firstRead: { done: number; total: number } | null = null;
  private readonly listeners: Array<(ids: string[]) => void> = [];
  private watchers: FSWatcher[] = [];
  private timers: NodeJS.Timeout[] = [];
  private queue: Promise<void> = Promise.resolve();
  private pending = false;
  private readonly pendingPaths = new Set<string>();

  constructor(o: EngineOptions) {
    this.db = o.db;
    this.adapters = o.adapters;
    this.tables = o.tables;
    this.pollMs = o.pollMs ?? 2000;
    this.rescanMs = o.rescanMs ?? 10000;
    this.maxBytes = o.maxBytes;
    this.now = o.now ?? Date.now;
  }

  onChange(fn: (sessionIds: string[]) => void): void {
    this.listeners.push(fn);
  }

  /** Runs one job at a time, so two syncs never interleave on the same file. */
  private serial(job: () => Promise<void>): Promise<void> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  /** How far the first walk over every log is, or null once it is done. Until then every total is too low. */
  reading(): { done: number; total: number } | null {
    return this.firstRead && { ...this.firstRead };
  }

  syncAll(): Promise<void> {
    return this.serial(() => this.doSyncAll());
  }

  private async doSyncAll(): Promise<void> {
    if (!this.walked) this.firstRead = { done: 0, total: 0 };
    for (const a of this.adapters) await a.refresh?.();
    const files = this.adapters.flatMap((a) => a.listFiles());
    const listed = new Set(files.map((f) => f.path));
    if (!this.walked) this.firstRead = { done: 0, total: files.length };
    try {
      for (const f of files) {
        await this.syncFile(f);
        if (this.firstRead) this.firstRead.done++;
        await tick();
      }
    } finally {
      this.walked = true;
      this.firstRead = null;
    }
    for (const r of this.knownRows()) {
      if (listed.has(r.path)) continue;
      await this.syncFile(this.fileOfRow(r));
      await tick();
    }
  }

  private syncKnown(): Promise<void> {
    return this.serial(async () => {
      for (const a of this.adapters) for (const f of (await a.refresh?.()) ?? []) await this.syncFile(f);
      for (const r of this.knownRows()) {
        await this.syncFile(this.fileOfRow(r));
        await tick();
      }
    });
  }

  private knownRows(): FileRow[] {
    return this.db.prepare('SELECT * FROM source_file ORDER BY path').all() as unknown as FileRow[];
  }

  private fileOfRow(r: FileRow): SourceFile {
    const sid = r.session_id ?? `${r.harness}:`;
    return { path: r.path, harness: r.harness, sessionKey: sid.slice(r.harness.length + 1), agentKey: r.agent_key ?? '' };
  }

  private adapterFor(h: Harness): Adapter | undefined {
    return this.adapters.find((a) => a.harness === h);
  }

  private emit(ids: Set<string>): void {
    if (ids.size === 0) return;
    const list = [...ids].sort();
    for (const fn of this.listeners) {
      try { fn(list); } catch { /* a listener's error never stops indexing */ }
    }
  }

  private async syncFile(file: SourceFile): Promise<void> {
    const db = this.db;
    const sid = sessionIdOf(file);
    db.prepare(`INSERT OR IGNORE INTO source_file (path, harness, session_id, agent_key) VALUES (?, ?, ?, ?)`)
      .run(file.path, file.harness, sid, file.agentKey);

    // 1. Stat the file.
    let size: number;
    let mtime: number;
    try {
      const st = await stat(file.path);
      size = st.size;
      mtime = Math.round(st.mtimeMs);
    } catch {
      tx(db, () => {
        db.prepare('UPDATE source_file SET present = 0 WHERE path = ?').run(file.path);
        db.prepare(`UPDATE session SET source_exists = 0 WHERE id = ?1
            AND NOT EXISTS (SELECT 1 FROM source_file WHERE session_id = ?1 AND present = 1)`).run(sid);
      });
      return;
    }

    const parserAdapter = this.adapterFor(file.harness);
    if (!parserAdapter) return;
    let row = db.prepare('SELECT * FROM source_file WHERE path = ?').get(file.path) as unknown as FileRow;
    // A compressed log is written once and read whole; its offset counts decompressed bytes, not file bytes.
    const compressed = isCompressed(file.path);
    const readBefore = compressed ? row.last_read_ms !== null : row.offset === size;
    // Unchanged since it was read to the end: nothing to do.
    if (row.present === 1 && row.size === size && row.mtime_ms === mtime && readBefore) return;
    const touched = new Set<string>();

    // 2. Was the file rewritten? A plain log: a changed head, a file shorter than the offset, or an offset
    // no longer on a line end. A compressed log: any change after it was read.
    // A log that was never read, or that an upgrade marked to be read again, must not keep rows of an earlier read.
    const rewritten = row.last_read_ms === null || (compressed
      ? true
      : size < row.offset
        || (row.fingerprint !== null && row.fingerprint !== (await headFingerprint(file.path, Math.min(FP_BYTES, row.offset))))
        || !(await endsLineAt(file.path, row.offset)));
    if (rewritten) {
      tx(db, () => {
        for (const id of deleteFileRows(db, file.path)) touched.add(id);
        db.prepare(`UPDATE source_file SET offset = 0, state_json = NULL, lines_read = 0, lines_skipped = 0, fingerprint = NULL WHERE path = ?`)
          .run(file.path);
        for (const id of touched) rollupSession(db, id, this.tables);
      });
      row = db.prepare('SELECT * FROM source_file WHERE path = ?').get(file.path) as unknown as FileRow;
    }

    // 3–5. Read, apply and commit new complete lines until caught up.
    let offset = row.offset;
    let linesRead = row.lines_read;
    let state: unknown = row.state_json === null ? null : JSON.parse(row.state_json);
    for (;;) {
      const { lines, newOffset } = await readNewLines(file.path, offset, this.maxBytes === undefined ? {} : { maxBytes: this.maxBytes });
      const parser = parserAdapter.createParser(file, state);
      const events: AdapterEvent[] = [];
      let skipped = 0;
      for (let i = 0; i < lines.length; i++) {
        const evs = parser.parse(lines[i]!, linesRead + i + 1);
        for (const e of evs) if (e.kind === 'unknown') skipped++;
        events.push(...evs);
      }
      state = parser.state();
      const newFp = compressed ? null : await headFingerprint(file.path, Math.min(FP_BYTES, newOffset));
      const olderFormat = parser.olderFormat?.() ? 1 : 0;
      tx(db, () => {
        for (const id of applyEvents(db, file, events)) touched.add(id);
        db.prepare(`UPDATE source_file SET offset = ?, lines_read = ?, lines_skipped = lines_skipped + ?, state_json = ?, fingerprint = ?,
            size = ?, mtime_ms = ?, last_read_ms = ?, older_format = ?, present = 1, session_id = ?, agent_key = ? WHERE path = ?`)
          .run(newOffset, linesRead + lines.length, skipped, JSON.stringify(state ?? null), newFp, size, mtime, this.now(), olderFormat,
            sid, file.agentKey, file.path);
        db.prepare('UPDATE session SET source_exists = 1 WHERE id = ?').run(sid);
        for (const id of touched) rollupSession(db, id, this.tables);
      });
      this.emit(touched);
      touched.clear();
      const progressed = newOffset > offset;
      offset = newOffset;
      linesRead += lines.length;
      if (!progressed || compressed || newOffset >= size) break;
    }
  }

  start(): void {
    for (const a of this.adapters) {
      if (!a.detect()) continue;
      try {
        const root = a.root;
        const w = watch(root, { recursive: true }, (_event, name) => this.onWatch(root, name));
        w.on('error', () => {});
        this.watchers.push(w);
      } catch {
        /* polling still covers this adapter */
      }
    }
    const poll = setInterval(() => { void this.syncKnown().catch(() => {}); }, this.pollMs);
    const rescan = setInterval(() => { void this.syncAll().catch(() => {}); }, this.rescanMs);
    poll.unref();
    rescan.unref();
    this.timers.push(poll, rescan);
  }

  /**
   * A watch event. Only .jsonl paths matter: a known log is synced on its own, an unknown one
   * (a new session) triggers a full walk. Other writes under the harness folder are ignored.
   */
  private onWatch(root: string, name: string | Buffer | null): void {
    if (name === null) { this.kick(); return; }
    const full = path.join(root, name.toString());
    if (!full.endsWith('.jsonl') && !full.endsWith('.jsonl.zst')) return;
    const known = this.db.prepare('SELECT 1 AS k FROM source_file WHERE path = ?').get(full);
    if (!known) { this.kick(); return; }
    const first = this.pendingPaths.size === 0;
    this.pendingPaths.add(full);
    if (!first) return;
    void this.serial(async () => {
      const paths = [...this.pendingPaths];
      this.pendingPaths.clear();
      for (const p of paths) {
        const r = this.db.prepare('SELECT * FROM source_file WHERE path = ?').get(p) as unknown as FileRow | undefined;
        if (r) await this.syncFile(this.fileOfRow(r));
        await tick();
      }
    }).catch(() => {});
  }

  /** A watch event: sync now, coalescing a burst of events into one run. */
  private kick(): void {
    if (this.pending) return;
    this.pending = true;
    void this.serial(async () => {
      this.pending = false;
      await this.doSyncAll();
    }).catch(() => {});
  }

  stop(): void {
    for (const w of this.watchers) w.close();
    for (const t of this.timers) clearInterval(t);
    this.watchers = [];
    this.timers = [];
  }

  rebuild(): Promise<void> {
    return this.serial(async () => {
      const db = this.db;
      // Only files still on disk are cleared and re-read; one deleted since the last sync keeps its rows.
      const onDisk: string[] = [];
      for (const r of db.prepare('SELECT path FROM source_file WHERE present = 1').all() as Array<{ path: string }>) {
        try { await stat(r.path); onDisk.push(r.path); } catch { /* the sync below marks it missing */ }
      }
      tx(db, () => {
        for (const r of onDisk.map((p) => ({ path: p }))) {
          deleteFileRows(db, r.path);
          db.prepare(`UPDATE source_file SET offset = 0, state_json = NULL, fingerprint = NULL, lines_read = 0, lines_skipped = 0 WHERE path = ?`)
            .run(r.path);
        }
      });
      await this.doSyncAll();
    });
  }

  health(): AdapterHealth[] {
    return this.adapters.map((a) => {
      const s = this.db.prepare(`SELECT count(*) AS files, COALESCE(sum(present = 0), 0) AS missing, COALESCE(sum(lines_read), 0) AS lr,
          COALESCE(sum(lines_skipped), 0) AS ls, COALESCE(sum(older_format), 0) AS older, max(last_read_ms) AS last
          FROM source_file WHERE harness = ?`).get(a.harness) as { files: number; missing: number; lr: number; ls: number; older: number; last: number | null };
      const v = this.db.prepare(`SELECT harness_version FROM session WHERE harness = ? AND harness_version IS NOT NULL
          ORDER BY last_event_ms DESC LIMIT 1`).get(a.harness) as { harness_version: string } | undefined;
      return {
        harness: a.harness, found: a.detect(), root: a.root, files: s.files, filesMissing: s.missing, linesRead: s.lr,
        linesSkipped: s.ls, olderFormatFiles: s.older, lastReadMs: s.last, harnessVersion: v?.harness_version ?? null,
      };
    });
  }
}
