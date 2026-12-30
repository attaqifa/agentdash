import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createOpencodeAdapter } from '../src/adapters/opencode/adapter.js';
import { createOpencodeParser } from '../src/adapters/opencode/parse.js';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { sessionMessages, stepDetail } from '../src/queries/detail.js';
import { addFacts } from '../src/queries/facts.js';
import { testTables } from './helpers.js';

const T0 = Date.parse('2026-12-20T10:00:00Z');
let dir: string;
let home: string;
let copies: string;
let db: Db;
let oc: DatabaseSync;
const seqs = new Map<string, number>();

/** The three tables of OpenCode 2 that agentdash reads, with the columns it needs. */
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-oc-'));
  home = path.join(dir, 'share', 'opencode');
  copies = path.join(dir, 'dash', 'opencode');
  fs.mkdirSync(home, { recursive: true });
  seqs.clear();
  oc = new DatabaseSync(path.join(home, 'opencode.db'));
  oc.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE session_v2 (id TEXT PRIMARY KEY, parent_id TEXT, fork_session_id TEXT, directory TEXT NOT NULL, title TEXT, version TEXT NOT NULL, model TEXT,
      time_created INTEGER, time_updated INTEGER, time_busy INTEGER, time_idle INTEGER);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, data TEXT);
    CREATE TABLE session_part (message_id TEXT, ordinal INTEGER, session_id TEXT, type TEXT, time_created INTEGER, data TEXT, PRIMARY KEY (message_id, ordinal));`);
});
afterEach(() => {
  if (oc.isOpen) oc.close();
  if (db?.isOpen) db.close();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function session(id: string, more: { parent?: string; fork?: string } = {}): void {
  oc.prepare('INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, more.parent ?? null, more.fork ?? null, 'C:/work/shop', `Title of ${id}`, '2.4.6', '{"id":"m-1","providerID":"p"}', T0, T0, null, null);
}
const at = (s: number): number => T0 + s * 1000;
function message(sid: string, id: string, type: string, s: number, data: object, parts: object[] = []): void {
  const seq = (seqs.get(sid) ?? -1) + 1;
  seqs.set(sid, seq);
  oc.prepare('INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?)').run(id, sid, type, seq, at(s), JSON.stringify({ time: { created: at(s) }, ...data }));
  parts.forEach((p, i) => part(sid, id, i, s, p));
}
function part(sid: string, id: string, ordinal: number, s: number, data: object): void {
  oc.prepare('INSERT OR REPLACE INTO session_part VALUES (?, ?, ?, ?, ?, ?)').run(id, ordinal, sid, (data as { type: string }).type, at(s), JSON.stringify(data));
}
const setMessage = (id: string, data: object): void => { oc.prepare('UPDATE session_message SET data = ? WHERE id = ?').run(JSON.stringify(data), id); };
const tool = (name: string, s: number, state: object): object => ({ type: 'tool', id: 'same', name, state, time: { created: at(s), ran: at(s), completed: at(s + 1) } });
const done = (input: object, text: string, metadata: object = {}): object => ({ status: 'completed', input, content: [{ type: 'text', text }], metadata });
const answer = (s: number, finish = 'stop'): object => ({
  time: { created: at(s), completed: at(s + 5) }, model: { id: 'm-1' }, finish, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 1000, write: 10 } },
});

/** One prompt with a read, a failed test, an edit, a new file and an answer. */
function work(sid = 'ses_main'): void {
  session(sid);
  message(sid, `${sid}_u`, 'user', 1, { text: 'Fix the sum' });
  message(sid, `${sid}_a`, 'assistant', 2, answer(2), [
    { type: 'reasoning', text: 'hidden thought' },
    tool('read', 2, done({ path: 'src/sum.js' }, 'return a - b')),
    tool('shell', 3, done({ command: 'npm test' }, 'ℹ fail 1', { status: 'completed', exit: 1 })),
    tool('edit', 4, done({ path: 'C:\\work\\shop\\src\\sum.js', oldString: '-', newString: '+' }, 'Edited', {
      files: [{ file: 'src/sum.js', patch: 'Index: src/sum.js\n====\n--- src/sum.js\n+++ src/sum.js\n@@ -1 +1 @@\n-return a - b\n+return a + b\n', status: 'modified', additions: 1, deletions: 1 }] })),
    tool('write', 5, done({ path: 'NOTES.md', content: 'one\ntwo\n' }, 'Created file successfully: NOTES.md')),
    { type: 'text', text: 'Fixed it.' },
  ]);
  message(sid, `${sid}_i`, 'idle', 8, { outcome: 'succeeded' });
}

function start() {
  db = openDb(path.join(dir, 'index.db'));
  const adapter = createOpencodeAdapter(home, copies);
  const engine = new Engine({ db, adapters: [adapter], tables: testTables });
  return { adapter, engine };
}
const copyOf = (id: string): string[] => fs.readFileSync(path.join(copies, `${id}.jsonl`), 'utf8').trimEnd().split('\n');

it('indexes a session with its steps, tokens and changed files', async () => {
  work();
  const { engine } = start();
  await engine.syncAll();
  expect(db.prepare('SELECT harness, cwd, title, model, prompts, steps, last_turn, tok_input, tok_output, tok_cache_read, lines_added, lines_removed FROM session').all()).toEqual([
    { harness: 'opencode', cwd: 'C:\\work\\shop', title: 'Title of ses_main', model: 'm-1', prompts: 1, steps: 4, last_turn: 'ended', tok_input: 100, tok_output: 25, tok_cache_read: 1000, lines_added: 3, lines_removed: 1 },
  ]);
  expect(db.prepare('SELECT type, tool, result, exit_code, is_test FROM step ORDER BY start_ms').all()).toEqual([
    { type: 'read', tool: 'read', result: 'ok', exit_code: null, is_test: 0 },
    { type: 'command', tool: 'shell', result: 'failed', exit_code: 1, is_test: 1 },
    { type: 'edit', tool: 'edit', result: 'ok', exit_code: null, is_test: 0 },
    { type: 'edit', tool: 'write', result: 'ok', exit_code: null, is_test: 0 },
  ]);
  expect(fs.readFileSync(path.join(copies, 'ses_main.jsonl'), 'utf8')).not.toContain('hidden thought');
});

it('shows what a step did and what was said', async () => {
  work();
  const { engine } = start();
  await engine.syncAll();
  const keys = (db.prepare('SELECT key FROM step ORDER BY start_ms').all() as Array<{ key: string }>).map((r) => r.key);
  const id = 'opencode:ses_main';
  expect(stepDetail(db, id, keys[1]!)).toMatchObject({ input: { text: 'npm test' }, output: { text: 'ℹ fail 1' }, diffs: [] });
  const edit = stepDetail(db, id, keys[2]!);
  expect(edit!.diffs).toHaveLength(1);
  expect(JSON.stringify(edit!.diffs)).toContain('+return a + b');
  expect(JSON.stringify(edit!.diffs)).not.toContain('Index:');
  expect(JSON.stringify(await sessionMessages(db, id))).toMatch(/Fix the sum.*Fixed it\./);
});

it('follows a running session and writes every item once', async () => {
  session('ses_live');
  oc.prepare('UPDATE session_v2 SET time_busy = ?').run(at(1));
  message('ses_live', 'u', 'user', 1, { text: 'Go' });
  message('ses_live', 'a', 'assistant', 2, { model: { id: 'm-1' } }, [tool('shell', 2, { status: 'running', input: { command: 'npm run build' } }), { type: 'text', text: 'half' }]);
  const { engine } = start();
  await engine.syncAll();
  expect(db.prepare('SELECT command, end_ms FROM step').all()).toEqual([{ command: 'npm run build', end_ms: null }]);
  expect(copyOf('ses_live').join()).not.toContain('half');

  part('ses_live', 'a', 0, 2, tool('shell', 2, done({ command: 'npm run build' }, 'built', { exit: 0 })));
  part('ses_live', 'a', 1, 4, { type: 'text', text: 'half and whole' });
  setMessage('a', answer(2));
  message('ses_live', 'i', 'idle', 9, { outcome: 'interrupted' });
  oc.prepare('UPDATE session_v2 SET time_idle = ?, time_updated = ?').run(at(9), at(9));
  await engine.syncAll();
  expect(db.prepare('SELECT result, end_ms FROM step').all()).toEqual([{ result: 'ok', end_ms: at(3) }]);
  expect(db.prepare('SELECT last_turn FROM session').get()).toEqual({ last_turn: 'interrupted' });
  const lines = copyOf('ses_live');
  expect(lines.filter((l) => l.includes('half'))).toHaveLength(1);

  // Without its notes it looks at everything again, and still adds nothing.
  fs.rmSync(path.join(copies, 'state.json'));
  const again = createOpencodeAdapter(home, copies);
  expect(await again.refresh!()).toEqual([]);
  expect(copyOf('ses_live')).toEqual(lines);
});

it('counts a subagent with the session that started it', async () => {
  session('ses_main');
  session('ses_kid', { parent: 'ses_main' });
  message('ses_main', 'u', 'user', 1, { text: 'Ask someone' });
  message('ses_main', 'a', 'assistant', 2, answer(2), [tool('subagent', 2, done({ agent: 'explore', description: 'Look around', prompt: 'x' }, 'started', { sessionID: 'ses_kid', status: 'running' }))]);
  message('ses_kid', 'ku', 'user', 3, { text: 'x' });
  message('ses_kid', 'ka', 'assistant', 4, answer(4), [tool('grep', 4, done({ pattern: 'sum' }, 'Found 1'))]);
  const { engine } = start();
  await engine.syncAll();
  const call = () => db.prepare("SELECT label, end_ms FROM step WHERE type = 'subagent'").get();
  expect(call()).toEqual({ label: 'Look around', end_ms: null });
  message('ses_main', 's', 'synthetic', 20, { text: 'done', metadata: { source: 'subagent', childID: 'ses_kid', state: 'completed' } });
  await engine.syncAll();
  expect(call()).toEqual({ label: 'Look around', end_ms: at(20) });
  expect(db.prepare('SELECT id, prompts, steps FROM session').all()).toEqual([{ id: 'opencode:ses_main', prompts: 1, steps: 2 }]);
});

it('does not count the history that a fork copied twice', async () => {
  work();
  session('ses_fork', { fork: 'ses_main' });
  // The same messages with ids of their own, but with the old times.
  message('ses_fork', 'f_u', 'user', 1, { text: 'Fix the sum' });
  message('ses_fork', 'f_a', 'assistant', 2, answer(2), [tool('read', 2, done({ path: 'src/sum.js' }, 'x'))]);
  const { engine } = start();
  await engine.syncAll();
  const keys = (sid: string) => (db.prepare('SELECT key FROM usage WHERE session_id = ?').all(`opencode:${sid}`) as Array<{ key: string }>).map((r) => r.key);
  expect(keys('ses_fork')).toEqual(keys('ses_main'));
  expect(JSON.stringify(db.prepare("SELECT * FROM session_fork").all())).toMatch(/ses_fork.*ses_main/);
});

it('never writes in the folder of OpenCode, also when it is closed', async () => {
  work();
  oc.close();
  expect(fs.readdirSync(home)).toEqual(['opencode.db']);
  const before = fs.readFileSync(path.join(home, 'opencode.db'));
  const { engine } = start();
  await engine.syncAll();
  expect(db.prepare('SELECT count(*) AS n FROM session').get()).toEqual({ n: 1 });
  expect(fs.readdirSync(home)).toEqual(['opencode.db']);
  expect(fs.readFileSync(path.join(home, 'opencode.db')).equals(before)).toBe(true);
});

it('keeps a session that OpenCode deleted, and masks secrets in the copy', async () => {
  work();
  message('ses_main', 'u2', 'user', 20, { text: 'My key is sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' });
  const { engine } = start();
  await engine.syncAll();
  expect(copyOf('ses_main').join()).not.toContain('sk-ant-api03-AAAA');
  oc.exec('DELETE FROM session_v2; DELETE FROM session_message; DELETE FROM session_part');
  await engine.rebuild();
  expect(db.prepare('SELECT prompts, steps FROM session').all()).toEqual([{ prompts: 2, steps: 4 }]);
});

it('reads on after messages were taken back', async () => {
  work();
  const { engine } = start();
  await engine.syncAll();
  oc.exec("DELETE FROM session_message WHERE seq >= 1");
  seqs.set('ses_main', 0);
  message('ses_main', 'b', 'assistant', 60, answer(60), [tool('glob', 60, done({ pattern: '*.md' }, 'none'))]);
  await engine.syncAll();
  expect(db.prepare("SELECT count(*) AS n FROM step WHERE tool = 'glob'").get()).toEqual({ n: 1 });
});

it('does nothing without OpenCode, or with a database it does not know', async () => {
  const none = createOpencodeAdapter(path.join(dir, 'nowhere'), copies);
  expect(none.detect()).toBe(false);
  expect(await none.refresh!()).toEqual([]);
  expect(none.listFiles()).toEqual([]);
  oc.exec('DROP TABLE session_v2');
  const other = createOpencodeAdapter(home, copies);
  expect(await other.refresh!()).toEqual([]);
  expect(other.listFiles()).toEqual([]);
});

it('reads commands of the user, compactions, and lines it does not know', () => {
  const p = createOpencodeParser({ path: 'x', harness: 'opencode', sessionKey: 's', agentKey: '' }, null);
  const line = (kind: string, data: object) => p.parse(JSON.stringify({ timestamp: '2026-12-20T10:00:00.000Z', type: 'message', id: '1.1', rev: 'done', kind, data }), 7);
  expect(line('shell', { command: 'echo hi', status: 'exited', exit: 0 })).toMatchObject([{ kind: 'step_start', command: 'echo hi' }, { kind: 'step_end', ok: true, exitCode: 0 }]);
  expect(line('compaction', { status: 'completed', reason: 'manual' })).toMatchObject([{ kind: 'compaction', trigger: 'manual' }]);
  expect(line('skill', {})).toEqual([]);
  expect(line('brand-new', {})).toMatchObject([{ kind: 'unknown', reason: 'unknown_type' }]);
  expect(p.parse('{', 8)).toEqual([{ kind: 'unknown', reason: 'bad_json', line: 8 }]);
});

it('knows why a call failed', () => {
  const facts = new Map();
  addFacts(facts, 'opencode', JSON.stringify({ type: 'part', id: 'k', kind: 'tool', data: { name: 'shell', state: { status: 'error', input: { command: 'x' }, error: { type: 'aborted', message: 'The user declined this tool call' } } } }));
  const other = new Map();
  addFacts(other, 'claude', JSON.stringify({ message: { content: [{ type: 'tool_result', tool_use_id: 'k', is_error: true, content: "The user doesn't want to proceed with this tool use." }] } }));
  expect(facts.get('k')).toMatchObject(other.get('k'));
});
