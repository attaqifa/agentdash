import { it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { fixture } from './helpers.js';

it('lists main and subagent logs with their session and agent', () => {
  const a = createClaudeAdapter(fixture('claude'));
  expect(a.detect()).toBe(true);
  expect(a.listFiles().map(({ sessionKey, agentKey, harness }) => ({ sessionKey, agentKey, harness }))).toEqual([
    { sessionKey: '11111111-1111-4111-8111-111111111111', agentKey: '', harness: 'claude' },
    { sessionKey: '11111111-1111-4111-8111-111111111111', agentKey: 'a1b2c3d4', harness: 'claude' },
  ]);
});
it('ignores other files and handles a missing home', async () => {
  const d = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  await mkdir(path.join(d, 'projects/enc/u1/tool-results'), { recursive: true });
  await writeFile(path.join(d, 'projects/enc/notes.txt'), 'x');
  await writeFile(path.join(d, 'projects/enc/u1/tool-results/x.jsonl'), '{}\n');
  expect(createClaudeAdapter(d).listFiles()).toEqual([]);
  expect(createClaudeAdapter(path.join(d, 'missing')).detect()).toBe(false);
});
