import { it, expect, beforeEach, describe } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { LineReader } from '../src/content/lines.js';
import { fileChanges, stepContent, transcript } from '../src/content/session.js';
import { claudeItems, claudeStep } from '../src/content/claude.js';
import { codexStep } from '../src/content/codex.js';
import { parseUnified, textFor } from '../src/content/text.js';
import { sessionPrompts, sessionSteps } from '../src/queries/session.js';
import { CHILD, CLAUDE_SID, CODEX_SID, copyFixtures, testTables } from './helpers.js';

let db: Db; let homes: { claude: string; codex: string }; let reader: LineReader;
beforeEach(async () => {
  homes = await copyFixtures(); db = openDb(':memory:'); reader = new LineReader();
  await new Engine({ db, adapters: [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)], tables: testTables }).syncAll();
});
const page = async (id: string, at: Parameters<typeof transcript>[3], after?: number) => {
  const p = await transcript(db, reader, id, at, after);
  if (p.missing !== null) throw new Error(p.missing);
  return p;
};

describe('transcript', () => {
  it('shows a prompt with the replies and steps that followed it', async () => {
    const p = await page(CLAUDE_SID, { prompt: 1 });
    expect(p.items[0]).toMatchObject({ kind: 'prompt', images: 0, body: { text: expect.stringContaining('It fails on submit.'), cut: 0 } });
    expect(p.items.filter((i) => i.kind === 'prompt')).toHaveLength(1);
    expect(p.items[1]).toMatchObject({ kind: 'reply', body: { text: 'Looking.' } });
    const first = sessionSteps(db, CLAUDE_SID).filter((s) => s.promptSeq === 1 && s.agentKey === '').map((s) => s.key);
    expect(p.items.flatMap((i) => (i.kind === 'step' ? [i.stepKey] : []))).toEqual(first);
    expect(p.more).toBe(false);
    expect((await page(CLAUDE_SID, { prompt: 1 }, p.lastLine)).items).toEqual([]);
  });
  it('covers every prompt and names steps as the index does', async () => {
    for (const id of [CLAUDE_SID, CODEX_SID]) {
      const known = new Set(sessionSteps(db, id).map((s) => s.key));
      for (const { seq } of sessionPrompts(db, id)) {
        const { items } = await page(id, { prompt: seq });
        expect(items[0]!.kind).toBe('prompt');
        for (const i of items) if (i.kind === 'step') expect(known.has(i.stepKey)).toBe(true);
      }
    }
  });
  it('reads a subagent on its own', async () => {
    const steps = sessionSteps(db, CODEX_SID).filter((s) => s.agentKey === CHILD).map((s) => s.key);
    const { items } = await page(CODEX_SID, { agent: CHILD });
    expect(items.flatMap((i) => (i.kind === 'step' ? [i.stepKey] : []))).toEqual(steps);
    expect((await transcript(db, reader, CODEX_SID, { agent: 'nobody' })).missing).toBe('not_recorded');
    expect((await transcript(db, reader, CODEX_SID, { prompt: 99 })).missing).toBe('not_recorded');
  });
  it('says so when the harness deleted the log', async () => {
    fs.rmSync(path.join(homes.claude, 'projects'), { recursive: true });
    expect((await transcript(db, reader, CLAUDE_SID, { prompt: 1 })).missing).toBe('log_removed');
    expect((await stepContent(db, reader, CLAUDE_SID, 'toolu_02')).missing).toBe('log_removed');
  });
  it('keeps text the harness injected out of a prompt', () => {
    const raw = JSON.stringify({ type: 'user', timestamp: '2026-12-01T10:00:00Z', message: { content: [
      { type: 'text', text: '<system-reminder>x</system-reminder>' }, { type: 'text', text: 'Do it' }, { type: 'image', source: {} }] } });
    expect(claudeItems(raw, 1, true)).toMatchObject([{ kind: 'prompt', images: 1, body: { text: 'Do it' } }]);
  });
});

describe('steps', () => {
  it('reads a Claude edit, a failed command and a file read', async () => {
    expect(await stepContent(db, reader, CLAUDE_SID, 'toolu_02')).toMatchObject({ missing: null, input: null, output: null,
      diffs: [{ op: 'edit', path: 'C:\\work\\demo\\src\\login.ts', hunks: [{ oldStart: 3, newStart: 3, lines: [' a', '-b', '+c', '+d'] }] }] });
    expect(await stepContent(db, reader, CLAUDE_SID, 'toolu_03')).toMatchObject({
      input: { text: 'npm test' }, output: { text: 'Exit code 1\nFAIL src/login.test.ts' }, diffs: [] });
    expect(await stepContent(db, reader, CLAUDE_SID, 'toolu_01')).toMatchObject({ input: { text: 'file_path: C:\\work\\demo\\src\\login.ts' }, output: { text: '1\tconst a = 1;' } });
  });
  it('reads Codex commands, changes and tool errors', async () => {
    expect(await stepContent(db, reader, CODEX_SID, 'ce2')).toMatchObject({ input: { text: 'npm test' }, output: { text: '(output)' } });
    expect(await stepContent(db, reader, CODEX_SID, 'fc1')).toMatchObject({ diffs: [
      { path: '/work/demo/src/server.ts', op: 'edit', hunks: [{ oldStart: 1, newStart: 1, lines: [' a', '+b', '+c', '-d', ' e'] }] },
      { path: '/work/demo/src/health.ts', op: 'create', hunks: [{ newStart: 1, lines: ['+x', '+y'] }] }] });
    expect(await stepContent(db, reader, CODEX_SID, 'mcp1')).toMatchObject({ input: { text: 'title: x' }, output: { text: '(error)' } });
    expect((await stepContent(db, reader, CODEX_SID, 'nope')).missing).toBe('not_recorded');
  });
  it('gives every step of both fixtures an answer', async () => {
    for (const id of [CLAUDE_SID, CODEX_SID]) for (const s of sessionSteps(db, id)) expect([s.key, (await stepContent(db, reader, id, s.key)).missing]).toEqual([s.key, null]);
  });
  it('collects the changes to one file', async () => {
    const c = await fileChanges(db, reader, CODEX_SID, '/work/demo/src/server.ts');
    expect(c).toMatchObject({ missing: null, more: 0 });
    if (c.missing === null) expect(c.changes[0]).toMatchObject({ stepKey: 'fc1', promptSeq: 1, diff: { op: 'edit' } });
    expect((await fileChanges(db, reader, CODEX_SID, '/nope')).missing).toBe('not_recorded');
  });
  it('shows a deleted file as removed lines and a move with both names', () => {
    const raw = (changes: unknown) => JSON.stringify({ timestamp: '2026-12-01T10:00:00Z', type: 'event_msg', payload: { type: 'item_completed', item: { type: 'FileChange', id: 'x', changes } } });
    expect(codexStep(raw({ '/a': { type: 'delete', content: 'x\ny\n' } }))!.diffs[0]).toMatchObject({ op: 'delete', hunks: [{ lines: ['-x', '-y'] }] });
    expect(codexStep(raw({ '/a': { type: 'update', unified_diff: '', move_path: '/b' } }))!.diffs[0]).toMatchObject({ path: '/a', movedTo: '/b', hunks: [] });
  });
  it('shows the arguments of a step that still runs', () => {
    expect(claudeStep({ tool: 'Bash', input: { command: 'npm run dev' } }, null)).toEqual({ input: { text: 'npm run dev', cut: 0 }, output: null, diffs: [] });
  });
});

describe('text', () => {
  it('masks credentials but leaves code alone', () => {
    expect(textFor('const apiKey = process.env.KEY; // sk-abcdefghijkl').text).toBe('const apiKey = process.env.KEY; // [masked]');
    expect(textFor('curl -H "Authorization: Bearer abc.def" https://u:pw@host/').text).toBe('curl -H "Authorization: Bearer [masked]" https://u:[masked]@host/');
  });
  it('drops terminal colours and says how much it cut', () => {
    expect(textFor('\u001b[31mred\u001b[0m')).toEqual({ text: 'red', cut: 0 });
    expect(textFor('ab🚦cd', 3)).toEqual({ text: 'ab', cut: 4 });
  });
  it('reads a diff with and without hunk headers', () => {
    expect(parseUnified('--- a\n+++ b\n@@ -2,3 +4 @@ fn\n x\n-y\n@@ -9 +10 @@\n+z\n\\ No newline at end of file\n')).toEqual([
      { oldStart: 2, newStart: 4, lines: [' x', '-y'] }, { oldStart: 9, newStart: 10, lines: ['+z'] }]);
    expect(parseUnified('+a\n')).toEqual([{ oldStart: 1, newStart: 1, lines: ['+a'] }]);
  });
});
