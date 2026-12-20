import { it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { fixture, CHILD } from './helpers.js';

const meta = (id: string, parent?: string) => JSON.stringify({ timestamp: '2026-12-02T09:00:00.000Z', type: 'session_meta',
  payload: { id, ...(parent ? { parent_thread_id: parent } : {}), cwd: '/w', originator: 'codex-tui', cli_version: '0.176.0' } }) + '\n';
it('groups a child thread under its root', () => {
  const a = createCodexAdapter(fixture('codex'));
  expect(a.detect()).toBe(true);
  expect(a.listFiles().map(({ sessionKey, agentKey }) => ({ sessionKey, agentKey }))).toEqual([
    { sessionKey: '019a0000-0000-7000-8000-000000000001', agentKey: '' },
    { sessionKey: '019a0000-0000-7000-8000-000000000001', agentKey: CHILD },
  ]);
});
it('walks grandchildren to the root, tolerates missing parents and old files', async () => {
  const d = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const day = path.join(d, 'sessions/2026/12/02');
  await mkdir(day, { recursive: true });
  await mkdir(path.join(d, 'archived_sessions'), { recursive: true });
  await writeFile(path.join(day, 'rollout-a-aaaa.jsonl'), meta('A'));
  await writeFile(path.join(day, 'rollout-b-bbbb.jsonl'), meta('B', 'A'));
  await writeFile(path.join(d, 'archived_sessions/rollout-c-cccc.jsonl'), meta('C', 'B'));
  await writeFile(path.join(day, 'rollout-d-dddd.jsonl'), meta('D', 'X'));
  await writeFile(path.join(day, 'rollout-2025-01-01T00-00-00-0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee.jsonl'),
    '{"timestamp":"2025-01-01T00:00:00Z","type":"response_item","payload":{}}\n');
  const byAgent = Object.fromEntries(createCodexAdapter(d).listFiles().map((f) => [f.agentKey || f.sessionKey, f.sessionKey]));
  expect(byAgent).toEqual({ A: 'A', B: 'A', C: 'A', D: 'X', '0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee': '0190aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee' });
});
it('reports a missing home', () => {
  expect(createCodexAdapter(path.join(os.tmpdir(), 'no-such-codex-home')).detect()).toBe(false);
});
