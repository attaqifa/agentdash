import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openDb } from '../src/db/db.js';
import { scriptChanges } from '../src/queries/changes.js';
import { addFacts, callFacts, countTests, errorLine, pageName, resultFacts, type StepInfo } from '../src/queries/facts.js';

it.each([
  [' Test Files  1 failed | 3 passed (4)\n      Tests  2 failed | 9 passed (11)', { passed: 9, failed: 2 }],
  ['Test Suites: 1 passed, 1 total\nTests:       5 passed, 5 total', { passed: 5, failed: 0 }],
  ['===== 1 failed, 4 passed in 0.12s =====', { passed: 4, failed: 1 }],
  ['  4 failed\n    [chromium] x\n  14 passed (52.8s)', { passed: 14, failed: 4 }],
  ['# tests 3\n# pass 2\n# fail 1', { passed: 2, failed: 1 }],
  ['test result: ok. 5 passed; 0 failed;\ntest result: FAILED. 1 passed; 2 failed;', { passed: 6, failed: 2 }],
  ['added 14 packages', null],
])('counts the tests in %j', (text, want) => { expect(countTests(text)).toEqual(want); });

it('keeps a question whole, since the user has to answer it', () => {
  const question = `Which layout do you want, ${'one list by year or '.repeat(8)}one group per tag?`;
  expect(callFacts('AskUserQuestion', { questions: [{ question }] })).toEqual({ did: `Asked you: ${question}` });
});

it('names a page without its query', () => {
  expect(pageName('http://localhost:7499/?token=abc#/now')).toBe('localhost:7499/#/now');
  expect(pageName('example.com')).toBe('example.com');
  expect(pageName('https://a.dev/x?key=1')).toBe('a.dev/x');
  expect(pageName('about:blank')).toBe('');
  expect(pageName('http://localhost:1/#/s/claude%3Aba1e647a-250c-4db5-baf0-91ba331f8c52')).toBe('localhost:1/#/s/…');
});

it('says what a batch of browser actions did', () => {
  const actions = [{ name: 'navigate', input: { url: 'http://localhost:1/#/a' } }, { name: 'computer', input: { action: 'screenshot' } }, { name: 'computer', input: { action: 'screenshot' } }, { name: 'javascript_tool', input: { text: 'x' } }];
  expect(callFacts('mcp__Claude_Browser__browser_batch', { actions })).toEqual({ did: 'Opened localhost:1/#/a, 2 screenshots, 1 script', pages: ['localhost:1/#/a'] });
});

it('finds the line that says what went wrong', () => {
  expect(errorLine('Exit code 1\n> build\n\nweb/a.js:3\nSyntaxError: Unexpected token')).toBe('SyntaxError: Unexpected token');
  expect(resultFacts('src/a.ts(1,2): error TS2322: Bad', false)).toEqual({ broken: true, error: 'src/a.ts(1,2): error TS2322: Bad' });
  expect(errorLine('Traceback (most recent call last):\n  File "a.py", line 1\n    x\nKeyError: 1')).toBe('KeyError: 1');
  expect(errorLine("The user doesn't want to proceed with this tool use.")).toBe('You declined this step');
  expect(resultFacts('all good', false)).toEqual({});
  expect(resultFacts('Error: password=hunter2 rejected', true).error).not.toContain('hunter2');
});

it('does not take listed code for an error, or a started server for a finished one', () => {
  const listing = Array.from({ length: 30 }, (_, i) => `.box${i}{color:var(--fail)}`).join('\n');
  expect(errorLine(`Exit code 1\n${listing}`)).toBe('');
  expect(errorLine(`Exit code 1\n${listing}\ncat: gone.css: No such file or directory`)).toBe('cat: gone.css: No such file or directory');
  expect(resultFacts('Command running in background with ID: b1. Output is being written to: x', false)).toEqual({ background: true });
});

it('joins the call and the result of a step', () => {
  const facts = new Map<string, StepInfo>();
  addFacts(facts, 'claude', JSON.stringify({ message: { content: [{ type: 'tool_use', id: 'k', name: 'Grep', input: { pattern: 'foo' } }] } }));
  addFacts(facts, 'claude', JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'k', is_error: true, content: 'No such file' }] } }));
  expect(facts.get('k')).toEqual({ did: 'Searched the code for foo', error: 'No such file' });
});

it('finds files that a command changed, and leaves out those of an edit tool or of nobody', async () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ad-git-')));
  execFileSync('git', ['init', '-q', root]);
  const T = Date.now() - 100_000;
  const put = (name: string, at: number) => { const f = path.join(root, name); writeFileSync(f, 'x'); utimesSync(f, at / 1000, at / 1000); return f; };
  const byScript = put('script.js', T + 15_000);
  const byTool = put('tool.js', T + 25_000);
  put('nobody.js', T + 60_000);
  put('old.js', T - 50_000);
  const db = openDb(':memory:');
  for (const s of ['a', 'b']) db.prepare("INSERT INTO session (id, harness, key, repo_root) VALUES (?, 'claude', ?, ?)").run(s, s, root);
  db.prepare("INSERT INTO prompt (session_id, key, seq, start_ms) VALUES ('a', 'p', 1, ?)").run(T);
  const step = db.prepare('INSERT INTO step (session_id, key, type, start_ms, end_ms) VALUES (?, ?, ?, ?, ?)');
  step.run('a', 'cmd', 'command', T + 10_000, T + 20_000);
  step.run('a', 'edit', 'edit', T + 24_000, T + 25_000);
  db.prepare("INSERT INTO step_file (session_id, step_key, path, op) VALUES ('a', 'edit', ?, 'edit')").run(byTool);
  const status = (s: string) => (s === 'b' ? { kind: 'running' as const, sinceMs: 0, detail: null, basis: 'hook' as const } : null);
  const alone = await scriptChanges(db, 'a', Date.now(), status);
  expect(alone).toEqual([{ path: byScript, atMs: T + 15_000, stepKey: 'cmd', shared: false }]);
  // An interrupted command of an earlier prompt has no end, and does not claim what came after it.
  db.prepare("INSERT INTO prompt (session_id, key, seq, start_ms) VALUES ('a', 'p0', 0, ?)").run(T - 60_000);
  step.run('a', 'stopped', 'command', T - 55_000, null);
  expect(await scriptChanges(db, 'a', Date.now(), status)).toEqual(alone);
  step.run('b', 'other', 'command', T + 14_000, T + 16_000);
  expect((await scriptChanges(db, 'a', Date.now(), status))[0]!.shared).toBe(true);
});
