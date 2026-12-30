import path from 'node:path';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { cleanLine } from '../../archive.js';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const json = (s: unknown): Obj => {
  try { const v: unknown = JSON.parse(String(s)); return isObj(v) ? v : {}; } catch { return {}; }
};
const tick = () => new Promise<void>((r) => setImmediate(r));

interface SessionDbRow {
  id: string; parent_id: string | null; fork_session_id: string | null; directory: string; title: string | null; version: string | null;
  model: string | null; time_created: number; time_updated: number; time_busy: number | null; time_idle: number | null; last_seq: number | null;
}
interface MessageRow { id: string; seq: number; type: string; time_created: number; data: string }
interface PartRow { message_id: string; ordinal: number; time_created: number; data: string }
/** What is copied of a session: its row at that time, and the first message that was not finished yet. */
interface Mark { sig: string; from: number }
/** One line of a copy. `id` names the item and `rev` its state, so a line is never written twice. */
interface Line { timestamp: string; type: 'session' | 'message' | 'part'; id: string; rev: string; kind?: string; data: Obj }

/** Its database: OpenCode 2 keeps every session in this one file. */
export const DB_NAME = 'opencode.db';
const SAFE_ID = /^[\w-]+$/;
const iso = (ms: number): string => new Date(ms).toISOString();

/** Opens OpenCode's database without ever writing to it. */
function openReadOnly(file: string): DatabaseSync {
  if (existsSync(`${file}-wal`)) return new DatabaseSync(file, { readOnly: true });
  // OpenCode is closed. Even a reader would leave files next to the database now, unless it is told that nothing changes.
  const url = pathToFileURL(file);
  url.searchParams.set('immutable', '1');
  return new DatabaseSync(url, { readOnly: true });
}

/** Whether a message can still change. An unfinished one is read again. */
function unfinished(type: string, d: Obj): boolean {
  if (type === 'assistant') return typeof d.time?.completed !== 'number' && !d.error && !d.finish;
  if (type === 'shell' || type === 'compaction') return d.status === 'running';
  return false;
}

/**
 * Copies OpenCode's sessions out of its database into one log per session, which only grows, like the logs of the other harnesses.
 * Secrets are masked in the copy. Everything a session did stays in it when OpenCode deletes or shortens the session.
 */
export class OpencodeMirror {
  private readonly db: string;
  private readonly dir: string;
  private readonly stateFile: string;
  private marks: Map<string, Mark> | null = null;
  private readonly written = new Map<string, Set<string>>();
  private stamp = '';

  constructor(home: string, dir: string) {
    this.db = path.join(home, DB_NAME);
    this.dir = dir;
    this.stateFile = path.join(dir, 'state.json');
  }

  fileOf(sessionId: string): string {
    return path.join(this.dir, `${sessionId}.jsonl`);
  }

  /** Copies what is new and returns the ids of the sessions that got new lines. Costs two file checks when nothing changed. */
  async refresh(): Promise<string[]> {
    const stamp = [this.db, `${this.db}-wal`].map((f) => {
      const s = statSync(f, { throwIfNoEntry: false });
      return s ? `${s.size}:${s.mtimeMs}` : '';
    }).join('|');
    if (stamp === '|' || stamp === this.stamp || !existsSync(this.db)) return [];
    const changed: string[] = [];
    let db: DatabaseSync | undefined;
    let whole = true;
    try {
      db = openReadOnly(this.db);
      db.exec('PRAGMA busy_timeout = 1000');
      mkdirSync(this.dir, { recursive: true });
      const marks = this.loadMarks();
      const rows = db.prepare(`SELECT id, parent_id, fork_session_id, directory, title, version, model, time_created, time_updated, time_busy, time_idle,
          (SELECT max(seq) FROM session_message m WHERE m.session_id = s.id) AS last_seq FROM session_v2 s ORDER BY time_created, id`).all() as unknown as SessionDbRow[];
      let moved = false;
      for (const s of rows) {
        if (!SAFE_ID.test(s.id)) continue;
        const sig = [s.title, s.time_updated, s.time_busy, s.time_idle, s.last_seq].join(':');
        const mark = marks.get(s.id);
        if (mark?.sig === sig && existsSync(this.fileOf(s.id))) continue;
        try {
          const { open, from, lines } = this.copy(db, s, existsSync(this.fileOf(s.id)) && mark && mark.from <= (s.last_seq ?? -1) + 1 ? mark.from : 0); // an undo takes messages away
          if (lines > 0) changed.push(s.id);
          // A session at work changes without its row changing, so it is looked at every time.
          marks.set(s.id, { sig: open ? '' : sig, from });
          moved = true;
        } catch {
          whole = false; // the next look tries this session again
        }
        await tick();
      }
      if (moved) this.saveMarks(marks);
    } catch {
      whole = false; // busy, or a format this version does not know
    } finally {
      db?.close();
    }
    if (whole) this.stamp = stamp;
    return changed;
  }

  private copy(db: DatabaseSync, s: SessionDbRow, from: number): { open: boolean; from: number; lines: number } {
    const out: Line[] = [];
    const model = json(s.model).id;
    const about = { id: s.id, parent: s.parent_id, fork: s.fork_session_id, directory: s.directory, title: s.title, version: s.version, model: typeof model === 'string' ? model : null };
    out.push({ timestamp: iso(s.time_created), type: 'session', id: s.id, rev: JSON.stringify(about), data: about });
    const messages = db.prepare('SELECT id, seq, type, time_created, data FROM session_message WHERE session_id = ? AND seq >= ? ORDER BY seq').all(s.id, from) as unknown as MessageRow[];
    const busy = s.time_busy !== null && (s.time_idle === null || s.time_idle < s.time_busy);
    const partsOf = db.prepare('SELECT message_id, ordinal, time_created, data FROM session_part WHERE session_id = ? AND message_id = ? ORDER BY ordinal');
    let next: number | null = null;
    for (const m of messages) {
      const d = json(m.data);
      let open = unfinished(m.type, d);
      // A fork gets new ids for the history it copies, but the times stay, so these ids are the same in both sessions.
      const id = `${m.time_created}.${m.seq}`;
      if (m.type === 'assistant') {
        let running = false;
        const parts = partsOf.all(s.id, m.id) as unknown as PartRow[];
        parts.forEach((p, i) => {
          const x = json(p.data);
          const state = x.type === 'tool' ? x.state?.status : open && i === parts.length - 1 ? 'streaming' : 'done';
          if (x.type === 'reasoning' || state === 'streaming' || typeof state !== 'string') { if (busy && state === 'streaming') running = true; return; }
          if (busy && state === 'running') running = true;
          out.push({ timestamp: iso(x.time?.ran ?? x.time?.created ?? p.time_created), type: 'part', id: `${id}:${p.ordinal}`, rev: state, kind: String(x.type), data: x });
        });
        open ||= running;
      }
      if (open && next === null) next = m.seq;
      if (open && m.type !== 'shell') continue;
      out.push({ timestamp: iso(d.time?.created ?? m.time_created), type: 'message', id, rev: open ? 'running' : 'done', kind: m.type, data: d });
    }
    return { open: busy || next !== null, from: next ?? (messages.at(-1)?.seq ?? from - 1) + 1, lines: this.append(s.id, out) };
  }

  private append(sessionId: string, lines: Line[]): number {
    const file = this.fileOf(sessionId);
    const seen = this.writtenIn(sessionId);
    const isNew = (l: Line): boolean => {
      // The session's own line counts again whenever it differs from the last one; a finished item never goes back.
      if (l.type === 'session') return !seen.has(`session ${JSON.stringify(json(cleanLine(JSON.stringify(l))).data)}`);
      return !seen.has(`${l.type} ${l.id} ${l.rev}`);
    };
    const fresh = lines.filter(isNew).map((l) => cleanLine(JSON.stringify(l.type === 'session' ? { ...l, rev: undefined } : l)));
    if (fresh.length === 0) return 0;
    appendFileSync(file, fresh.map((l) => `${l}\n`).join(''));
    for (const l of fresh) this.remember(seen, l);
    return fresh.length;
  }

  private remember(seen: Set<string>, line: string): void {
    const o = json(line);
    if (o.type === 'session') {
      for (const k of seen) if (k.startsWith('session ')) seen.delete(k);
      seen.add(`session ${JSON.stringify(o.data)}`);
    } else if (typeof o.id === 'string') seen.add(`${o.type} ${o.id} ${o.rev}`);
  }

  private writtenIn(sessionId: string): Set<string> {
    let seen = this.written.get(sessionId);
    if (seen) return seen;
    seen = new Set<string>();
    let text = '';
    try { text = readFileSync(this.fileOf(sessionId), 'utf8'); } catch { /* a new session */ }
    // Cut off while it was being written: close that line, and write its item again.
    if (text !== '' && !text.endsWith('\n')) appendFileSync(this.fileOf(sessionId), '\n');
    for (const l of text.split('\n')) if (l !== '') this.remember(seen, l);
    if (this.written.size > 50) this.written.clear();
    this.written.set(sessionId, seen);
    return seen;
  }

  private loadMarks(): Map<string, Mark> {
    if (this.marks) return this.marks;
    let saved: Obj = {};
    try { saved = json(readFileSync(this.stateFile, 'utf8')); } catch { /* the first time */ }
    this.marks = new Map(Object.entries(saved).filter(([, v]) => isObj(v) && typeof v.sig === 'string' && typeof v.from === 'number') as Array<[string, Mark]>);
    return this.marks;
  }

  private saveMarks(marks: Map<string, Mark>): void {
    const next = `${this.stateFile}.tmp`;
    writeFileSync(next, JSON.stringify(Object.fromEntries(marks)));
    renameSync(next, this.stateFile);
  }
}
