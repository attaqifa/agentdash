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
it('says how far the first walk over the logs is, and nothing after it', async () => {
  const fresh = new Engine({ db: openDb(':memory:'), adapters: [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)], tables: testTables });
  expect(fresh.reading()).toBeNull();
  const walk = fresh.syncAll();
  await vi.waitFor(() => expect(fresh.reading()?.total).toBe(4), { interval: 0 });
  expect(fresh.reading()!.done).toBeLessThan(4);
  await walk;
  expect(fresh.reading()).toBeNull();
  const again = fresh.syncAll();
  await new Promise((r) => setImmediate(r));
  expect(fresh.reading()).toBeNull();
  await again;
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
    env: { AGENTDASH_HOME: home, CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, XDG_DATA_HOME: path.join(homes.codex, 'xdg') } });
  expect(code).toBe(0);
  expect(out.join('')).toContain('claude: 2 files, 33 lines read, 2 skipped');
  expect(out.join('')).toContain('codex: 2 files, 27 lines read, 1 skipped');
});
it('rebuild keeps a session whose log vanished since the last sync', async () => {   // Review Focus 2
  await rm(path.join(homes.claude, 'projects'), { recursive: true });
  await eng.rebuild();
  expect(db.prepare('SELECT source_exists, prompts, steps FROM session WHERE id = ?').get(CLAUDE_SID)).toEqual({ source_exists: 0, prompts: 2, steps: 9 });
  expect(count('SELECT count(*) AS n FROM step WHERE session_id = ?', CLAUDE_SID)).toBe(9);
});
it('notices a file cut back and regrown past the old offset', async () => {   // Review Focus 3
  const text = await readFile(childLog(), 'utf8');
  const kept = text.split('\n').slice(0, 3).join('\n') + '\n';
  const pad = JSON.stringify({ type: 'padding', payload: { note: 'x'.repeat(text.length) } }) + '\n';
  await writeFile(childLog(), kept + pad);
  await eng.syncAll();
  expect(count("SELECT count(*) AS n FROM step WHERE key = ?", `${CHILD}:cc1`)).toBe(0);
  expect(count('SELECT steps AS n FROM session WHERE id = ?', CODEX_SID)).toBe(5);
});
it('does not re-read a file that has not changed', async () => {
  const before = db.prepare('SELECT path, last_read_ms FROM source_file ORDER BY path').all();
  await new Promise((r) => setTimeout(r, 20));
  await eng.syncAll();
  expect(db.prepare('SELECT path, last_read_ms FROM source_file ORDER BY path').all()).toEqual(before);
});
it('syncs a known log on a watch event without walking the harness folders', async () => {
  const adapters = [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)];
  let walks = 0;
  for (const a of adapters) { const list = a.listFiles.bind(a); a.listFiles = () => { walks++; return list(); }; }
  const db2 = openDb(':memory:');
  const e2 = new Engine({ db: db2, adapters, tables: testTables, pollMs: 600000, rescanMs: 600000 });
  await e2.syncAll();
  walks = 0;
  e2.start();
  try {
    await writeFile(path.join(homes.claude, 'unrelated.json'), '{}');
    await appendFile(mainLog(), promptLine('u-14', '2026-12-01T10:32:00.000Z') + '\n');
    await vi.waitFor(() => expect((db2.prepare('SELECT prompts AS n FROM session WHERE id = ?').get(CLAUDE_SID) as any).n).toBe(3), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 200));
    expect(walks).toBe(0);
  } finally { e2.stop(); db2.close(); }
});
it('indexes compressed Codex rollouts like plain ones, once', async () => {
  const { zstdCompressSync } = await import('node:zlib');
  const plain = db.prepare('SELECT prompts, steps, steps_failed, tok_input, tok_output, tok_cache_read, context_tokens FROM session WHERE id = ?').get(CODEX_SID);
  const { readdir } = await import('node:fs/promises');
  const dir = path.dirname(childLog());
  for (const n of await readdir(dir)) {
    if (!n.endsWith('.jsonl')) continue;
    await writeFile(path.join(dir, n + '.zst'), zstdCompressSync(await readFile(path.join(dir, n))));
    await rm(path.join(dir, n));
  }
  const db2 = openDb(':memory:');
  const e2 = new Engine({ db: db2, adapters: [createCodexAdapter(homes.codex)], tables: testTables });
  await e2.syncAll();
  const q = 'SELECT prompts, steps, steps_failed, tok_input, tok_output, tok_cache_read, context_tokens FROM session WHERE id = ?';
  expect(db2.prepare(q).get(CODEX_SID)).toEqual(plain);
  expect(e2.health()[0]).toMatchObject({ files: 2, linesRead: 27, linesSkipped: 1 });
  const reads = db2.prepare('SELECT path, last_read_ms FROM source_file ORDER BY path').all();
  await new Promise((r) => setTimeout(r, 20));
  await e2.syncAll();
  expect(db2.prepare('SELECT path, last_read_ms FROM source_file ORDER BY path').all()).toEqual(reads);
  // The harness rewrites a compressed file: its rows are replaced, never doubled.
  const child = childLog() + '.zst';
  const { zstdDecompressSync } = await import('node:zlib');
  const kept = zstdDecompressSync(await readFile(child)).toString('utf8').split('\n').slice(0, 3).join('\n') + '\n';
  await writeFile(child, zstdCompressSync(Buffer.from(kept)));
  await e2.syncAll();
  expect((db2.prepare('SELECT count(*) AS n FROM step WHERE key = ?').get(`${CHILD}:cc1`) as any).n).toBe(0);
  expect((db2.prepare('SELECT steps AS n FROM session WHERE id = ?').get(CODEX_SID) as any).n).toBe(5);
  e2.stop(); db2.close();
});
