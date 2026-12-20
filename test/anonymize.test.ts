import { it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createAnonymizer, anonymizeFile, anonymizeFiles } from '../src/anonymize.js';

const a = createAnonymizer('fixed-salt');
const j = (o: unknown) => JSON.parse(a.line(JSON.stringify(o)));
it('masks text to the same shape and keeps structure', () => {
  expect(j({ type: 'user', isMeta: false, n: 42, message: { role: 'user', content: 'Fix login in C:\\work\\demo\\src\\app.ts' } }))
    .toEqual({ type: 'user', isMeta: false, n: 42, message: { role: 'user', content: 'Xxx xxxxx xx X:\\xxxx\\xxxx\\xxx\\xxx.ts' } });
});
it('keeps exit codes, tags and diff headers', () => {
  expect(j({ content: 'Exit code 1\nFAIL src/a.test.ts' }).content).toBe('Exit code 1\nXXXX xxx/x.xxxx.ts');
  expect(j({ content: '<system-reminder>call me at 555</system-reminder>' }).content).toBe('<system-reminder>xxxx xx xx 000</system-reminder>');
  expect(j({ d: '@@ -1,3 +1,4 @@\n a\n+bb\n-cd' }).d).toBe('@@ -1,3 +1,4 @@\n x\n+xx\n-xx');
});
it('keeps allowlisted command words', () => {
  expect(j({ command: 'npm test' }).command).toBe('npm test');
  expect(j({ command: 'git commit -m "fix bug"' }).command).toBe('git commit -x "xxx xxx"');
});
it('gives ids stable pseudonyms of the same shape', () => {
  const u = '11111111-1111-4111-8111-111111111111';
  const x = j({ uuid: u, sessionId: u, tool_use_id: 'toolu_01ABC' });
  expect(x.uuid).toBe(x.sessionId);
  expect(x.uuid).not.toBe(u);
  expect(x.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  expect(x.tool_use_id).toMatch(/^toolu_[0-9a-f]{5}$/);
  expect(j({ uuid: '22222222-2222-4222-8222-222222222222' }).uuid).not.toBe(x.uuid);
});
it('keeps tool names but masks file names in name fields', () => {
  expect(j({ type: 'tool_use', name: 'Bash' }).name).toBe('Bash');
  expect(j({ name: 'mcp__github__create_issue' }).name).toBe('mcp__github__create_issue');
  expect(j({ name: 'server.ts' }).name).toBe('xxxxxx.ts');
});
it('masks Codex change paths used as keys', () => {
  expect(Object.keys(j({ changes: { '/work/demo/a.ts': { type: 'add', content: 'x' } } }).changes)).toEqual(['/xxxx/xxxx/x.ts']);
});
it('masks non-ASCII letters too', () => {
  expect(j({ content: 'Café Ñandú' }).content).toBe('Xxxx Xxxxx');
});
it('anonymizes a file line by line', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const inp = path.join(dir, 'in.jsonl');
  const out = path.join(dir, 'out.jsonl');
  await writeFile(inp, '{"message":{"content":"password=hunter2"}}\nnot json\n');
  expect(await anonymizeFile(inp, out)).toEqual({ lines: 2 });
  const text = await readFile(out, 'utf8');
  expect(text).not.toContain('hunter2');
  expect(text.split('\n').filter(Boolean)).toHaveLength(2);
});
it('gives one id the same pseudonym across the files of one anonymize run', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const p = (n: string) => path.join(dir, n);
  await writeFile(p('main.jsonl'), '{"sessionId":"11111111-2222-4333-8444-555555555555"}\n');
  await writeFile(p('agent.jsonl'), '{"sessionId":"11111111-2222-4333-8444-555555555555","isSidechain":true}\n');
  expect(await anonymizeFiles([[p('main.jsonl'), p('m.out')], [p('agent.jsonl'), p('a.out')]])).toEqual({ lines: 2 });
  const m = JSON.parse(await readFile(p('m.out'), 'utf8'));
  const s = JSON.parse(await readFile(p('a.out'), 'utf8'));
  expect(m.sessionId).not.toBe('11111111-2222-4333-8444-555555555555');
  expect(s.sessionId).toBe(m.sessionId);
});
it('keeps the interrupt marker the Claude parser looks for', () => {
  expect(j({ content: '[Request interrupted by user]' }).content).toBe('[Request interrupted by user]');
  expect(j({ content: '[Request interrupted by user for tool use] and fix it' }).content).toBe('[Request interrupted by user for tool use] xxx xxx xx');
});
it('masks object keys that are free text, such as question-and-answer maps', () => {
  expect(j({ toolUseResult: { answers: { 'Install for project demo only?': 'Yes, demo' } } }))
    .toEqual({ toolUseResult: { answers: { 'Xxxxxxx xxx xxxxxxx xxxx xxxx?': 'Xxx, xxxx' } } });
  expect(j({ input_tokens: 3, 'mcp__srv__tool': 'x' })).toEqual({ input_tokens: 3, 'mcp__srv__tool': 'x' });
});
