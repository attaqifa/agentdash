import { it, expect, beforeEach } from 'vitest';
import { openDb, type Db } from '../src/db/db.js';
import { listSessions, sessionSteps, sessionFiles, sessionCommands } from '../src/queries/session.js';
import { quotaStrip, quotaShare, promptQuotaShares } from '../src/queries/quota.js';
import { daySummary } from '../src/queries/today.js';
import { getSession } from '../src/queries/session.js';
import { rollupSession } from '../src/ingest/rollup.js';
import { ingestFixtures, testTables, T, B, CLAUDE_SID, CODEX_SID, CHILD } from './helpers.js';

let db: Db;
beforeEach(() => { db = openDb(':memory:'); ingestFixtures(db); });
it('lists and filters sessions', () => {
  expect(listSessions(db, {}, testTables).sessions.map((s) => s.id)).toEqual([CODEX_SID, CLAUDE_SID]);
  expect(listSessions(db, { harness: 'codex' }, testTables).total).toBe(1);
  expect(listSessions(db, { hadFailures: true }, testTables).total).toBe(2);
  expect(listSessions(db, { q: 'LOGIN.TEST' }, testTables).sessions.map((s) => s.id)).toEqual([CLAUDE_SID]);
  expect(listSessions(db, { q: 'npm test' }, testTables).total).toBe(2);
  expect(listSessions(db, { from: B }, testTables).sessions.map((s) => s.id)).toEqual([CODEX_SID]);
});
it('nests subagent steps under the step that spawned them', () => {
  const steps = sessionSteps(db, CLAUDE_SID);
  expect(steps).toHaveLength(9);
  expect(steps.filter((s) => s.agentKey === 'a1b2c3d4').map((s) => s.parentStepKey)).toEqual(['toolu_06', 'toolu_06']);
  expect(sessionSteps(db, CODEX_SID).find((s) => s.key === `${CHILD}:cc1`)!.parentStepKey).toBe('sa1');
});
it('links a running subagent before its result arrives', () => {
  db.prepare("UPDATE step SET spawned_agent_key = NULL, end_ms = NULL, result = 'running' WHERE key = 'toolu_06'").run();
  expect(sessionSteps(db, CLAUDE_SID).filter((s) => s.agentKey === 'a1b2c3d4').map((s) => s.parentStepKey)).toEqual(['toolu_06', 'toolu_06']);
});
it('summarizes files and commands', () => {
  expect(sessionFiles(db, CLAUDE_SID).map(({ path, reads, edits, added, removed }) => ({ path, reads, edits, added, removed }))).toEqual([
    { path: 'C:\\work\\demo\\src\\login.test.ts', reads: 0, edits: 1, added: 3, removed: 0 },
    { path: 'C:\\work\\demo\\src\\login.ts', reads: 1, edits: 1, added: 2, removed: 1 }]);
  const cmds = sessionCommands(db, CODEX_SID);
  expect(cmds.map((c) => [c.command, c.exitCode, c.result])).toEqual([['npm test', 1, 'failed'], ['cat src/server.ts', 0, 'ok'], ['git status', 0, 'ok']]);
  expect(cmds[0].durationMs).toBe(5000);
});
it('shows the quota strip with pace, projection and limit hits', () => {
  const claude = quotaStrip(db, T + 1300000).find((r) => r.harness === 'claude')!;
  expect(claude.windows.five_hour).toMatchObject({ usedPct: 100, source: 'api_error', limitHit: true, resetsAt: 1796130000000, projection: null });
  expect(claude.windows.five_hour!.elapsedFraction).toBeCloseTo(0.472222, 5);
  expect(claude.windows.seven_day).toMatchObject({ usedPct: 17, source: 'usage_report', ageMs: 160000, stale: false, projection: null });
  const codex = quotaStrip(db, B + 150000).find((r) => r.harness === 'codex')!;
  expect(codex.windows.five_hour).toMatchObject({ usedPct: 14, source: 'token_count', observedAt: B + 140000, stale: false, projection: { hitsAt: 1796204956500 } });
  expect(codex.windows.five_hour!.elapsedFraction).toBeCloseTo(0.208333, 5);
  expect(codex.windows.seven_day).toMatchObject({ usedPct: 4, projection: { hitsAt: 1796214716000 } });
  const later = quotaStrip(db, B + 150000).find((r) => r.harness === 'claude')!;
  // The limit is newer than the last reading, so it is what was known last, also after the reset.
  expect(later.windows.five_hour).toMatchObject({ usedPct: null, staleReason: 'reset', limitHit: false, wasFull: true, source: 'api_error', resetsAt: 1796130000000 });
  expect(later.windows.seven_day).toMatchObject({ usedPct: 17, stale: true, staleReason: 'old', projection: null, wasFull: false });
});
it('says a window that reset was only read, not full, when no limit came after the reading', () => {
  const put = db.prepare("INSERT INTO quota_snapshot (harness, window, used_pct, resets_at_ms, observed_ms, source) VALUES ('codex', 'five_hour', ?, ?, ?, 'token_count')");
  const far = B + 30 * 86_400_000;
  put.run(40, far + 1000, far);
  const state = (now: number) => quotaStrip(db, now).find((r) => r.harness === 'codex')!.windows.five_hour;
  expect(state(far + 2000)).toMatchObject({ usedPct: null, staleReason: 'reset', observedAt: far, wasFull: false });
  put.run(100, far + 1000, far + 500);
  expect(state(far + 2000)).toMatchObject({ usedPct: null, staleReason: 'reset', observedAt: far + 500, wasFull: true });
});
it('splits quota by session and prompt, and refuses to guess for Claude', () => {
  expect(quotaShare(db, CODEX_SID, 'five_hour')).toMatchObject({ value: 4, mark: 'computed', splitAcross: 1 });
  expect(quotaShare(db, CODEX_SID, 'seven_day').value).toBeCloseTo(1, 9);
  expect(quotaShare(db, CLAUDE_SID, 'five_hour')).toMatchObject({ value: null, mark: 'not_recorded' });
  const p = promptQuotaShares(db, CODEX_SID, 'five_hour');
  expect([p.get(1)!.value, p.get(2)!.value]).toEqual([2, 2]);
});
it('summarizes a day', () => {
  const day = Date.parse('2026-12-01T00:00:00Z');
  expect(daySummary(db, day, day + 86_400_000, testTables)).toMatchObject({
    activeMs: 330000, sessions: 1, prompts: 2, tokens: 157745, linesAdded: 5, linesRemoved: 1, commits: 1, testsRun: 2, testsFailed: 1 });
  expect(daySummary(db, day + 86_400_000, day + 172_800_000, testTables)).toMatchObject({ activeMs: 148000, sessions: 1, tokens: 41400 });
});
it('names the model that has no price or context size', () => {   // Review Focus 5
  const none = { prices: {}, context: {} };
  rollupSession(db, CLAUDE_SID, none);
  const d = getSession(db, CLAUDE_SID, none, 0)!;
  expect(d.apiValueUsd).toMatchObject({ value: null, mark: 'not_recorded', missingModels: ['claude-test-1', 'claude-test-haiku'] });
  expect(d.numbers.apiValueUsd).toMatchObject({ value: null, missingModels: ['claude-test-1', 'claude-test-haiku'] });
  expect(d.numbers.contextFill).toMatchObject({ value: null, mark: 'not_recorded', missingModels: ['claude-test-1'] });
  expect(listSessions(db, {}, none).sessions.find((s) => s.id === CLAUDE_SID)!.apiValueUsd.missingModels).toEqual(['claude-test-1', 'claude-test-haiku']);
  expect(daySummary(db, T - 3600000, T + 86400000, none)).toMatchObject({ apiValueUsd: null, unpricedModels: ['claude-test-1', 'claude-test-haiku', 'gpt-test-1'] });
  expect(getSession(db, CODEX_SID, testTables, 0)!.apiValueUsd.missingModels).toBeUndefined();
});
