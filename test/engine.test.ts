import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import { appendFile, rm, readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { runCli } from '../src/cli.js';
import { copyFixtures, testTables, CLAUDE_SID, CODEX_SID, CHILD } from './helpers.js';

let homes: { claude: string; codex: string }; let db: Db; let eng: Engine;
const mainLog = () => path.join(homes.claude, 'projects/C--work-demo/11111111-1111-4111-8111-111111111111.jsonl');
const childLog = () => path.join(homes.codex, `sessions/2026/12/02/rollout-2026-12-02T09-00-16-${CHILD}.jsonl`);
const promptLine = (uuid: string, t: string) => JSON.stringify({ type: 'user', uuid, timestamp: t, sessionId: '11111111-1111-4111-8111-111111111111',
  turnOrigin: 'human', message: { role: 'user', content: 'One more thing' } });
const count = (sql: string, ...a: any[]) => (db.prepare(sql).get(...a) as any).n;
beforeEach(async () => {
  homes = await copyFixtures(); db = openDb(':memory:');
  eng = new Engine({ db, adapters: [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)], tables: testTables, pollMs: 50, rescanMs: 100 });
  await eng.syncAll();
});
afterEach(() => eng.stop());
it('backfills both harnesses and reports health', () => {
  expect(count('SELECT count(*) AS n FROM session')).toBe(2);
  expect(eng.health().map(({ harness, found, files, linesRead, linesSkipped, olderFormatFiles, harnessVersion }) =>
    ({ harness, found, files, linesRead, linesSkipped, olderFormatFiles, harnessVersion }))).toEqual([
    { harness: 'claude', found: true, files: 2, linesRead: 33, linesSkipped: 2, olderFormatFiles: 0, harnessVersion: '2.1.300' },
    { harness: 'codex', found: true, files: 2, linesRead: 27, linesSkipped: 1, olderFormatFiles: 0, harnessVersion: '0.176.0' }]);
});
it('reads only new complete lines on the next sync', async () => {   // Review Focus 1
  const line = promptLine('u-12', '2026-12-01T10:30:00.000Z');
  await appendFile(mainLog(), line.slice(0, 40));
  await eng.syncAll();
  expect(count('SELECT prompts AS n FROM session WHERE id = ?', CLAUDE_SID)).toBe(2);
  await appendFile(mainLog(), line.slice(40) + '\n');
  await eng.syncAll(); await eng.syncAll();
  expect(count('SELECT prompts AS n FROM session WHERE id = ?', CLAUDE_SID)).toBe(3);
  expect(eng.health()[0].linesRead).toBe(34);
});
it('follows a growing file while running', async () => {
  eng.start();
  await appendFile(mainLog(), promptLine('u-13', '2026-12-01T10:31:00.000Z') + '\n');
  await vi.waitFor(() => expect(count('SELECT prompts AS n FROM session WHERE id = ?', CLAUDE_SID)).toBe(3), { timeout: 5000 });
});
it('keeps history when the harness deletes its logs', async () => {   // Review Focus 2
  await rm(path.join(homes.claude, 'projects'), { recursive: true });
  await eng.syncAll();
  expect(db.prepare('SELECT source_exists, prompts, steps FROM session WHERE id = ?').get(CLAUDE_SID)).toEqual({ source_exists: 0, prompts: 2, steps: 9 });
  await eng.rebuild();
  expect(db.prepare('SELECT source_exists, prompts, steps FROM session WHERE id = ?').get(CLAUDE_SID)).toEqual({ source_exists: 0, prompts: 2, steps: 9 });
  expect(eng.health()[0].filesMissing).toBe(2);
});
it('re-reads a file that shrank, without duplicates', async () => {   // Review Focus 3
  const kept = (await readFile(childLog(), 'utf8')).split('\n').slice(0, 3).join('\n') + '\n';
  await writeFile(childLog(), kept);
  await eng.syncAll();
  expect(count("SELECT count(*) AS n FROM step WHERE key = ?", `${CHILD}:cc1`)).toBe(0);
  expect(db.prepare('SELECT steps, tok_cache_read FROM session WHERE id = ?').get(CODEX_SID)).toEqual({ steps: 5, tok_cache_read: 27000 });
});
it('rebuild gives the same index', async () => {
  const before = db.prepare('SELECT * FROM session ORDER BY id').all();
  await eng.rebuild();
  expect(db.prepare('SELECT * FROM session ORDER BY id').all()).toEqual(before);
});
it('agentdash index prints a summary', async () => {
  const out: string[] = [];
  const home = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const code = await runCli(['index'], { out: (s) => out.push(s), err: () => {},
    env: { AGENTDASH_HOME: home, CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex } });
  expect(code).toBe(0);
  expect(out.join('')).toContain('claude: 2 files, 33 lines read, 2 skipped');
  expect(out.join('')).toContain('codex: 2 files, 27 lines read, 1 skipped');
});
