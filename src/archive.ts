import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type * as Zlib from 'node:zlib';
import { tx, type Db } from './db/db.js';
import { isCompressed, readDecompressedSync } from './adapters/compressed.js';
import { endsLineAt, headFingerprint, readNewLines } from './adapters/jsonl.js';
import { maskBlocks, maskSecrets } from './model/mask.js';

const { zstdCompressSync, zstdDecompressSync } = createRequire(import.meta.url)('node:zlib') as typeof Zlib;

const FP_BYTES = 256;
/** A log that grows adds a little each time; its last chunk is filled up to this size before a new one starts. */
const CHUNK_BYTES = 1024 * 1024;
const YIELD_MS = 20;
const tick = () => new Promise<void>((r) => setImmediate(r));

/* ---------- what is kept of a line ---------- */

/** Copies of whole files and sealed blobs, which agentdash never shows and which are most of a log's size. */
const DROPPED = new Set(['originalFile', 'encrypted_content', 'signature']);
const SECRET_KEY = /(?:key|token|secret|password|passwd|pwd)$/i;
const BASE64 = /^(?:data:[^,]{0,80},)?[A-Za-z0-9+/_=-]+$/;

function clean(v: unknown, key = ''): unknown {
  if (typeof v === 'string') {
    if (v.length > 4000 && BASE64.test(v)) return ''; // a picture
    return SECRET_KEY.test(key) && v !== '' ? '[masked]' : maskSecrets(v);
  }
  if (Array.isArray(v)) {
    // The lines of a diff: a private key goes over several of them.
    if (v.length > 1 && v.every((x) => typeof x === 'string')) {
      const all = v.join('\n');
      const safe = maskBlocks(all);
      if (safe !== all) return safe.split('\n').map((x) => clean(x));
    }
    return v.map((x) => clean(x));
  }
  if (typeof v !== 'object' || v === null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) if (!DROPPED.has(k)) out[k] = clean(x, k);
  return out;
}

/** One log line as the archive keeps it: secrets masked, pictures left out. It always stays one line. */
export function cleanLine(line: string): string {
  if (line === '') return '';
  try { return JSON.stringify(clean(JSON.parse(line))); } catch { return maskSecrets(line).replace(/[\r\n]+/g, ' '); }
}

/* ---------- reading ---------- */

/** The size of an archived log, or null when there is none. It changes whenever the content does. */
export function archivedSize(db: Db, path: string): number | null {
  return (db.prepare('SELECT raw_bytes AS n FROM archive.log WHERE path = ?').get(path) as { n: number } | undefined)?.n ?? null;
}

function readArchive(db: Db, path: string): string | null {
  const log = db.prepare('SELECT id FROM archive.log WHERE path = ?').get(path) as { id: number } | undefined;
  if (!log) return null;
  const parts = db.prepare('SELECT data FROM archive.chunk WHERE log_id = ? ORDER BY seq').all(log.id) as Array<{ data: Uint8Array }>;
  return parts.map((p) => zstdDecompressSync(p.data).toString('utf8')).join('');
}

/** A log as text: the file itself, or its archived copy when the harness has deleted it. Throws when there is neither. */
export function readLog(db: Db, path: string): string {
  try {
    return (isCompressed(path) ? readDecompressedSync(path) : readFileSync(path)).toString('utf8');
  } catch (e) {
    const kept = readArchive(db, path);
    if (kept === null) throw e;
    return kept;
  }
}

/* ---------- writing ---------- */

export interface ArchiveState {
  enabled: boolean;
  /** Logs that have a copy, and how many of them only exist as that copy. */
  logs: number;
  onlyHere: number;
  /** Logs that still have to be copied. */
  waiting: number;
  bytes: number;
  problem: string | null;
}

interface LogRow { id: number; offset: number; size: number; mtime_ms: number; fingerprint: string | null }
interface Due { path: string; size: number; mtime_ms: number }

// OpenCode's logs are copies that agentdash already keeps itself.
const DUE = `FROM source_file s LEFT JOIN archive.log a ON a.path = s.path
    WHERE s.present = 1 AND s.harness <> 'opencode' AND s.last_read_ms IS NOT NULL AND (a.id IS NULL OR a.size <> s.size OR a.mtime_ms <> s.mtime_ms)`;

/** Keeps a masked, compressed copy of every log, because Claude Code deletes its logs after a while. */
export class Archiver {
  private readonly db: Db;
  private readonly isEnabled: () => boolean;
  private readonly saveEnabled: (on: boolean) => void;
  private readonly everyMs: number;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private stopped = false;
  private problem: string | null = null;

  constructor(o: { db: Db; isEnabled: () => boolean; saveEnabled?: (on: boolean) => void; everyMs?: number }) {
    this.db = o.db;
    this.isEnabled = o.isEnabled;
    this.saveEnabled = o.saveEnabled ?? (() => {});
    this.everyMs = o.everyMs ?? 60_000;
  }

  /** Copies what is new now and once a minute from then on. */
  start(): void {
    if (this.stopped || this.timer) return;
    this.timer = setInterval(() => { void this.run(); }, this.everyMs);
    this.timer.unref();
    void this.run();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running;
  }

  /** Turning it off keeps the copies that exist. */
  setEnabled(on: boolean): void {
    this.saveEnabled(on);
    if (on) void this.run();
  }

  state(): ArchiveState {
    const one = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
    return {
      enabled: this.isEnabled(),
      logs: one('SELECT count(*) AS n FROM archive.log'),
      onlyHere: one('SELECT count(*) AS n FROM archive.log a JOIN source_file s ON s.path = a.path WHERE s.present = 0'),
      waiting: one(`SELECT count(*) AS n ${DUE}`),
      bytes: one('SELECT COALESCE(sum(length(data)), 0) AS n FROM archive.chunk'),
      problem: this.problem,
    };
  }

  /** One pass over every log that changed since it was copied. Never throws. */
  run(): Promise<void> {
    this.running ??= this.pass().finally(() => { this.running = null; });
    return this.running;
  }

  private async pass(): Promise<void> {
    if (!this.isEnabled()) return;
    let problem: string | null = null;
    try {
      const due = this.db.prepare(`SELECT s.path, s.size, s.mtime_ms ${DUE} ORDER BY s.mtime_ms`).all() as unknown as Due[];
      for (const d of due) {
        if (this.stopped || !this.isEnabled()) return;
        try { await this.copy(d); } catch (e) {
          // Deleted since the index looked: the copy so far is what is left of it.
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') problem = e instanceof Error ? e.message : String(e);
        }
        await tick();
      }
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
    this.problem = problem;
  }

  private async copy(d: Due): Promise<void> {
    const { db } = this;
    const compressed = isCompressed(d.path);
    const old = db.prepare('SELECT id, offset, size, mtime_ms, fingerprint FROM archive.log WHERE path = ?').get(d.path) as LogRow | undefined;
    // The same test as the index makes: a log that was rewritten is copied again from its start.
    let fresh = !old || compressed || d.size < old.offset
      || old.fingerprint !== (await headFingerprint(d.path, Math.min(FP_BYTES, old.offset)))
      || !(await endsLineAt(d.path, old.offset));
    let offset = fresh ? 0 : old!.offset;
    for (;;) {
      const { lines, newOffset } = await readNewLines(d.path, offset);
      const done = compressed || newOffset === offset || newOffset >= d.size;
      const out: string[] = [];
      let since = performance.now();
      for (const l of lines) {
        out.push(cleanLine(l), '\n');
        if (performance.now() - since < YIELD_MS) continue;
        await tick();
        if (this.stopped) return;
        since = performance.now();
      }
      const fingerprint = compressed ? null : await headFingerprint(d.path, Math.min(FP_BYTES, newOffset));
      // Until the last part is in, the size says that this log is not finished.
      this.save(d, { text: out.join(''), from: offset, offset: newOffset, fingerprint, fresh, done });
      fresh = false;
      offset = newOffset;
      if (done) return;
      await tick();
    }
  }

  private save(d: Due, p: { text: string; from: number; offset: number; fingerprint: string | null; fresh: boolean; done: boolean }): void {
    const { db } = this;
    tx(db, () => {
      db.prepare('INSERT OR IGNORE INTO archive.log (path) VALUES (?)').run(d.path);
      const { id, offset } = db.prepare('SELECT id, offset FROM archive.log WHERE path = ?').get(d.path) as { id: number; offset: number };
      // `agentdash index` beside a running dashboard may have added the same lines; the next pass goes on from there.
      if (!p.fresh && offset !== p.from) return;
      if (p.fresh) {
        db.prepare('DELETE FROM archive.chunk WHERE log_id = ?').run(id);
        db.prepare('UPDATE archive.log SET raw_bytes = 0 WHERE id = ?').run(id);
      }
      const added = Buffer.byteLength(p.text);
      if (added > 0) {
        const last = db.prepare('SELECT seq, raw_bytes, data FROM archive.chunk WHERE log_id = ? ORDER BY seq DESC LIMIT 1').get(id) as
          { seq: number; raw_bytes: number; data: Uint8Array } | undefined;
        const join = last !== undefined && last.raw_bytes < CHUNK_BYTES;
        const text = join ? zstdDecompressSync(last.data).toString('utf8') + p.text : p.text;
        db.prepare('INSERT OR REPLACE INTO archive.chunk (log_id, seq, raw_bytes, data) VALUES (?, ?, ?, ?)')
          .run(id, join ? last.seq : (last?.seq ?? 0) + 1, Buffer.byteLength(text), zstdCompressSync(text));
      }
      db.prepare('UPDATE archive.log SET offset = ?, fingerprint = ?, raw_bytes = raw_bytes + ?, size = ?, mtime_ms = ?, archived_ms = ? WHERE id = ?')
        .run(p.offset, p.fingerprint, added, p.done ? d.size : -1, d.mtime_ms, Date.now(), id);
    });
  }
}
