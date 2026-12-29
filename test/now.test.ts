import { it, expect, beforeEach, vi } from 'vitest';
import { openDb, type Db } from '../src/db/db.js';
import { ALERT_DEFAULTS, type AlertLimits } from '../src/alerts.js';
import { nowView } from '../src/queries/now.js';
import { getSession } from '../src/queries/session.js';
import { permissionWaitMs, putSignal, recordEvent } from '../src/live/signals.js';
import type { SessionStatus, StatusKind } from '../src/live/types.js';
import { ingestFixtures, testTables, CLAUDE_SID, CODEX_SID } from './helpers.js';

const NOW = new Date(2026, 11, 10, 12).getTime();
const HOUR = 3_600_000;
let db: Db; let status: Map<string, SessionStatus>;
const add = (key: string, kind: StatusKind, sinceMs: number, extra: { context?: number; detail?: string; last?: number } = {}) => {
  const id = `codex:${key}`;
  db.prepare(`INSERT INTO session (id, harness, key, start_ms, last_event_ms, context_tokens, context_window) VALUES (?, 'codex', ?, ?, ?, ?, 100)`)
    .run(id, key, sinceMs - 1000, extra.last ?? sinceMs, extra.context ?? 10);
  if (kind !== 'ended') putSignal(db, id, { state: 'busy', sinceMs, detail: null, pid: null, source: 'hook' });
  status.set(id, { kind, sinceMs, detail: extra.detail ?? null, basis: 'hook' });
};
const view = () => nowView(db, NOW, testTables, (id) => status.get(id) ?? null);
beforeEach(() => { db = openDb(':memory:'); status = new Map(); });

it('orders active sessions by what they need', () => {
  const kinds: StatusKind[] = ['idle', 'your_turn', 'running', 'crashed', 'input', 'ended', 'permission'];
  kinds.forEach((k, i) => add(k, k, NOW - i * 1000));
  const v = view();
  expect(v.active.map((s) => s.status!.kind)).toEqual(['permission', 'input', 'running', 'your_turn', 'idle']);
  expect(v.recent.map((s) => s.status!.kind).sort()).toEqual(['crashed', 'ended']);
  expect(v.needsYou.map((n) => n.kind)).toEqual(['permission', 'input', 'your_turn', 'crashed']);
});
it('puts the longest wait first and names what waits', () => {
  add('new', 'permission', NOW - 1000, { detail: 'npm i' });
  add('old', 'permission', NOW - 9000, { detail: 'git push' });
  expect(view().needsYou).toEqual([
    { kind: 'permission', sessionId: 'codex:old', harness: 'codex', sinceMs: NOW - 9000, detail: 'git push' },
    { kind: 'permission', sessionId: 'codex:new', harness: 'codex', sinceMs: NOW - 1000, detail: 'npm i' }]);
});
it('leaves yesterday out of recent, and finds a quiet session that still lives', () => {
  add('yesterday', 'ended', NOW - 20 * HOUR);
  add('today', 'ended', NOW - 5 * HOUR);
  add('open', 'your_turn', NOW - 60 * HOUR);
  const v = view();
  expect(v.recent.map((s) => s.id)).toEqual(['codex:today']);
  expect(v.active.map((s) => s.id)).toEqual(['codex:open']);
});
it('notices a command that failed three times in a row', () => {
  add('a', 'running', NOW);
  const run = (key: string, command: string, ms: number, result: string) => db.prepare(
    "INSERT INTO step (session_id, key, type, command, start_ms, end_ms, result) VALUES ('codex:a', ?, 'command', ?, ?, ?, ?)").run(key, command, ms, ms + 10, result);
  run('0', 'npm test', NOW - 900, 'ok'); run('1', 'npm test', NOW - 800, 'failed'); run('2', 'npm test', NOW - 700, 'failed');
  run('x', 'npm run lint', NOW - 650, 'failed');
  expect(view().needsYou).toEqual([]);
  run('3', 'npm test', NOW - 600, 'failed');
  expect(view().needsYou).toEqual([{ kind: 'repeated_failure', sessionId: 'codex:a', harness: 'codex', sinceMs: NOW - 590, detail: 'npm test' }]);
  run('4', 'npm test', NOW - 500, 'ok');
  expect(view().needsYou).toEqual([]);
});
it('warns about a nearly full context, only in active sessions', () => {
  add('full', 'running', NOW, { context: 80 }); add('fine', 'running', NOW, { context: 79 }); add('over', 'ended', NOW, { context: 95 });
  expect(view().needsYou).toEqual([{ kind: 'context_high', sessionId: 'codex:full', harness: 'codex', sinceMs: NOW, detail: '80%' }]);
});
it('warns when a quota is on course to run out', () => {
  const q = db.prepare("INSERT INTO quota_snapshot (harness, window, used_pct, resets_at_ms, observed_ms, source) VALUES ('claude', 'five_hour', ?, ?, ?, 'status_line')");
  q.run(50, NOW + 4 * HOUR, NOW - 20 * 60_000); q.run(70, NOW + 4 * HOUR, NOW - 60_000);
  expect(view().needsYou).toEqual([{ kind: 'quota_projected', harness: 'claude', sinceMs: NOW - 60_000, detail: 'five_hour' }]);
});
it('measures how long sessions waited for the user', () => {
  ingestFixtures(db);
  const n = (id: string) => getSession(db, id, testTables, NOW)!.numbers;
  // The first prompt ends at T + 190 s, the second starts at T + 1200 s.
  expect(n(CLAUDE_SID).yourTurnWaitMs).toMatchObject({ value: 1_010_000, mark: 'computed' });
  expect(n(CLAUDE_SID).permissionWaitMs).toMatchObject({ value: null, mark: 'not_recorded' });
  putSignal(db, CODEX_SID, { state: 'permission', sinceMs: NOW - 5000, detail: null, pid: null, source: 'hook' });
  expect(n(CODEX_SID).permissionWaitMs).toMatchObject({ value: 5000, mark: 'computed' });
});
it('does not let an old unanswered request grow forever', () => {
  recordEvent(db, 'codex:a', 'permission', 1000, 'hook');
  expect(permissionWaitMs(db, 'codex:a', NOW)).toBe(0);
});
it('does no work on sessions that ended long ago', () => {
  for (let i = 0; i < 300; i++) { add(`old${i}`, 'ended', NOW - 90 * HOUR); putSignal(db, `codex:old${i}`, { state: 'busy', sinceMs: NOW - 90 * HOUR, detail: null, pid: null, source: 'hook' }); }
  add('new', 'running', NOW);
  const prepare = vi.spyOn(db, 'prepare');
  expect(view().active).toHaveLength(1);
  expect(prepare.mock.calls.length).toBeLessThan(60);
});
it('tells about an agent that gives no sign of life, and follows the limits', () => {
  const MIN = 60_000;
  add('busy', 'running', NOW - 20 * MIN, { detail: 'npm run build' });
  add('writing', 'running', NOW - 60 * MIN, { last: NOW - MIN });
  add('done', 'your_turn', NOW - 40 * MIN, { context: 60 });
  expect(view().needsYou.filter((n) => n.kind !== 'your_turn')).toEqual([{ kind: 'stuck', sessionId: 'codex:busy', harness: 'codex', sinceMs: NOW - 20 * MIN, detail: 'npm run build' }]);
  const kinds = (limits: Partial<AlertLimits>) => nowView(db, NOW, testTables, (id) => status.get(id) ?? null, { ...ALERT_DEFAULTS, ...limits }).needsYou.map((n) => n.kind);
  expect(kinds({ stuckMinutes: 30 })).toEqual(['your_turn']);
  expect(kinds({ stuckMinutes: null, contextPct: 60 })).toEqual(['your_turn', 'context_high']);
});
it('tells about a quota that is almost used', () => {
  db.prepare("INSERT INTO quota_snapshot (harness, window, used_pct, resets_at_ms, observed_ms, source) VALUES ('claude', 'five_hour', 93, ?, ?, 'usage_endpoint')").run(NOW + HOUR, NOW - 1000);
  expect(view().needsYou).toEqual([{ kind: 'quota_high', harness: 'claude', sinceMs: NOW - 1000, detail: 'five_hour', usedPct: 93 }]);
  expect(nowView(db, NOW, testTables, () => null, { ...ALERT_DEFAULTS, quotaPct: null }).needsYou).toEqual([]);
});
