import { it, expect } from 'vitest';
import { parseClaudeLine } from '../src/adapters/claude/parse.js';
import { fixtureLines, T } from './helpers.js';

const main = fixtureLines('claude/projects/C--work-demo/11111111-1111-4111-8111-111111111111.jsonl');
const sub = fixtureLines('claude/projects/C--work-demo/11111111-1111-4111-8111-111111111111/subagents/agent-a1b2c3d4.jsonl');
const ev = (n: number) => parseClaudeLine(main[n - 1], n, '');
const has = (n: number, o: object) => expect(ev(n)).toContainEqual(expect.objectContaining(o));
it('reads a human prompt and session metadata', () => {
  has(1, { kind: 'prompt', key: 'u-01', at: T, text: 'Fix the login bug, password=hunter2\nIt fails on submit.' });
  has(1, { kind: 'session_meta', runsInRaw: 'claude-desktop', cwd: 'C:\\work\\demo', branch: 'main', harnessVersion: '2.1.300' });
  expect(ev(2).some((e) => e.kind === 'prompt')).toBe(false);
});
it('reads usage per message and the steps it starts', () => {
  has(3, { kind: 'usage', key: 'msg_A', model: 'claude-test-1', input: 10, output: 5, cacheRead: 20000, cacheWrite5m: 500, cacheWrite1h: 0, contextTokens: 20510, at: T + 2000 });
  has(4, { kind: 'usage', key: 'msg_A', output: 120 });
  has(4, { kind: 'step_start', key: 'toolu_01', type: 'read', tool: 'Read', at: T + 2500, files: [{ path: 'C:\\work\\demo\\src\\login.ts', op: 'read' }] });
  has(8, { kind: 'step_start', key: 'toolu_03', type: 'command', command: 'npm test' });
  has(14, { kind: 'step_start', key: 'toolu_06', type: 'subagent', tool: 'Agent' });
  has(16, { kind: 'step_start', key: 'toolu_07', type: 'other', tool: 'mcp__github__create_issue', mcpServer: 'github' });
});
it('reads results: exit codes, line counts, created files, spawned agents', () => {
  has(5, { kind: 'step_end', key: 'toolu_01', ok: true, at: T + 3000 });
  has(7, { kind: 'step_end', key: 'toolu_02', ok: true, files: [{ path: 'C:\\work\\demo\\src\\login.ts', op: 'edit', added: 2, removed: 1 }] });
  has(9, { kind: 'step_end', key: 'toolu_03', ok: false, exitCode: 1, at: T + 40000 });
  has(12, { kind: 'step_end', key: 'toolu_04', files: [{ path: 'C:\\work\\demo\\src\\login.test.ts', op: 'create', added: 3, removed: 0 }] });
  has(13, { kind: 'step_end', key: 'toolu_05', ok: true, exitCode: 0 });
  has(15, { kind: 'step_end', key: 'toolu_06', ok: true, spawnedAgentKey: 'a1b2c3d4' });
  has(17, { kind: 'step_end', key: 'toolu_07', ok: false });
});
it('reads turn end, compaction, quota and titles', () => {
  has(18, { kind: 'turn_end', at: T + 190000 });
  has(18, { kind: 'usage', key: 'msg_G', cacheWrite1h: 200, contextTokens: 21508 });
  has(19, { kind: 'compaction', key: 's-01', trigger: 'auto', preTokens: 150000, postTokens: 9000, durationMs: 12000, at: T + 300000 });
  expect(ev(20).filter((e) => e.kind === 'quota')).toEqual([
    expect.objectContaining({ window: 'five_hour', usedPct: 42, resetsAt: 1796130000000, source: 'usage_report', at: T + 1140000 }),
    expect.objectContaining({ window: 'seven_day', usedPct: 17, resetsAt: 1796601600000, source: 'usage_report' }),
  ]);
  has(21, { kind: 'quota', window: 'five_hour', usedPct: 100, resetsAt: 1796130000000, source: 'api_error' });
  expect(ev(21).some((e) => e.kind === 'usage' || (e.kind === 'session_meta' && e.model))).toBe(false);
  has(24, { kind: 'session_meta', title: 'Login bug fix', titleSource: 'ai' });
  has(25, { kind: 'session_meta', title: 'Fix login bug', titleSource: 'custom' });
});
it('reads a limit notice without a percent', () => {
  const o = JSON.parse(main[17]);
  o.quotaLimits = { status: 'allowed_warning', rateLimitType: 'seven_day', resetsAt: 1796601600 };
  expect(parseClaudeLine(JSON.stringify(o), 18, '')).toContainEqual(expect.objectContaining({ kind: 'quota', window: 'seven_day', usedPct: null, status: 'allowed_warning', source: 'limit_notice' }));
});
it('turns interrupts into interrupt events, not prompts', () => {
  has(22, { kind: 'prompt', key: 'u-10', text: 'Now add a changelog entry', at: T + 1200000 });
  has(23, { kind: 'interrupt', at: T + 1230000 });
  expect(ev(23).some((e) => e.kind === 'prompt')).toBe(false);
});
it('ignores known kinds and counts unknown ones', () => {
  expect(ev(26)).toEqual([]);
  expect(ev(27)).toEqual([expect.objectContaining({ kind: 'unknown', reason: 'unknown_type' })]);
  expect(ev(28)).toEqual([expect.objectContaining({ kind: 'unknown', reason: 'bad_json' })]);
});
it('gives subagent lines no prompts, turn ends or metadata', () => {
  const all = sub.flatMap((l, i) => parseClaudeLine(l, i + 1, 'a1b2c3d4'));
  expect(all.filter((e) => ['prompt', 'session_meta', 'turn_end'].includes(e.kind))).toEqual([]);
  expect(all).toContainEqual(expect.objectContaining({ kind: 'step_start', key: 'toolu_s2', type: 'command', command: 'git commit -m "wip"' }));
  expect(all.filter((e) => e.kind === 'usage')).toHaveLength(2);
});
