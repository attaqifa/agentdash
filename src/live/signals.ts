import type { Db } from '../db/db.js';
import { maskSecrets } from '../model/mask.js';
import type { LiveSignal, SignalState } from './types.js';

interface Row { state: SignalState; since_ms: number; detail: string | null; pid: number | null; source: LiveSignal['source'] }

const rowOf = (db: Db, sessionId: string) =>
  db.prepare('SELECT state, since_ms, detail, pid, source FROM live_signal WHERE session_id = ?').get(sessionId) as Row | undefined;

/** Adds one line to the session's status history, without changing its current signal. */
export function recordEvent(db: Db, sessionId: string, state: SignalState, atMs: number, source: LiveSignal['source'], detail: string | null = null): void {
  db.prepare('INSERT OR IGNORE INTO status_event (session_id, at_ms, state, detail, source) VALUES (?, ?, ?, ?, ?)')
    .run(sessionId, atMs, state, detail === null ? null : maskSecrets(detail), source);
}

/** Ends an open permission wait in the history, for a session that is over. Does nothing when no wait is open. */
export function closeWait(db: Db, sessionId: string, atMs: number): void {
  const last = db.prepare('SELECT state, at_ms AS at, source FROM status_event WHERE session_id = ? ORDER BY at_ms DESC, id DESC LIMIT 1')
    .get(sessionId) as { state: SignalState; at: number; source: LiveSignal['source'] } | undefined;
  if (last?.state === 'permission') recordEvent(db, sessionId, 'ended', Math.max(atMs, last.at), last.source);
}

/**
 * Stores what a harness just reported. True when the session's state or detail changed.
 * A signal older than the stored one only goes to the history: hooks can arrive late.
 */
export function putSignal(db: Db, sessionId: string, s: LiveSignal): boolean {
  const detail = s.detail === null ? null : maskSecrets(s.detail);
  const cur = rowOf(db, sessionId);
  if (cur && s.sinceMs < cur.since_ms) {
    recordEvent(db, sessionId, s.state, s.sinceMs, s.source, detail);
    if (s.pid !== null) db.prepare('UPDATE live_signal SET pid = ? WHERE session_id = ? AND pid IS NULL').run(s.pid, sessionId);
    return false;
  }
  db.prepare(`INSERT INTO live_signal (session_id, state, since_ms, detail, pid, source) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (session_id) DO UPDATE SET state = excluded.state, since_ms = excluded.since_ms, detail = excluded.detail,
        pid = COALESCE(excluded.pid, pid), source = excluded.source`)
    .run(sessionId, s.state, s.sinceMs, detail, s.pid, s.source);
  if (cur && cur.state === s.state && cur.detail === detail) return false;
  recordEvent(db, sessionId, s.state, s.sinceMs, s.source, detail);
  return true;
}

export function getSignal(db: Db, sessionId: string): LiveSignal | null {
  const r = rowOf(db, sessionId);
  return r ? { state: r.state, sinceMs: r.since_ms, detail: r.detail, pid: r.pid, source: r.source } : null;
}

/**
 * Time spent waiting for a permission answer, up to now while the session still waits. Null when the session's status was never observed.
 */
export function permissionWaitMs(db: Db, sessionId: string, now: number): number | null {
  const events = db.prepare('SELECT at_ms AS at, state FROM status_event WHERE session_id = ? ORDER BY at_ms, id').all(sessionId) as
    Array<{ at: number; state: SignalState }>;
  if (events.length === 0) return null;
  // A request nobody saw answered counts only while it is still the current state.
  const open = getSignal(db, sessionId)?.state === 'permission';
  let total = 0;
  events.forEach((e, i) => {
    if (e.state === 'permission') total += Math.max(0, (events[i + 1]?.at ?? (open ? now : e.at)) - e.at);
  });
  return total;
}
