import type { Db } from '../db/db.js';
import type { Harness } from '../model/types.js';
import { getSignal, putSignal, recordEvent } from './signals.js';
import type { SignalState } from './types.js';

/** What the hook script sends: an allow-list of fields, never prompt text or tool output. */
export interface HookEvent {
  v: 1;
  harness: Harness;
  at: number;
  event: string;
  sessionId: string;
  turnId?: string;
  tool?: string;
  command?: string;
  source?: string;
  reason?: string;
  pid?: number;
}

const STATE: Record<string, SignalState> = {
  SessionStart: 'idle',
  UserPromptSubmit: 'busy',
  PermissionRequest: 'permission',
  PostToolUse: 'busy',
  Stop: 'idle',
  Interrupt: 'idle',
  SessionEnd: 'ended',
};

/** Checks an event that came from outside and drops unknown fields. Null when it is not one of ours. */
export function parseHookEvent(raw: unknown, now: number): HookEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => typeof v === 'string' && v !== '' && v.length <= max;
  if (r.v !== 1 || (r.harness !== 'claude' && r.harness !== 'codex') || !str(r.event, 200) || !str(r.sessionId, 200)) return null;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || r.at <= 0) return null;
  const e: HookEvent = { v: 1, harness: r.harness, at: Math.min(Math.round(r.at), now), event: r.event as string, sessionId: r.sessionId as string };
  for (const k of ['turnId', 'tool', 'command', 'source', 'reason'] as const) if (str(r[k], 2000)) e[k] = r[k] as string;
  if (Number.isInteger(r.pid) && (r.pid as number) > 0) e.pid = r.pid as number;
  return e;
}

const detailOf = (e: HookEvent, state: SignalState) => (state === 'permission' ? e.command ?? e.tool ?? null : null);

/** Turns a hook event into the session's live signal. Returns the session id when its state changed. */
export function applyHook(db: Db, e: HookEvent): string | null {
  const state = Object.hasOwn(STATE, e.event) ? STATE[e.event]! : null;
  if (state === null) return null;
  const id = `${e.harness}:${e.sessionId}`;
  // A session that starts again runs in a new process; its pid follows in a second copy of this event.
  if (e.event === 'SessionStart' && e.pid === undefined && e.at >= (getSignal(db, id)?.sinceMs ?? 0)) {
    db.prepare('UPDATE live_signal SET pid = NULL WHERE session_id = ?').run(id);
  }
  return putSignal(db, id, { state, sinceMs: e.at, detail: detailOf(e, state), pid: e.pid ?? null, source: 'hook' }) ? id : null;
}

/** Keeps an old event as history only. */
export function recordHook(db: Db, e: HookEvent): void {
  const state = Object.hasOwn(STATE, e.event) ? STATE[e.event]! : null;
  if (state !== null) recordEvent(db, `${e.harness}:${e.sessionId}`, state, e.at, 'hook', detailOf(e, state));
}
