import { it, expect } from 'vitest';
import { createCodexParser } from '../src/adapters/codex/parse.js';
import { fixtureLines, B, CHILD } from './helpers.js';

const ROOT = '019a0000-0000-7000-8000-000000000001';
const rootFile = { path: 'root', harness: 'codex' as const, sessionKey: ROOT, agentKey: '' };
const lines = fixtureLines(`codex/sessions/2026/12/02/rollout-2026-12-02T09-00-00-${ROOT}.jsonl`);
const run = (from = 0, to = lines.length, p = createCodexParser(rootFile, null)) =>
  ({ p, ev: lines.slice(from, to).map((l, i) => p.parse(l, from + i + 1)) });
const { ev } = run();
const at = (n: number) => ev[n - 1];
const has = (n: number, o: object) => expect(at(n)).toContainEqual(expect.objectContaining(o));
it('reads session_meta without instructions', () => {
  has(1, { kind: 'session_meta', harnessVersion: '0.176.0', runsInRaw: 'codex-tui', cwd: '/work/demo', branch: 'feat/x', at: B });
  expect(JSON.stringify(at(1))).not.toContain('instructions');
  has(2, { kind: 'session_meta', model: 'gpt-test-1' });
});
it('reads real prompts and skips injected and duplicate ones', () => {
  has(4, { kind: 'prompt', key: 'um1', text: 'Add a /health endpoint', at: B + 2000 });
  expect(at(5)).toEqual([]);
  expect(at(15)).toEqual([]);
  has(17, { kind: 'prompt', key: 'um3', at: B + 120000 });
});
it('reads steps from completed items', () => {
  has(6, { kind: 'step_start', key: 'ce1', type: 'read', tool: 'shell', command: 'cat src/server.ts', at: B + 5000, files: [{ path: '/work/demo/src/server.ts', op: 'read' }] });
  has(6, { kind: 'step_end', key: 'ce1', ok: true, exitCode: 0, at: B + 8000 });
  has(8, { kind: 'step_end', key: 'fc1', ok: true, files: [
    { path: '/work/demo/src/server.ts', op: 'edit', added: 2, removed: 1 },
    { path: '/work/demo/src/health.ts', op: 'create', added: 2, removed: 0 }] });
  has(9, { kind: 'step_start', key: 'mcp1', type: 'other', tool: 'create_issue', mcpServer: 'github' });
  has(9, { kind: 'step_end', key: 'mcp1', ok: false });
  has(10, { kind: 'step_start', key: 'sa1', type: 'subagent', spawnedAgentKey: CHILD, at: B + 15000 });
  has(11, { kind: 'step_end', key: 'ce2', ok: false, exitCode: 1 });
  has(13, { kind: 'step_end', key: 'sa1', ok: true, at: B + 40000 });
});
it('turns cumulative totals into per-event deltas', () => {
  has(7, { kind: 'usage', key: `${ROOT}:L7`, model: 'gpt-test-1', input: 3000, cacheRead: 9000, output: 500, reasoning: 200, cacheWrite5m: 0, contextTokens: 12500, contextWindow: 258400, at: B + 9000 });
  has(12, { kind: 'usage', input: 2000, cacheRead: 6000, output: 700, contextTokens: 8700 });
  has(19, { kind: 'usage', input: 3500, cacheRead: 12000, output: 500, reasoning: 100, contextTokens: 16000 });
  has(7, { kind: 'quota', window: 'five_hour', usedPct: 10, resetsAt: 1796216400000, source: 'token_count' });
  has(7, { kind: 'quota', window: 'seven_day', usedPct: 3, resetsAt: 1796601600000 });
});
it('reads turn ends, compactions, interrupts and unknown lines', () => {
  has(14, { kind: 'turn_end', at: B + 41000 });
  has(18, { kind: 'compaction', key: `${ROOT}:L18`, at: B + 130000 });
  has(20, { kind: 'interrupt', at: B + 150000 });
  expect(at(21)).toEqual([expect.objectContaining({ kind: 'unknown', reason: 'unknown_type' })]);
});
it('resumes from saved state with identical events', () => {
  const first = run(0, 10);
  const saved = JSON.parse(JSON.stringify(first.p.state()));
  const rest = run(10, lines.length, createCodexParser(rootFile, saved));
  expect([...first.ev, ...rest.ev]).toEqual(ev);
  expect(rest.p.olderFormat!()).toBe(false);
});
it('keeps child threads out of prompts and turn ends', () => {
  const child = fixtureLines(`codex/sessions/2026/12/02/rollout-2026-12-02T09-00-16-${CHILD}.jsonl`);
  const p = createCodexParser({ path: 'c', harness: 'codex', sessionKey: ROOT, agentKey: CHILD }, null);
  const all = child.flatMap((l, i) => p.parse(l, i + 1));
  expect(all.filter((e) => ['prompt', 'turn_end', 'session_meta'].includes(e.kind))).toEqual([]);
  expect(all).toContainEqual(expect.objectContaining({ kind: 'step_start', key: `${CHILD}:cc1`, type: 'command', command: 'git status' }));
  expect(all).toContainEqual(expect.objectContaining({ kind: 'usage', key: `${CHILD}:L5`, input: 3000, cacheRead: 1000, output: 200 }));
});

it('counts only new usage in the log of a resumed session, under keys of its own', () => {
  const usage = (n: number) => ({ input_tokens: n, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0, total_tokens: n });
  const line = (total: number, last: number) => JSON.stringify({ timestamp: '2026-12-02T09:00:00.000Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage(total), last_token_usage: usage(last) } } });
  const part = '019a0000-0000-7000-8000-00000000000f';
  const p = createCodexParser({ path: `rollout-${ROOT}_${part}.jsonl`, harness: 'codex', sessionKey: ROOT, agentKey: '' }, null);
  const got = [line(1_000_000, 500), line(1_000_700, 700), line(1_000_700, 700), line(300, 300)].flatMap((l, i) => p.parse(l, i + 1));
  expect(got.map((e) => e.kind === 'usage' && e.input)).toEqual([500, 700, 0, 300]);
  expect(got[0]).toMatchObject({ key: `${ROOT}:${part}:L1` });
});
