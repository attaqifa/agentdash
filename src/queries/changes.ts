import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Db } from '../db/db.js';
import { maskSecrets } from '../model/mask.js';
import type { StatusOf } from './session.js';

/** A file that changed on disk while a command of the session ran, although no edit tool touched it. */
export interface ScriptChange { path: string; atMs: number; stepKey: string; /** Another open session ran something in the same folder at that moment. */ shared: boolean }

const FRESH_MS = 4000;
const MAX_FILES = 500;
/** A file's time and the log's clock can differ by this much. */
const SLACK_MS = 1000;

/** Only reads: no locks, no hooks, no file system monitor of the repository. Empty when git fails. */
function git(root: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, ...args],
      { timeout: 5000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (e, out) => resolve(e ? '' : out));
  });
}

type Changed = Array<{ path: string; atMs: number }>;
const cache = new Map<string, { at: number; files: Promise<Changed> }>();

async function read(root: string, since: number): Promise<Changed> {
  const [status, log] = await Promise.all([
    git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']),
    git(root, ['log', `--since=${new Date(since).toISOString()}`, '--name-only', '--pretty=format:', '-z']),
  ]);
  const names = new Set([...status.split('\0').map((l) => l.slice(3)), ...log.split('\0').map((l) => l.trim())].filter(Boolean));
  const out = await Promise.all([...names].slice(0, MAX_FILES).map(async (n) => {
    const file = path.join(root, n);
    try { return { path: file, atMs: (await stat(file)).mtimeMs }; } catch { return null; } // deleted
  }));
  return out.filter((f) => f !== null);
}

/** Files of a repository that changed since `since`, uncommitted or committed. */
function changedFiles(root: string, since: number, now: number): Promise<Changed> {
  const k = `${root}|${since}`;
  const known = cache.get(k);
  if (known && now - known.at < FRESH_MS) return known.files;
  if (cache.size > 50) cache.clear();
  const files = read(root, since).then((l) => l.filter((f) => f.atMs >= since));
  cache.set(k, { at: now, files });
  return files;
}

const norm = (p: string): string => p.replaceAll('\\', '/').toLowerCase();

/** What commands of the newest prompt changed. git knows that a file changed; its time tells which command ran then. */
export async function scriptChanges(db: Db, id: string, now: number, statusOf: StatusOf): Promise<ScriptChange[]> {
  const s = db.prepare('SELECT COALESCE(worktree, repo_root) AS root FROM session WHERE id = ?').get(id) as { root: string | null } | undefined;
  const p = db.prepare('SELECT start_ms FROM prompt WHERE session_id = ? AND start_ms IS NOT NULL ORDER BY seq DESC LIMIT 1').get(id) as { start_ms: number } | undefined;
  if (!s?.root || !p) return [];
  const files = await changedFiles(s.root, p.start_ms, now);
  if (files.length === 0) return [];
  const edited = new Set((db.prepare(`SELECT f.path FROM step_file f JOIN step s ON s.session_id = f.session_id AND s.key = f.step_key
      WHERE f.session_id = ? AND f.op <> 'read' AND s.start_ms >= ?`).all(id, p.start_ms) as Array<{ path: string }>).map((f) => norm(f.path)));
  const others = (db.prepare('SELECT id FROM session WHERE id <> ? AND COALESCE(worktree, repo_root) = ?').all(id, s.root) as Array<{ id: string }>)
    .map((r) => r.id).filter((o) => { const st = statusOf(o); return st !== null && st.kind !== 'ended' && st.kind !== 'crashed'; });
  // A command without an end still runs only when it belongs to the newest prompt; an earlier one was interrupted.
  const ran = db.prepare(`SELECT key, type, command FROM step WHERE session_id = ?1 AND type IN ('command', 'edit') AND start_ms <= ?2 + ${SLACK_MS}
      AND (end_ms >= ?2 - ${SLACK_MS} OR (end_ms IS NULL AND start_ms >= COALESCE((SELECT max(start_ms) FROM prompt WHERE session_id = ?1), 0))) ORDER BY start_ms`);
  const wrote = db.prepare(`SELECT f.path FROM step_file f WHERE f.session_id = ? AND f.step_key = ? AND f.op <> 'read'`);
  const out: ScriptChange[] = [];
  for (const f of files) {
    if (edited.has(norm(f.path))) continue;
    const at = Math.round(f.atMs);
    // Of commands that ran side by side, the one that names the file wrote it.
    const mine = (ran.all(id, at) as Array<{ key: string; type: string; command: string | null }>).filter((x) => x.type === 'command');
    const step = mine.find((x) => x.command?.includes(path.basename(f.path))) ?? mine[0];
    if (!step) continue;
    const there = others.flatMap((o) => (ran.all(o, at) as Array<{ key: string; type: string }>).map((x) => ({ ...x, o })));
    // The other session's own edit tool wrote it.
    if (there.some((x) => x.type === 'edit' && (wrote.all(x.o, x.key) as Array<{ path: string }>).some((w) => norm(w.path) === norm(f.path)))) continue;
    out.push({ path: maskSecrets(f.path), atMs: at, stepKey: step.key, shared: there.some((x) => x.type === 'command') });
  }
  return out.sort((a, b) => a.atMs - b.atMs);
}
