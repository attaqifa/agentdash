import { it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { appendFileSync, mkdtempSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { parseClaudeLine } from '../src/adapters/claude/parse.js';
import { checksOf, reportsTestFailure, isTestCommand, isGitCommit } from '../src/model/commands.js';
import { maskSecrets, ownWords } from '../src/model/mask.js';
import { MIGRATIONS } from '../src/db/schema.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { fileEdits, sessionMessages, stepDetail, lastAgentMessage } from '../src/queries/detail.js';
import { lanes, liveView } from '../src/queries/live.js';
import { sessionFlow, titleOf } from '../src/queries/flow.js';
import { sessionShape } from '../src/queries/shape.js';
import { usageView } from '../src/queries/usage.js';
import { daySummary } from '../src/queries/today.js';
import { listSessions } from '../src/queries/session.js';
import { webFile } from '../src/server/web.js';
import type { SessionStatus } from '../src/live/types.js';
import { CODEX_SID, fixtureLines, ingestFixtures, testTables } from './helpers.js';

const START = new Date(2026, 11, 10, 10).getTime();
const PARENT = 'aaaaaaaa-1111-4111-8111-111111111111';
const FORK = 'bbbbbbbb-1111-4111-8111-111111111111';
const OTHER = 'cccccccc-1111-4111-8111-111111111111';
const id = (k: string) => `claude:${k}`;

/** A small Claude log writer: every call adds one line, ten seconds after the previous one. */
function log(session: string, prefix: string) {
  const lines: string[] = [];
  let n = 0;
  const add = (o: object) => lines.push(JSON.stringify({ uuid: `${prefix}-${n}`, timestamp: new Date(START + n++ * 10_000).toISOString(), sessionId: session, cwd: 'C:\\work\\demo', ...o }));
  const usage = { input_tokens: 100, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  return {
    lines,
    prompt: (text: string) => add({ type: 'user', turnOrigin: 'human', message: { role: 'user', content: text } }),
    say: (text: string) => add({ type: 'assistant', message: { id: `m-${prefix}-${n}`, model: 'claude-test-1', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage } }),
    tool: (key: string, name: string, input: object, output: string, extra: object = {}) => {
      add({ type: 'assistant', message: { id: `m-${prefix}-${n}`, model: 'claude-test-1', content: [{ type: 'tool_use', id: key, name, input }], usage } });
      add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: key, content: output }] }, ...extra });
    },
  };
}

async function indexed(): Promise<Db> {
  const home = mkdtempSync(path.join(os.tmpdir(), 'ad-dash-'));
  const dir = path.join(home, 'projects', 'C--work-demo');
  mkdirSync(dir, { recursive: true });
  const a = log(PARENT, 'a');
  a.prompt('<system-reminder>noise</system-reminder>\nFix the login');
  a.tool('t-read', 'Read', { file_path: 'C:\\work\\demo\\a.ts' }, 'const token = "sk-ant-abcdefgh1234"');
  a.tool('t-plan', 'mcp__ccd_turn__update_plan', { items: [] }, 'ok');
  a.tool('t-edit', 'Edit', { file_path: 'C:\\work\\demo\\a.ts' }, 'done',
    { toolUseResult: { filePath: 'C:\\work\\demo\\a.ts', structuredPatch: [{ newStart: 4, lines: [' x', '-old', '+new', '+more'] }] } });
  a.tool('t-test', 'Bash', { command: 'npm test | tail -5', description: 'Run the tests' }, ' Test Files  1 failed | 3 passed (4)\n      Tests  2 failed | 9 passed (11)', { toolUseResult: { stdout: '' } });
  a.say('Two tests still fail.');
  writeFileSync(path.join(dir, `${PARENT}.jsonl`), a.lines.join('\n') + '\n');
  // The fork's log holds a copy of the parent's history, then its own turn.
  const f = log(FORK, 'f');
  f.lines.push(JSON.stringify({ type: 'derived-from', sessionId: FORK, sessions: [{ type: 'claude_code_session', id: PARENT, via: 'fork' }] }), ...a.lines.map((l) => l.replaceAll(PARENT, FORK)));
  f.prompt('Try another way');
  f.say('Done.');
  writeFileSync(path.join(dir, `${FORK}.jsonl`), f.lines.join('\n') + '\n');
  const o = log(OTHER, 'o');
  o.prompt('Change the same file');
  o.tool('o-edit', 'Edit', { file_path: 'c:/work/demo/A.ts' }, 'done', { toolUseResult: { filePath: 'c:/work/demo/A.ts', structuredPatch: [] } });
  writeFileSync(path.join(dir, `${OTHER}.jsonl`), o.lines.join('\n') + '\n');
  const db = openDb(':memory:');
  await new Engine({ db, adapters: [createClaudeAdapter(home)], tables: testTables }).syncAll();
  return db;
}
const status = (kinds: Record<string, SessionStatus['kind']>) => (s: string): SessionStatus | null =>
  kinds[s] ? { kind: kinds[s], sinceMs: START, detail: null, basis: 'hook' } : null;

it.each([
  ' Test Files  1 failed | 26 passed (27)', '      Tests  3 failed (3)', 'Tests:       1 failed, 4 passed, 5 total', 'ℹ fail 2', '# fail 1',
  '\u001b[31m      Tests  1 failed\u001b[39m | 2 passed (3)', '==== 2 failed, 5 passed in 1.23s ====', '  1 failed\n  [chromium] a.spec.ts', 'test result: FAILED. 1 passed; 1 failed', '--- FAIL: TestLogin (0.00s)', '12 examples, 1 failure',
])('reads a failure in %j', (t) => expect(reportsTestFailure(t)).toBe(true));
it.each([' Test Files  27 passed (27)', 'ℹ fail 0', '# fail 0', '5 passed in 1.2s', 'shows "2 failed" in the list', '3 examples, 0 failures', ''])('reads no failure in %j', (t) => expect(reportsTestFailure(t)).toBe(false));

it('does not take text fed to a command for a command', () => {
  expect(isTestCommand("cat > a.sh <<'EOF'\nnpm test\nEOF")).toBe(false);
  expect(isGitCommit("cat > a.sh <<'EOF'\ngit commit -m x\nEOF\nls")).toBe(false);
  expect(isTestCommand("cat > a.sh <<'EOF'\nls\nEOF\nnpm test")).toBe(true);
  expect(isTestCommand('cd app\nnpm test')).toBe(true);
});
it('keeps what the user typed out of the blocks around it', () => {
  expect(ownWords('<system-reminder>a\nb</system-reminder>\nFix it').trim()).toBe('Fix it');
  expect(ownWords('<command-message>x</command-message>\n<command-name>/context</command-name>')).toBe('/context');
  expect(ownWords('a < b')).toBe('a < b');
  expect(ownWords('<system-reminder>only</system-reminder>')).toBe('<system-reminder>only</system-reminder>');
});

it('marks a piped test run as failed and keeps its label', async () => {
  const db = await indexed();
  const s = listSessions(db, {}, testTables).sessions.find((x) => x.id === id(PARENT))!;
  expect(s).toMatchObject({ title: 'Fix the login', testsRun: 1, testsFailed: 1, lastTest: 'failed', linesAdded: 2, linesRemoved: 1, forkedFrom: null });
  expect(db.prepare("SELECT label, result, exit_code FROM step WHERE session_id = ? AND key = 't-test'").get(id(PARENT))).toEqual({ label: 'Run the tests', result: 'failed', exit_code: 0 });
  expect(sessionShape(db, id(PARENT))).toBe('reT');
});
it('counts copied history of a fork once', async () => {
  const db = await indexed();
  expect(listSessions(db, {}, testTables).sessions.find((x) => x.id === id(FORK))!.forkedFrom).toBe(id(PARENT));
  const day = daySummary(db, START - 1000, START + 3_600_000, testTables);
  // The parent makes 5 calls, the fork 1 of its own, the third session 1; every call is 200 tokens.
  expect(day).toMatchObject({ sessions: 3, prompts: 3, tokens: 1400, testsRun: 1, testsFailed: 1, linesAdded: 2 });
  const u = usageView(db, START + 3_600_000, 7, testTables);
  expect(u.days).toHaveLength(7);
  expect(u.days.at(-1)).toMatchObject({ day: '2026-12-10', prompts: 3, testsRun: 1, testsFailed: 1, tokens: { claude: 1400, codex: 0, opencode: 0 } });
  expect(u.days.reduce((n, d) => n + d.activeMs.claude, 0)).toBe(day.activeMs);
  expect(u.pricedUsd).toBeCloseTo(day.apiValueUsd!, 9);
  expect(u.sessions).toBe(3);
  const l = lanes(db, START - 1000, START + 3_600_000, START + 3_600_000, () => null);
  expect(l.map((x) => [x.id, x.work.length, x.failures.length]).sort()).toEqual([[id(PARENT), 1, 1], [id(FORK), 1, 0], [id(OTHER), 1, 0]].sort());
});
it('shows open sessions with their current prompt, last message and shared files', async () => {
  const db = await indexed();
  const v = liveView(db, START + 600_000, testTables, status({ [id(PARENT)]: 'your_turn', [id(OTHER)]: 'running' }));
  expect(v.sessions.map((s) => s.id)).toEqual([id(OTHER), id(PARENT)]);
  const p = v.sessions[1]!;
  expect(p.prompt!.steps.map((s) => s.key)).toEqual(['t-read', 't-edit', 't-test']);
  expect(p.lastMessage).toMatchObject({ role: 'agent', text: 'Two tests still fail.' });
  expect(v.overlaps).toEqual([{ kind: 'file', path: expect.stringMatching(/a\.ts$/i), sessionIds: [id(OTHER), id(PARENT)] }]);
});
it('warns when two agents work in one folder', async () => {
  const db = await indexed();
  const v = liveView(db, START + 600_000, testTables, status({ [id(FORK)]: 'running', [id(OTHER)]: 'running' }));
  expect(v.overlaps.find((o) => o.kind === 'folder')).toMatchObject({ path: 'C:\\work\\demo' });
});
it('reads a step and the conversation back from the log, masked', async () => {
  const db = await indexed();
  expect(stepDetail(db, id(PARENT), 't-read')!.output).toEqual({ text: 'const token = [masked]', cut: false });
  expect(stepDetail(db, id(PARENT), 't-edit')).toMatchObject({ output: null, diffs: [{ lines: ['@@ line 4', ' x', '-old', '+new', '+more'] }] });
  expect(stepDetail(db, id(PARENT), 't-test')!.input!.text).toBe('npm test | tail -5');
  expect(stepDetail(db, id(PARENT), 'nope')).toBeNull();
  expect(sessionMessages(db, id(PARENT)).messages.map((m) => [m.role, m.text])).toEqual([['user', 'Fix the login'], ['agent', 'Two tests still fail.']]);
  expect(lastAgentMessage(db, id(FORK))!.text).toBe('Done.');
});
it('reads a Codex step and its diff', () => {
  const db = openDb(':memory:');
  ingestFixtures(db);
  // Without a registered log only what the index holds is left.
  expect(stepDetail(db, CODEX_SID, 'ce1')).toMatchObject({ sourceMissing: true, input: { text: 'cat src/server.ts' } });
});
it('serves only the files of the dashboard', () => {
  for (const p of ['/', '/style.css', '/app.js', '/icon.svg']) expect(webFile(p)!.file.length).toBeGreaterThan(0);
  // A file that is not on the list would leave the page blank.
  for (const p of readdirSync(new URL('../web/', import.meta.url))) if (p !== 'index.html') expect(webFile(`/${p}`), p).not.toBeNull();
  for (const p of ['/index.html', '/../package.json', '/web/app.js', '/constructor']) expect(webFile(p)).toBeNull();
});
it('does not count the summary after a compaction as a prompt', () => {
  const line = (extra: object) => JSON.stringify({ type: 'user', uuid: 'x', turnOrigin: 'human', message: { role: 'user', content: 'This session is being continued' }, ...extra });
  const prompts = (l: string) => parseClaudeLine(l, 1, '').filter((e) => e.kind === 'prompt');
  expect(prompts(line({}))).toHaveLength(1);
  expect(prompts(line({ isCompactSummary: true }))).toHaveLength(0);
});
it('takes the typed request out of a Codex prompt with attached files', () => {
  expect(ownWords('# Files mentioned by the user:\n\n## a.png: C:/a.png\n\n## My request:\nFix the header\n')).toBe('Fix the header');
  expect(ownWords('# Plan\nDo it')).toBe('# Plan\nDo it');
});

it.each([
  ['npm test | tail -5', 'test'], ['cd app && npx tsc --noEmit', 'types'], ['npm run typecheck', 'types'], ['pnpm lint', 'lint'], ['npm run build', 'build'],
  ['grep -rn "npm run build" docs', null], ['cat tsc.log', null], ['ls', null],
])('knows which check %j runs', (c, family) => expect(checksOf(c)[0] ?? null).toBe(family));
it('takes a title from the first sentence of a message', () => {
  expect(titleOf('## Plan\nI will fix the **login** in `auth.ts` first. Then the tests.')).toBe('Plan I will fix the login in auth.ts first');
  expect(titleOf('Good. The build is broken by one import. More.')).toBe('Good. The build is broken by one import');
  expect(titleOf(`${'word '.repeat(60)}`)).toMatch(/^.{100,150}…$/);
});

/** One session whose log can grow. */
async function story() {
  const home = mkdtempSync(path.join(os.tmpdir(), 'ad-flow-'));
  const dir = path.join(home, 'projects', 'C--work-demo');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${PARENT}.jsonl`);
  const db = openDb(':memory:');
  const engine = new Engine({ db, adapters: [createClaudeAdapter(home)], tables: testTables });
  const l = log(PARENT, 'p');
  let written = 0;
  const save = async () => { appendFileSync(file, l.lines.slice(written).map((x) => x + '\n').join('')); written = l.lines.length; await engine.syncAll(); return sessionFlow(db, id(PARENT)); };
  return { l, save, file, db };
}
it('splits a prompt into chapters at what the agent said', async () => {
  const { l, save, db } = await story();
  l.tool('early', 'Bash', { command: 'ls' }, 'a.ts');
  l.prompt('Fix the login');
  l.tool('k1', 'Read', { file_path: 'C:\\work\\demo\\a.ts' }, 'x');
  l.say('The token is read too late, so I move that line up. token=abc123');
  l.tool('k2', 'Edit', { file_path: 'C:\\work\\demo\\a.ts' }, 'done');
  l.tool('k3', 'Bash', { command: 'npm run build' }, 'ok');
  let f = await save();
  expect(f.prompts.map((p) => [p.seq, p.text, p.answer])).toEqual([[0, 'Started without a prompt', null], [1, 'Fix the login', null]]);
  expect(f.chapters.map((c) => [c.seq, c.title, c.keys])).toEqual([
    [0, '', ['early']], [1, '', ['k1']], [1, 'The token is read too late, so I move that line up', ['k2', 'k3']]]);
  expect(f.steps.map((s) => [s.kind, s.family])).toEqual([['command', null], ['read', null], ['edit', null], ['check', 'build']]);
  expect(JSON.stringify(f)).not.toContain('abc123');
  // The log grows: only what is new is read, and the last message becomes the answer.
  l.say('Done, the login works again.');
  f = await save();
  expect(f.prompts[1]!.answer!.text).toBe('Done, the login works again.');
  expect(f.chapters).toHaveLength(3);
  const live = liveView(db, START + 600_000, testTables, status({ [id(PARENT)]: 'running' })).sessions[0]!.prompt!;
  expect(live.chapters.map((c) => c.keys)).toEqual([['k1'], ['k2', 'k3']]);
});
it('names a chapter after a step of the plan when the agent changes step in silence', async () => {
  const { l, save } = await story();
  l.prompt('Go');
  l.tool('p1', 'mcp__ccd_turn__update_plan', { items: [{ content: 'Read the parser', status: 'in_progress' }, { content: 'Write the tests', status: 'pending' }] }, 'ok');
  l.tool('k1', 'Read', { file_path: 'a.ts' }, 'x');
  l.tool('p2', 'mcp__ccd_turn__update_plan', { advance: true }, 'ok');
  l.tool('k2', 'Edit', { file_path: 'b.ts' }, 'done');
  expect((await save()).chapters.map((c) => [c.title, c.keys])).toEqual([['Read the parser', ['k1']], ['Write the tests', ['k2']]]);
});
it('keeps the to-do list of the agent up to date', async () => {
  const { l, save, db } = await story();
  l.prompt('Go');
  l.tool('p1', 'mcp__ccd_turn__update_plan', { items: [{ content: 'Read token=abc123', status: 'in_progress' }, { content: 'Test', status: 'pending' }, { content: 'Ship', status: 'odd' }] }, 'ok');
  l.tool('p2', 'mcp__ccd_turn__update_plan', { advance: true }, 'ok');
  const states = (f: { plan: { items: Array<{ status: string }> } | null }) => f.plan?.items.map((x) => x.status);
  const f = await save();
  expect(states(f)).toEqual(['completed', 'in_progress', 'pending']);
  expect(JSON.stringify(f.plan)).not.toContain('abc123');
  l.tool('p3', 'mcp__ccd_turn__wrap_up', { recap: 'x' }, 'ok');
  expect(states(await save())).toEqual(['completed', 'completed', 'completed']);
  l.tool('p4', 'TodoWrite', { todos: [{ content: 'One', status: 'in_progress', activeForm: 'Doing one' }] }, 'ok');
  expect(states(await save())).toEqual(['in_progress']);
  // The list of an earlier prompt is not the plan of a new one.
  l.prompt('Next');
  await save();
  expect(liveView(db, START + 600_000, testTables, status({ [id(PARENT)]: 'running' })).sessions[0]!.prompt!.plan).toBeNull();
});
it('reads back to the start of a prompt with megabytes of output', async () => {
  const { l, save, db } = await story();
  l.prompt('Go');
  l.say('First I look at the pictures.');
  l.tool('p1', 'mcp__ccd_turn__update_plan', { items: [{ content: 'Look', status: 'in_progress' }] }, 'ok');
  for (const k of ['k1', 'k2', 'k3', 'k4', 'k5']) l.tool(k, 'Read', { file_path: `${k}.png` }, 'x'.repeat(1_800_000));
  await save();
  const p = liveView(db, START + 600_000, testTables, status({ [id(PARENT)]: 'running' })).sessions[0]!.prompt!;
  expect(p.plan?.items).toEqual([{ text: 'Look', status: 'in_progress' }]);
  expect(p.chapters[0]!.title).toBe('First I look at the pictures');
});
it('judges every check of a combined command by itself', async () => {
  const { l, save } = await story();
  const run = 'npm run typecheck | tail -3; npm test | tail -5';
  l.prompt('Go');
  l.tool('k1', 'Bash', { command: run }, 'a.ts(1,2): error TS2322: Bad\n      Tests  9 passed (9)');
  l.tool('k2', 'Bash', { command: run }, '      Tests  1 failed | 8 passed (9)');
  l.tool('k3', 'Bash', { command: run }, '      Tests  9 passed (9)');
  l.tool('k4', 'Bash', { command: 'npm test' }, '      Tests  9 passed (9)');
  expect((await save()).steps.map((s) => [s.family, s.result, s.checks])).toEqual([
    ['types', 'failed', [['test', 'ok'], ['types', 'failed']]],
    ['test', 'failed', [['test', 'failed']]],
    ['test', 'ok', [['test', 'ok'], ['types', 'ok']]],
    ['test', 'ok', null]]);
});
it('collects every change to one file', async () => {
  const { l, save, db } = await story();
  const patch = (line: string) => ({ toolUseResult: { filePath: 'C:\\work\\demo\\a.ts', structuredPatch: [{ newStart: 1, lines: [line] }] } });
  l.prompt('Go');
  l.tool('k1', 'Edit', { file_path: 'C:\\work\\demo\\a.ts' }, 'done', patch('+one'));
  l.tool('k2', 'Read', { file_path: 'C:\\work\\demo\\a.ts' }, 'x');
  l.tool('k3', 'Edit', { file_path: 'C:\\work\\demo\\a.ts' }, 'done', patch('+two'));
  l.lines.push(...[{ type: 'assistant', uuid: 'x1', content: [{ type: 'tool_use', id: 'k4', name: 'Edit', input: { file_path: 'C:\\work\\demo\\a.ts' } }], role: 'assistant' }, { type: 'user', uuid: 'x2', content: [{ type: 'tool_result', tool_use_id: 'k4', is_error: true, content: 'String not found' }], role: 'user' }]
    .map(({ type, uuid, content, role }) => JSON.stringify({ ...JSON.parse(l.lines.at(-1)!), toolUseResult: undefined, type, uuid, message: { ...(role === 'assistant' ? { id: 'mx', model: 'claude-opus-5-5' } : {}), role, content } })));
  await save();
  const r = fileEdits(db, id(PARENT), 'C:\\work\\demo\\a.ts');
  expect(r.edits.map((e) => [e.key, e.diff.lines])).toEqual([['k1', ['@@ line 1', '+one']], ['k3', ['@@ line 1', '+two']]]);
  expect(fileEdits(db, id(PARENT), 'C:\\work\\demo\\a.ts', 1)).toMatchObject({ total: 2, edits: [{ key: 'k3' }] });
  expect(fileEdits(db, id(PARENT), 'nope.ts')).toEqual({ total: 0, edits: [], sourceMissing: false });
});
it('sorts and searches the list of sessions', async () => {
  const db = await indexed();
  const ids = (f: object) => listSessions(db, f, testTables).sessions.map((s) => s.id);
  expect(ids({ sort: 'lines' }).at(-1)).toBe(id(OTHER));
  expect(ids({ sort: 'lines-asc' })[0]).toBe(id(OTHER));
  db.prepare('UPDATE session SET start_ms = start_ms - 60000 WHERE id = ?').run(id(FORK));
  expect(ids({ sort: 'start-asc' })[0]).toBe(id(FORK));
  expect(ids({ sort: 'start' }).at(-1)).toBe(id(FORK));
  expect(ids({ sort: 'lines; DROP TABLE session' })).toEqual(ids({}));
  expect(ids({ q: 'another way' })).toEqual([id(FORK)]); // words of a later prompt
});
it('leaves a half written line for the next read', async () => {
  const { l, save, file, db } = await story();
  l.prompt('Go');
  l.tool('k1', 'Read', { file_path: 'a.ts' }, 'x');
  await save();
  l.say('Now I write the tests for it.');
  l.tool('k2', 'Edit', { file_path: 'b.ts' }, 'done');
  const line = l.lines.splice(3, 1)[0]!;
  appendFileSync(file, line.slice(0, 40));
  sessionFlow(db, id(PARENT)); // reads up to the middle of the line
  appendFileSync(file, line.slice(40) + '\n');
  expect((await save()).chapters.map((c) => c.title)).toEqual(['', 'Now I write the tests for it']);
});
it('still shows the steps when the log is gone', () => {
  const db = openDb(':memory:');
  ingestFixtures(db);
  const f = sessionFlow(db, CODEX_SID);
  expect(f.sourceMissing).toBe(true);
  expect(f.steps.length).toBeGreaterThan(0);
  expect(f.chapters.flatMap((c) => c.keys)).toHaveLength(f.steps.filter((s) => s.agentKey === '').length);
});

const PEM = ['-----BEGIN RSA PRIVATE KEY-----', 'MIIEpAIBAAKCAQEA1234567890abcdefghij', 'q83vEjRWeJASNFZ4kBI0VniQEjRWeJASNFZ4', '-----END RSA PRIVATE KEY-----'];
it.each([
  `github_pat_${'A1b2'.repeat(10)}`, `sk_live_${'a1B2'.repeat(6)}`, `AIza${'a1B2c'.repeat(7)}`, `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.${'a1B2'.repeat(8)}`,
  PEM.join('\n'), PEM.join('\\n'), PEM.slice(0, 3).join('\n'),
])('masks the secret in %j', (secret) => {
  const out = maskSecrets(`before ${secret} after`);
  expect(out).toMatch(/^before \[masked\]/);
  for (const part of secret.split(/\\n|[\n.]/).filter((p) => !p.startsWith('--'))) expect(out).not.toContain(part);
});
it('masks a key that a diff holds line by line', async () => {
  const { l, save, db } = await story();
  l.prompt('Go');
  l.tool('k1', 'Edit', { file_path: 'a.pem' }, 'done', { toolUseResult: { filePath: 'a.pem', structuredPatch: [{ newStart: 1, lines: [' x', ...PEM.map((p) => `+${p}`), ' y'] }] } });
  await save();
  expect(stepDetail(db, id(PARENT), 'k1')!.diffs[0]!.lines).toEqual(['@@ line 1', ' x', '+[masked]', ' y']);
});
it('does not take the lines of a commit message for commands', () => {
  expect(checksOf('git commit -m "Fix it\n\nnpm test passes; npm run build too"')).toEqual([]);
  expect(isGitCommit('git commit -m "Fix it\n\nnpm test passes"')).toBe(true);
  expect(checksOf("git commit -m @'\nFix\nnpm test\n'@\nnpm run build")).toEqual(['build']);
  expect(isTestCommand("echo it's fine\nnpm test")).toBe(true);
  expect(isTestCommand('npm run build # then\nnpm test')).toBe(true);
});
it('reads every log of a resumed Codex session', async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'ad-resume-'));
  const dir = path.join(home, 'sessions', '2026', '12', '02');
  mkdirSync(dir, { recursive: true });
  const key = CODEX_SID.slice(6);
  const event = (at: string, payload: object) => JSON.stringify({ timestamp: at, type: 'event_msg', payload });
  const item = (at: string, o: object) => event(at, { type: 'item_completed', thread_id: key, turn_id: 't9', started_at_ms: Date.parse(at), completed_at_ms: Date.parse(at), item: o });
  const first = fixtureLines(`codex/sessions/2026/12/02/rollout-2026-12-02T09-00-00-${key}.jsonl`);
  const second = [first[0]!, first[1]!,
    item('2026-12-02T10:00:00.000Z', { type: 'UserMessage', id: 'um9', content: [{ type: 'text', text: 'Go on' }] }),
    ...Array.from({ length: 12 }, () => event('2026-12-02T10:00:01.000Z', { type: 'task_started', turn_id: 't9' }))];
  const files = [`rollout-2026-12-02T09-00-00-${key}.jsonl`, `rollout-2026-12-02T10-00-00-${key}_019a0000-0000-7000-8000-00000000000f.jsonl`].map((n) => path.join(dir, n));
  [first, second].forEach((lines, i) => { writeFileSync(files[i]!, lines.join('\n') + '\n'); utimesSync(files[i]!, 1796202000 + i * 3600, 1796202000 + i * 3600); });
  const db = openDb(':memory:');
  await new Engine({ db, adapters: [createCodexAdapter(home)], tables: testTables }).syncAll();
  expect(db.prepare('SELECT count(*) AS n FROM source_file WHERE session_id = ?').get(CODEX_SID)).toEqual({ n: 2 });
  const d = stepDetail(db, CODEX_SID, 'ce1')!;
  expect(d.sourceMissing).toBe(false);
  expect(d.output).not.toBeNull();
  const said = sessionMessages(db, CODEX_SID).messages.filter((m) => m.role === 'user').map((m) => m.text);
  expect(said[0]).toBe('Add a /health endpoint');
  expect(said.at(-1)).toBe('Go on');
});
it('reads logs again after an upgrade without keeping old rows, and keeps those of logs that are gone', async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'ad-up-'));
  const dir = path.join(home, 'projects', 'C--work-demo');
  mkdirSync(dir, { recursive: true });
  for (const [k, p] of [[PARENT, 'a'], [OTHER, 'o']] as const) {
    const l = log(k, p);
    l.prompt('Go');
    l.say('Done.');
    writeFileSync(path.join(dir, `${k}.jsonl`), l.lines.join('\n') + '\n');
  }
  const file = path.join(home, 'index.db');
  const old = openDb(file, MIGRATIONS.slice(0, 3));
  const at = (k: string) => path.join(dir, `${k}.jsonl`);
  for (const k of [PARENT, OTHER]) {
    old.prepare("INSERT INTO session (id, harness, key) VALUES (?, 'claude', ?)").run(id(k), k);
    old.prepare("INSERT INTO source_file (path, harness, session_id, agent_key, size, mtime_ms, offset, present, last_read_ms) VALUES (?, 'claude', ?, '', 10, 1, 10, 1, 1)").run(at(k), id(k));
    old.prepare("INSERT INTO prompt (session_id, key, seq, start_ms, source_path) VALUES (?, 'summary', 1, ?, ?)").run(id(k), START, at(k));
    old.prepare("INSERT INTO usage (session_id, key, at_ms, output, source_path) VALUES (?, 'old:L5', ?, 7, ?)").run(id(k), START, at(k));
  }
  old.close();
  rmSync(at(OTHER));
  const db = openDb(file);
  await new Engine({ db, adapters: [createClaudeAdapter(home)], tables: testTables }).syncAll();
  const keys = (t: string, k: string) => (db.prepare(`SELECT key FROM ${t} WHERE session_id = ?`).all(id(k)) as Array<{ key: string }>).map((r) => r.key);
  expect([keys('prompt', PARENT), keys('usage', PARENT)]).toEqual([['a-0'], [expect.stringMatching(/^m-a/)]]);
  expect([keys('prompt', OTHER), keys('usage', OTHER)]).toEqual([['summary'], ['old:L5']]);
  db.close();
});
it('judges the type check of a subagent by its own log', async () => {
  const { l, save, file } = await story();
  l.prompt('Go');
  l.tool('t-agent', 'Agent', { description: 'Check types', prompt: 'x' }, 'done', { toolUseResult: { agentId: 'sub1' } });
  const c = log(PARENT, 'c');
  c.tool('c1', 'Bash', { command: 'npx tsc --noEmit | tail -5' }, 'a.ts(1,2): error TS2322: Bad');
  const dir = path.join(path.dirname(file), PARENT, 'subagents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'agent-sub1.jsonl'), c.lines.map((x) => JSON.stringify({ ...JSON.parse(x), isSidechain: true, agentId: 'sub1' }) + '\n').join(''));
  expect((await save()).steps.find((x) => x.key === 'c1')).toMatchObject({ agentKey: 'sub1', family: 'types', result: 'failed' });
});
it('counts the history two forks share once when their parent is gone', async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'ad-twins-'));
  const dir = path.join(home, 'projects', 'C--work-demo');
  mkdirSync(dir, { recursive: true });
  const a = log(PARENT, 'a');
  a.prompt('Go');
  a.say('Done.');
  for (const [k, p] of [[FORK, 'f'], [OTHER, 'o']] as const) {
    const f = log(k, p);
    f.lines.push(JSON.stringify({ type: 'derived-from', sessionId: k, sessions: [{ type: 'claude_code_session', id: PARENT, via: 'fork' }] }), ...a.lines.map((x) => x.replaceAll(PARENT, k)));
    f.prompt('Go on');
    f.say('Done.');
    writeFileSync(path.join(dir, `${k}.jsonl`), f.lines.join('\n') + '\n');
  }
  const db = openDb(':memory:');
  await new Engine({ db, adapters: [createClaudeAdapter(home)], tables: testTables }).syncAll();
  expect(daySummary(db, START - 1000, START + 3_600_000, testTables)).toMatchObject({ prompts: 3, tokens: 600 });
});
it('calls a chapter fixed only when every check that failed in it passed later', async () => {
  // @ts-expect-error The dashboard is plain JavaScript.
  const { prepare } = await import('../web/chapters.js');
  const { l, save } = await story();
  const both = 'npm run typecheck | tail -3; npm test | tail -5';
  l.prompt('Go');
  l.say('First I run every check.');
  l.tool('k1', 'Bash', { command: both }, 'a.ts(1,2): error TS2322: Bad\n      Tests  1 failed | 8 passed (9)');
  l.say('Now I correct the login code.');
  l.tool('k2', 'Edit', { file_path: 'a.ts' }, 'done');
  l.tool('k3', 'Bash', { command: 'npm test' }, '      Tests  9 passed (9)');
  const fixed = (f: object): boolean => prepare(f, { harness: 'claude' }).chapters.find((c: { steps: Array<{ key: string }> }) => c.steps.some((x) => x.key === 'k1')).fixed;
  expect(fixed(await save())).toBe(false);
  l.tool('k4', 'Bash', { command: 'npm run typecheck' }, 'ok');
  expect(fixed(await save())).toBe(true);
});
