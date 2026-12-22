import { it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { startServer } from '../src/server/server.js';
import { dayLanes } from '../src/queries/day.js';
import { sessionMarks, waitsOf } from '../src/queries/marks.js';
import { listSessions, markSeen, sessionFacets } from '../src/queries/session.js';
import { putSignal, recordEvent } from '../src/live/signals.js';
import { B, CLAUDE_SID, CODEX_SID, T, copyFixtures, testTables } from './helpers.js';

const TOKEN = 'a'.repeat(64);
let srv: Awaited<ReturnType<typeof startServer>>; let db: Db; let root: string; let hooksFile: string; let dataDir: string;
const url = (p: string) => `http://127.0.0.1:${srv.port}${p}`;
const get = (p: string, headers: Record<string, string> = { cookie: `agentdash_token=${TOKEN}` }) => fetch(url(p), { headers, redirect: 'manual' });
const json = async (p: string): Promise<any> => (await get(p)).json();
const post = (p: string, body: unknown) => fetch(url(p), { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' } });
const session = (id: string, tab = '') => `/api/sessions/${encodeURIComponent(id)}${tab}`;

beforeEach(async () => {
  const homes = await copyFixtures();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-web-'));
  dataDir = path.join(root, 'data'); const web = path.join(root, 'web'); const runners = path.join(root, 'runners');
  for (const d of [dataDir, path.join(web, 'assets'), runners]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>agentdash</title>');
  fs.writeFileSync(path.join(web, 'assets', 'index-abc123.js'), 'export {}');
  fs.writeFileSync(path.join(root, 'secret.txt'), 'no');
  fs.writeFileSync(path.join(runners, 'hook.js'), '// hook'); fs.writeFileSync(path.join(runners, 'statusline.js'), '// line');
  hooksFile = path.join(homes.codex, 'hooks.json');
  db = openDb(':memory:');
  const engine = new Engine({ db, adapters: [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)], tables: testTables });
  await engine.syncAll();
  srv = await startServer({ db, engine, tables: testTables, config: { port: 0, token: TOKEN }, now: () => B + 150_000, dataDir, web,
    setup: { env: { CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex }, dataDir, node: process.execPath, runners } });
});
afterEach(() => srv.close());

it('serves the dashboard for its own pages and nothing outside its folder', async () => {
  for (const p of ['/', '/sessions', session(CLAUDE_SID).slice(4), '/settings']) {
    const r = await get(p);
    expect([p, r.status, r.headers.get('content-type')]).toEqual([p, 200, 'text/html; charset=utf-8']);
    expect(r.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(r.headers.get('cache-control')).toBe('no-store');
  }
  const js = await get('/assets/index-abc123.js');
  expect([js.headers.get('content-type'), js.headers.get('cache-control')]).toEqual(['text/javascript; charset=utf-8', 'private, max-age=31536000, immutable']);
  for (const p of ['/nope', '/assets/none.js', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/assets/..%5c..%5csecret.txt', '/C:/secret.txt']) expect([p, (await get(p)).status]).toEqual([p, 404]);
});
it('explains a missing key to a person and stays JSON for the API', async () => {
  const page = await get('/sessions', {});
  expect([page.status, page.headers.get('content-type')]).toEqual([401, 'text/html; charset=utf-8']);
  expect(await page.text()).toContain('Use the link that agentdash printed');
  const api = await get('/api/now', {});
  expect([api.status, api.headers.get('content-type')]).toEqual([401, 'application/json; charset=utf-8']);
  expect((await get('/assets/index-abc123.js', {})).status).toBe(401);
});
it('answers 400 to an address it cannot decode', async () => {
  expect((await get('/api/sessions/%E0%A4%A')).status).toBe(400);
});

it('sorts, finds by prompt text and counts what there is to filter by', async () => {
  const ids = (f: Parameters<typeof listSessions>[1]) => listSessions(db, f, testTables).sessions.map((s) => s.id);
  expect(ids({})).toEqual([CODEX_SID, CLAUDE_SID]);
  const byTokens = listSessions(db, { sort: 'tokens' }, testTables).sessions.map((s) => s.tokens);
  expect(byTokens).toEqual([...byTokens].sort((a, b) => b - a));
  expect(ids({ q: '/health endpoint' })).toEqual([CODEX_SID]);
  expect(listSessions(db, { offset: 5 }, testTables)).toEqual({ total: 2, sessions: [] });
  expect(sessionFacets(db).harnesses).toEqual([{ value: 'claude', sessions: 1 }, { value: 'codex', sessions: 1 }]);
  expect((await json('/api/facets')).branches.map((b: any) => b.value).sort()).toEqual(['feat/x', 'main']);
  expect((await json('/api/facets?project=nope')).branches).toEqual([]);
  expect((await json('/api/sessions?sort=drop&limit=1')).sessions).toHaveLength(1);
});
it('gives each session of the day one lane', async () => {
  const day = await json('/api/day');
  expect(day.lanes.map((l: any) => l.session.id)).toEqual([CODEX_SID]);
  expect(day.lanes[0].work.every(([a, b]: number[]) => a! <= b! && a! >= day.start && b! < day.end)).toBe(true);
  expect(day.lanes[0].prompts[0]).toBe(B + 2000);
  expect(day.lanes[0].failures.length).toBeGreaterThan(0);
  const before = await json(`/api/day?at=${T}`);
  expect(before.lanes.map((l: any) => l.session.id)).toEqual([CLAUDE_SID]);
  // Two prompts 20 minutes apart are two stretches of work.
  expect(before.lanes[0].work.length).toBe(2);
  expect((await get('/api/day?at=x')).status).toBe(400);
  expect(dayLanes(db, B + 86_400_000, B + 2 * 86_400_000, B, () => null)).toEqual([]);
});
it('marks waits, compactions and context along a session', () => {
  recordEvent(db, CODEX_SID, 'permission', B + 1000, 'hook', 'npm i');
  recordEvent(db, CODEX_SID, 'busy', B + 4000, 'hook');
  recordEvent(db, CODEX_SID, 'permission', B + 9000, 'hook', 'git push');
  expect(waitsOf(db, CODEX_SID, B + 9500, null)).toEqual([{ kind: 'permission', from: B + 1000, to: B + 4000, detail: 'npm i' }]);
  putSignal(db, CODEX_SID, { state: 'permission', sinceMs: B + 9000, detail: 'git push', pid: null, source: 'hook' });
  const m = sessionMarks(db, CODEX_SID, testTables, B + 9500, null);
  expect(m.waits.at(-1)).toEqual({ kind: 'permission', from: B + 9000, to: null, detail: 'git push' });
  expect(m.contextWindow).toBe(258400);
  expect(m.context[0]).toEqual([B + 9000, 12500]);
  const claude = sessionMarks(db, CLAUDE_SID, testTables, B, null);
  expect(claude.compactions).toHaveLength(1);
  // The running totals end at the session's own numbers.
  const row = listSessions(db, { harness: 'claude' }, testTables).sessions[0]!;
  expect(claude.totals.at(-1)![1]).toBe(row.tokens);
  expect(claude.totals.at(-1)![2]).toBeCloseTo(row.apiValueUsd.value!, 9);
  expect(sessionMarks(db, CLAUDE_SID, { prices: {}, context: {} }, B, null).totals.at(-1)![2]).toBeNull();
});
it('knows which sessions were not opened since they last did something', async () => {
  db.exec("UPDATE session_seen SET seen_ms = 0 WHERE session_id = ''");
  expect((await json(session(CODEX_SID))).unseen).toBe(true);
  expect((await post('/api/seen', { sessionId: CODEX_SID })).status).toBe(204);
  expect((await json(session(CODEX_SID))).unseen).toBe(false);
  expect((await json(session(CLAUDE_SID))).unseen).toBe(true);
  expect(markSeen(db, 'codex:none', 1)).toBe(false);
  expect((await post('/api/seen', { sessionId: 'codex:none' })).status).toBe(404);
  expect((await post('/api/seen', {})).status).toBe(400);
});
it('counts nothing older than the index as new', () => {
  db.prepare("UPDATE session_seen SET seen_ms = ? WHERE session_id = ''").run(B);
  expect(listSessions(db, {}, testTables).sessions.map((s) => [s.id, s.unseen])).toEqual([[CODEX_SID, true], [CLAUDE_SID, false]]);
});

it('reads content on demand until that is turned off', async () => {
  expect((await json(session(CLAUDE_SID, '/transcript?prompt=1'))).items[0].kind).toBe('prompt');
  expect((await json(session(CLAUDE_SID, '/steps/toolu_02'))).diffs).toHaveLength(1);
  expect((await json(session(CODEX_SID, `/diff?path=${encodeURIComponent('/work/demo/src/health.ts')}`))).changes).toHaveLength(1);
  expect((await get(session(CLAUDE_SID, '/transcript'))).status).toBe(400);
  expect((await get(session(CLAUDE_SID, '/files/x'))).status).toBe(404);
  expect(await (await post('/api/settings', { showContent: false })).json()).toMatchObject({ showContent: false, setupHintClosed: false });
  for (const p of ['/transcript?prompt=1', '/steps/toolu_02', '/diff?path=x']) expect((await get(session(CLAUDE_SID, p))).status).toBe(403);
  expect((await get(session(CLAUDE_SID, '/steps'))).status).toBe(200);
  expect((await post('/api/settings', { showContent: 'yes' })).status).toBe(400);
});
it('writes a harness setting only as the diff showed it', async () => {
  const state = async (item: string) => (await json('/api/setup')).find((s: any) => s.item === item);
  expect(await state('codex-hooks')).toMatchObject({ state: 'off', file: hooksFile, lastSignalMs: null });
  const { plan } = await json('/api/setup/codex-hooks');
  expect(plan.diff).toContain('+');
  expect(fs.existsSync(hooksFile)).toBe(false);
  expect((await post('/api/setup', { item: 'codex-hooks', id: 'f'.repeat(64) })).status).toBe(409);
  fs.writeFileSync(hooksFile, '{"hooks":{}}');
  expect((await post('/api/setup', { item: 'codex-hooks', id: plan.id })).status).toBe(409);
  expect(fs.readFileSync(hooksFile, 'utf8')).toBe('{"hooks":{}}');
  const again = (await json('/api/setup/codex-hooks')).plan;
  const done = await (await post('/api/setup', { item: 'codex-hooks', id: again.id })).json() as any;
  expect(fs.readFileSync(done.backup, 'utf8')).toBe('{"hooks":{}}');
  expect(fs.existsSync(path.join(dataDir, 'bin', 'hook.mjs'))).toBe(true);
  expect((await state('codex-hooks')).state).toBe('on');
  expect((await json('/api/setup/codex-hooks')).plan).toBeNull();
  const back = (await json('/api/setup/codex-hooks?remove=1')).plan;
  // An id for adding does not allow removing.
  expect((await post('/api/setup', { item: 'codex-hooks', id: back.id })).status).toBe(409);
  expect((await post('/api/setup', { item: 'codex-hooks', remove: true, id: back.id })).status).toBe(200);
  expect((await state('codex-hooks')).state).toBe('off');
  expect((await get('/api/setup/other')).status).toBe(404);
});
it('reports a harness file it cannot read', async () => {
  fs.writeFileSync(hooksFile, 'not json');
  expect((await json('/api/setup'))[0]).toMatchObject({ state: 'unreadable', problem: expect.stringContaining('Nothing was changed') });
  expect((await get('/api/setup/codex-hooks')).status).toBe(409);
});
it('lists the price and context tables', async () => {
  expect((await json('/api/tables')).context['claude-test-1']).toBe(200000);
});
