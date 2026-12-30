import { it, expect, beforeEach, afterEach } from 'vitest';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { openDb } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { startServer } from '../src/server/server.js';
import { startApp, openBrowser } from '../src/app.js';
import { copyFixtures, testTables, B, CLAUDE_SID, CODEX_SID } from './helpers.js';

let srv: Awaited<ReturnType<typeof startServer>>; let cookie: string; let signalled: string[];
const get = (p: string, h: Record<string, string> = {}) => fetch(`http://127.0.0.1:${srv.port}${p}`, { headers: { cookie, ...h }, redirect: 'manual' });
const json = async (p: string): Promise<any> => (await get(p)).json();
// fetch cannot set Host, so the rebinding check uses node:http
const rawStatus = (p: string, headers: Record<string, string>) => new Promise<number>((ok, fail) =>
  http.get({ host: '127.0.0.1', port: srv.port, path: p, headers }, (r) => { r.resume(); ok(r.statusCode!); }).on('error', fail));
beforeEach(async () => {
  const homes = await copyFixtures(); const db = openDb(':memory:');
  const engine = new Engine({ db, adapters: [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)], tables: testTables });
  await engine.syncAll();
  srv = await startServer({ db, engine, tables: testTables, config: { port: 0, token: 'a'.repeat(64) }, now: () => B + 150000,
    onSignal: (ids) => signalled.push(...ids) });
  signalled = [];
  cookie = `agentdash_token=${'a'.repeat(64)}`;
});
afterEach(() => srv.close());
it('trades the URL token for a cookie and guards every request', async () => {
  const r = await fetch(`http://127.0.0.1:${srv.port}/?token=${'a'.repeat(64)}`, { redirect: 'manual' });
  expect(r.status).toBe(302);
  expect(r.headers.get('set-cookie')).toContain('HttpOnly');
  expect(r.headers.get('set-cookie')).toContain('SameSite=Strict');
  expect((await fetch(`http://127.0.0.1:${srv.port}/api/health`)).status).toBe(401);
  expect((await get('/api/health', { cookie: 'agentdash_token=' + 'b'.repeat(64) })).status).toBe(401);
  expect((await get('/api/health', { cookie: '', authorization: 'Bearer ' + 'a'.repeat(64) })).status).toBe(200);
  expect(await rawStatus('/api/health', { cookie, host: `evil.example:${srv.port}` })).toBe(403);
  expect(await rawStatus('/api/health', { cookie, host: `localhost:${srv.port}` })).toBe(200);
  const ok = await get('/api/health');
  expect(ok.status).toBe(200);
  expect(ok.headers.get('access-control-allow-origin')).toBeNull();
  expect((await fetch(`http://127.0.0.1:${srv.port}/api/health`, { method: 'POST', headers: { cookie } })).status).toBe(405);
});
it('serves sessions, details and tabs', async () => {
  expect((await json('/api/sessions?harness=codex')).total).toBe(1);
  expect((await json('/api/sessions?hadFailures=1')).total).toBe(2);
  const d = await json(`/api/sessions/${encodeURIComponent(CLAUDE_SID)}`);
  expect(d.numbers.contextFill).toMatchObject({ mark: 'computed', value: { tokens: 21508, window: 200000 } });
  expect(d.numbers.apiValueUsd.value).toBeCloseTo(0.09419, 9);
  expect(d.numbers.quotaShare.value.fiveHour).toMatchObject({ value: null, mark: 'not_recorded' });
  expect((await json(`/api/sessions/${encodeURIComponent(CLAUDE_SID)}/steps`))).toHaveLength(9);
  expect((await json(`/api/sessions/${encodeURIComponent(CODEX_SID)}/commands`))[0]).toMatchObject({ command: 'npm test', exitCode: 1 });
  expect((await get('/api/sessions/claude%3Anope')).status).toBe(404);
});
it('serves quota and today', async () => {
  const q = await json('/api/quota');
  expect(q.find((r: any) => r.harness === 'codex').windows.five_hour).toMatchObject({ usedPct: 14, projection: { hitsAt: 1796204956500 } });
  expect(await json('/api/today')).toMatchObject({ sessions: 1, tokens: 41400, activeMs: 148000 });
});
it('binds to 127.0.0.1 only', () => {
  expect(new URL(srv.url).hostname).toBe('127.0.0.1');
});
it('starts the whole app from the environment', async () => {
  const homes = await copyFixtures();
  const app = await startApp({ env: { AGENTDASH_HOME: await mkdtemp(path.join(os.tmpdir(), 'ad-')), CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, XDG_DATA_HOME: path.join(homes.codex, 'xdg') }, port: 0 });
  await app.ready;
  const token = new URL(app.url).searchParams.get('token')!;
  const r = await fetch(new URL('/api/sessions', app.url), { headers: { authorization: `Bearer ${token}` } });
  expect(((await r.json()) as any).total).toBe(2);
  await app.stop();
});
it('opens the browser with the platform command', () => {
  const calls: any[] = [];
  openBrowser('http://127.0.0.1:1/?token=x', ((cmd: string, args: string[]) => { calls.push([cmd, args]); return { unref() {}, on() {} }; }) as any);
  expect(calls[0][0]).toBe(process.platform === 'win32' ? path.join(process.env.SystemRoot!, 'System32', 'cmd.exe') : process.platform === 'darwin' ? 'open' : 'xdg-open');
});
it('receives hook events on the one POST route', async () => {
  const post = (body: string, h: Record<string, string> = {}, p = '/api/hook') => fetch(`http://127.0.0.1:${srv.port}${p}`,
    { method: 'POST', body, headers: { authorization: 'Bearer ' + 'a'.repeat(64), 'content-type': 'application/json', ...h } });
  const event = JSON.stringify({ v: 1, harness: 'codex', at: B, event: 'PermissionRequest', sessionId: 's9', command: 'npm i' });
  expect((await post(event, { authorization: 'Bearer nope' })).status).toBe(401);
  expect((await post(event, { 'content-type': 'text/plain' })).status).toBe(415);
  expect((await post('{"x":"' + 'y'.repeat(65 * 1024) + '"}')).status).toBe(413);
  expect((await post('nope')).status).toBe(400);
  expect((await post('{}')).status).toBe(400);
  expect((await post(event, {}, '/api/health')).status).toBe(405);
  expect(signalled).toEqual([]);
  expect((await post(event)).status).toBe(204);
  expect(signalled).toEqual(['codex:s9']);
});
it('writes the running port for hooks, and removes it on stop', async () => {
  const homes = await copyFixtures();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const app = await startApp({ env: { AGENTDASH_HOME: dir, CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, XDG_DATA_HOME: path.join(homes.codex, 'xdg') }, port: 0 });
  expect(JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8'))).toEqual({ port: Number(new URL(app.url).port), pid: process.pid });
  await app.stop();
  expect(existsSync(path.join(dir, 'run.json'))).toBe(false);
});
it('turns desktop notifications on and off, and takes focus reports', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const homes = await copyFixtures();
  const app = await startApp({ env: { AGENTDASH_HOME: dir, CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, XDG_DATA_HOME: path.join(homes.codex, 'xdg') }, port: 0 });
  const token = new URL(app.url).searchParams.get('token')!;
  const post = async (p: string, body: unknown): Promise<any> => (await fetch(new URL(p, app.url),
    { method: 'POST', body: JSON.stringify(body), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } })).json();
  expect(await post('/api/focus', { focused: true })).toEqual({ notifications: false });
  expect(await post('/api/settings/notifications', { enabled: 'yes' })).toHaveProperty('error');
  expect((await post('/api/settings/notifications', { enabled: true })).notifications.enabled).toBe(true);
  expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')).notifications).toEqual({ enabled: true });
  expect(await post('/api/focus', {})).toEqual({ notifications: true });
  expect(await post('/api/settings/alerts', { failures: 99 })).toHaveProperty('error');
  expect((await post('/api/settings/alerts', { failures: 4 })).alerts).toEqual({ stuckMinutes: 15, failures: 4, contextPct: 80, quotaPct: 90 });
  expect(JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8')).notifications).toEqual({ enabled: true });
  const recap = await (await fetch(new URL('/api/recap?range=week&back=1', app.url), { headers: { authorization: `Bearer ${token}` } })).json() as { range: string; back: number };
  expect(recap).toMatchObject({ range: 'week', back: 1, running: false });
  await app.ready;
  await app.stop();
});
it('gives CSV files to save, and settings only when it knows where they are', async () => {
  const r = await get('/api/export/sessions.csv?harness=codex');
  expect(r.status).toBe(200);
  expect(r.headers.get('content-type')).toBe('text/csv; charset=utf-8');
  expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="agentdash-sessions-\d{4}-\d\d-\d\d\.csv"$/);
  expect((await r.text()).trimEnd().split('\r\n')).toHaveLength(2);
  expect((await get('/api/export/days.csv?days=7')).status).toBe(200);
  for (const p of ['/api/export', '/api/export/x.csv', '/api/export/days.csv/x', '/api/configuration', '/api/configuration/text', '/api/year/x', '/api/analytics/x']) expect((await get(p)).status, p).toBe(404);
  expect((await json('/api/year')).days.length).toBeGreaterThan(364);
  expect((await json('/api/analytics?days=7')).total.sessions).toBeGreaterThan(0);
  expect(await json('/api/running')).toEqual({ pid: process.pid });
});
