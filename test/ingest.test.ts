import { it, expect } from 'vitest';
import { openDb, type Db } from '../src/db/db.js';
import { deleteFileRows } from '../src/ingest/builder.js';
import { rollupSession } from '../src/ingest/rollup.js';
import { ingestFixtures, fixture, testTables, T, B, CLAUDE_SID, CODEX_SID, CHILD } from './helpers.js';

const row = (db: Db, id: string) => ({ ...(db.prepare('SELECT * FROM session WHERE id = ?').get(id) as any) });
it('builds the Claude session from main and subagent logs', () => {
  const db = openDb(':memory:'); ingestFixtures(db);
  expect(row(db, CLAUDE_SID)).toMatchObject({
    runs_in: 'desktop', harness_version: '2.1.300', cwd: 'C:\\work\\demo', branch: 'main', model: 'claude-test-1',
    title: 'Fix login bug', title_source: 'custom', start_ms: T, last_event_ms: T + 1230000, last_turn: 'interrupted',
    prompts: 2, steps: 9, steps_read: 2, steps_edit: 2, steps_command: 3, steps_subagent: 1, steps_other: 1, steps_failed: 2,
    commands: 3, commands_failed: 1, tests_run: 2, tests_failed: 1, files_read: 1, files_changed: 2, lines_added: 5, lines_removed: 1,
    commits: 1, compactions: 1, tok_input: 65, tok_output: 580, tok_cache_read: 156000, tok_cache_write_5m: 900, tok_cache_write_1h: 200,
    context_tokens: 21508, context_window: 200000, context_window_source: 'table', active_ms: 330000, unpriced_models: null });
  expect(row(db, CLAUDE_SID).api_value_usd).toBeCloseTo(0.09419, 9);
});
it('builds the Codex session with its child thread', () => {
  const db = openDb(':memory:'); ingestFixtures(db);
  expect(row(db, CODEX_SID)).toMatchObject({
    runs_in: 'terminal', model: 'gpt-test-1', title: 'Add a /health endpoint', title_source: 'prompt', start_ms: B, last_event_ms: B + 150000,
    prompts: 2, steps: 6, steps_read: 1, steps_edit: 1, steps_command: 2, steps_subagent: 1, steps_other: 1, steps_failed: 2,
    commands: 3, commands_failed: 1, tests_run: 1, tests_failed: 1, files_read: 1, files_changed: 2, lines_added: 4, lines_removed: 1,
    commits: 0, compactions: 1, tok_input: 11500, tok_output: 1900, tok_cache_read: 28000, context_tokens: 16000,
    context_window: 258400, context_window_source: 'recorded', active_ms: 148000, last_turn: 'interrupted' });
  expect(row(db, CODEX_SID).api_value_usd).toBeCloseTo(0.0333, 9);
  expect(db.prepare('SELECT count(*) AS n FROM session').get()).toEqual({ n: 2 });
});
it('fills prompts with order, ends and totals', () => {
  const db = openDb(':memory:'); ingestFixtures(db);
  const p = db.prepare('SELECT seq, key, start_ms, end_ms, first_line, steps, tokens, interrupted FROM prompt WHERE session_id = ? ORDER BY seq');
  expect(p.all(CLAUDE_SID).map((r: any) => ({ ...r }))).toEqual([
    { seq: 1, key: 'u-01', start_ms: T, end_ms: T + 190000, first_line: 'Fix the login bug, password=[masked]', steps: 9, tokens: 157745, interrupted: 0 },
    { seq: 2, key: 'u-10', start_ms: T + 1200000, end_ms: T + 1230000, first_line: 'Now add a changelog entry', steps: 0, tokens: 0, interrupted: 1 }]);
  expect(p.all(CODEX_SID).map((r: any) => [r.key, r.end_ms, r.steps, r.tokens, r.interrupted])).toEqual([
    ['um1', B + 41000, 6, 25400, 0], ['um3', B + 150000, 0, 16000, 1]]);
});
it('gives the same result whatever order files arrive in, and on replay', () => {
  const a = openDb(':memory:'); ingestFixtures(a);
  const b = openDb(':memory:'); ingestFixtures(b, 'reverse'); ingestFixtures(b);
  const q: Record<string, string> = {
    session: 'SELECT * FROM session ORDER BY id', prompt: 'SELECT * FROM prompt ORDER BY session_id, key',
    step: 'SELECT * FROM step ORDER BY session_id, key', step_file: 'SELECT * FROM step_file ORDER BY session_id, step_key, path',
    usage: 'SELECT * FROM usage ORDER BY session_id, key', compaction: 'SELECT * FROM compaction ORDER BY session_id, key',
    quota_snapshot: 'SELECT harness, window, used_pct, resets_at_ms, observed_ms, source, status, session_id, source_path FROM quota_snapshot ORDER BY harness, observed_ms, window, source' };
  for (const sql of Object.values(q)) expect(b.prepare(sql).all()).toEqual(a.prepare(sql).all());
});
it('never stores a secret unmasked', () => {   // Review Focus 4
  const db = openDb(':memory:'); ingestFixtures(db);
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as any[])
    for (const r of db.prepare(`SELECT * FROM ${name}`).all())
      expect(JSON.stringify(r)).not.toContain('hunter2');
});
it('marks API value and context not recorded for an unknown model', () => {   // Review Focus 5
  const db = openDb(':memory:');
  ingestFixtures(db);
  rollupSession(db, CLAUDE_SID, { prices: {}, context: {} });
  expect(row(db, CLAUDE_SID)).toMatchObject({ api_value_usd: null, unpriced_models: 'claude-test-1,claude-test-haiku', context_window: null });
});
it('deletes a file\'s rows but keeps its session', () => {
  const db = openDb(':memory:'); ingestFixtures(db);
  deleteFileRows(db, fixture(`codex/sessions/2026/12/02/rollout-2026-12-02T09-00-16-${CHILD}.jsonl`));
  rollupSession(db, CODEX_SID, testTables);
  expect(row(db, CODEX_SID)).toMatchObject({ steps: 5, tok_cache_read: 27000 });
});
