import { it, expect, beforeEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { Archiver, cleanLine, readLog } from '../src/archive.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { sessionMessages, stepDetail } from '../src/queries/detail.js';
import { sessionFlow } from '../src/queries/flow.js';
import { readSettings, writeSettings } from '../src/settings.js';
import { runCli } from '../src/cli.js';
import { copyFixtures, testTables, CLAUDE_SID, CODEX_SID } from './helpers.js';

let db: Db; let engine: Engine; let archive: Archiver; let on: boolean;
const logs = () => (db.prepare('SELECT path FROM source_file ORDER BY path').all() as Array<{ path: string }>).map((r) => r.path);
const mainLog = () => (db.prepare("SELECT path FROM source_file WHERE session_id = ? AND agent_key = ''").get(CLAUDE_SID) as { path: string }).path;
const kept = (p: string) => { const text = readFileSync(p, 'utf8'); rmSync(p); try { return readLog(db, p); } finally { writeFileSync(p, text); } };
beforeEach(async () => {
  const homes = await copyFixtures();
  db = openDb(':memory:');
  engine = new Engine({ db, adapters: [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)], tables: testTables });
  on = true;
  archive = new Archiver({ db, isEnabled: () => on, saveEnabled: (v) => { on = v; } });
  await engine.syncAll();
});

it('masks secrets, drops pictures and keeps one line', () => {
  const line = cleanLine(JSON.stringify({ a: 'use sk-ant-abcdefgh1234 now', apiKey: 'plain', originalFile: 'x', deep: [{ data: 'A'.repeat(5000), text: 'a\nb' }], n: 1 }));
  expect(JSON.parse(line)).toEqual({ a: 'use [masked] now', apiKey: '[masked]', deep: [{ data: '', text: 'a\nb' }], n: 1 });
  expect(line).not.toContain('\n');
  expect(cleanLine('{"broken sk-ant-abcdefgh1234')).toBe('{"broken [masked]');
});
it('masks a private key that a diff spreads over lines', () => {
  const lines = ['+-----BEGIN RSA PRIVATE KEY-----', '+MIIEpAIBAAKCAQEA1234567890abcdefghij', '+-----END RSA PRIVATE KEY-----'];
  expect(cleanLine(JSON.stringify({ lines }))).not.toContain('MIIEpAIBAAKCAQEA');
});
it('shows the same conversation after every log was deleted', async () => {
  await archive.run();
  const view = () => [CLAUDE_SID, CODEX_SID].map((id) => {
    const flow = sessionFlow(db, id);
    return { flow, talk: sessionMessages(db, id), steps: flow.steps.map((s) => stepDetail(db, id, s.key)) };
  });
  const before = view();
  expect(before[0]!.flow.steps.some((s) => s.agentKey !== '')).toBe(true); // a subagent too
  for (const p of logs()) rmSync(p);
  await engine.syncAll();
  await archive.run();
  expect(view()).toEqual(before);
  expect(before.every((v) => !v.flow.sourceMissing && !v.talk.sourceMissing)).toBe(true);
  expect(archive.state()).toMatchObject({ logs: logs().length, onlyHere: logs().length, waiting: 0, problem: null });
});
it('adds only what is new, and copies a rewritten log again', async () => {
  await archive.run();
  const p = mainLog();
  const first = readFileSync(p, 'utf8');
  const count = first.trimEnd().split('\n').length;
  appendFileSync(p, '{"type":"note","n":1}\n{"type":"half');
  await engine.syncAll();
  expect(archive.state().waiting).toBe(1);
  await archive.run();
  expect(kept(p).trimEnd().split('\n')).toHaveLength(count + 1); // the unfinished line waits
  appendFileSync(p, '"}\n');
  await engine.syncAll();
  await archive.run();
  expect(kept(p).trimEnd().split('\n').slice(count)).toEqual(['{"type":"note","n":1}', '{"type":"half"}']);
  writeFileSync(p, '{"type":"other"}\n');
  await engine.syncAll();
  await archive.run();
  expect(kept(p)).toBe('{"type":"other"}\n');
});
it('copies nothing while it is off, and keeps what it has', async () => {
  on = false;
  await archive.run();
  expect(archive.state()).toMatchObject({ enabled: false, logs: 0 });
  archive.setEnabled(true);
  await archive.run();
  const { logs: n } = archive.state();
  expect(n).toBe(logs().length);
  archive.setEnabled(false);
  expect(archive.state()).toMatchObject({ enabled: false, logs: n });
});
it('is on until it is turned off', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ad-ar-'));
  expect(readSettings(dir).archive.enabled).toBe(true);
  writeSettings(dir, { archive: { enabled: false } });
  expect(readSettings(dir).archive.enabled).toBe(false);
});
it('outlives a deleted index', async () => {
  const homes = await copyFixtures();
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ad-ar-'));
  const env = { AGENTDASH_HOME: dir, CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, XDG_DATA_HOME: path.join(homes.codex, 'xdg') };
  let err = '';
  const io = { env, out: () => {}, err: (s: string) => { err += s; } } as unknown as Parameters<typeof runCli>[1];
  expect(await runCli(['index'], io)).toBe(0);
  const count = () => { const d = openDb(path.join(dir, 'index.db')); try { return (d.prepare('SELECT count(*) AS n FROM archive.log').get() as { n: number }).n; } finally { d.close(); } };
  const n = count();
  expect(n).toBeGreaterThan(0);
  for (const f of ['index.db', 'index.db-wal', 'index.db-shm']) rmSync(path.join(dir, f), { force: true });
  expect(count()).toBe(n);
  expect(err).toBe('');
});
