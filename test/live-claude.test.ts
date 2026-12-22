import { it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { startServer } from '../src/server/server.js';
import { LiveClaudeQuota } from '../src/quota/live-claude.js';
import { readSettings } from '../src/settings.js';
import { testTables } from './helpers.js';

const TOKEN = 'fake-access-token-for-tests';
const MIN = 60_000;
const T0 = 1_800_000_000_000;
let dir: string; let db: Db; let now: number; let active: boolean; let reads: number; let creds: string; let live: LiveClaudeQuota;
let calls: Array<{ url: string; init: any }>; let reply: () => Response | Promise<Response>;
const good = (pct = 42) => new Response(JSON.stringify({
  five_hour: { utilization: pct, resets_at: new Date(T0 + 3 * 60 * MIN).toISOString() },
  seven_day: { utilization: 7.5, resets_at: new Date(T0 + 5000 * MIN).toISOString() }, seven_day_opus: null }));
const status = (n: number) => () => new Response('{}', { status: n });
const login = (expiresAt = T0 + 1e9) => JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, refreshToken: 'never-use', expiresAt } });
const rows = () => db.prepare('SELECT window, used_pct, resets_at_ms, observed_ms, source FROM quota_snapshot ORDER BY id').all().map((r) => ({ ...r })) as any[];
const at = async (ms: number) => { now = T0 + ms; await live.tick(); };
const make = () => new LiveClaudeQuota({ db, dataDir: dir, now: () => now, isActive: () => active,
  readCredentials: async () => { reads++; return creds; },
  fetch: (async (url: any, init: any) => { calls.push({ url: String(url), init }); return reply(); }) as typeof fetch });
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-lq-')); db = openDb(':memory:');
  now = T0; active = true; reads = 0; creds = login(); calls = []; reply = () => good(); live = make();
});
afterEach(() => { live.stop(); vi.restoreAllMocks(); });

it('does nothing while it is off, and is off by default', async () => {
  await live.tick(); await live.check();
  expect([reads, calls.length]).toEqual([0, 0]);
  expect(readSettings(dir).liveClaudeQuota).toEqual({ enabled: false, acceptedAt: null, disabledReason: null });
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"liveClaudeQuota": {"enabled": "yes"}}');
  await make().tick();
  expect(reads).toBe(0);
});
it('stores both windows, from the one allowed address', async () => {
  live.setEnabled(true);
  await live.tick();
  expect(rows()).toEqual([
    { window: 'five_hour', used_pct: 42, resets_at_ms: T0 + 3 * 60 * MIN, observed_ms: T0, source: 'usage_endpoint' },
    { window: 'seven_day', used_pct: 7.5, resets_at_ms: T0 + 5000 * MIN, observed_ms: T0, source: 'usage_endpoint' }]);
  expect(calls[0]!.url).toBe('https://api.anthropic.com/api/oauth/usage');
  expect(calls[0]!.init).toMatchObject({ redirect: 'error', headers: { authorization: `Bearer ${TOKEN}` } });
  expect(calls[0]!.init.method ?? 'GET').toBe('GET');
});
it('asks every five minutes while a session is active, and on demand when the reading is old', async () => {
  live.setEnabled(true);
  await at(0); await at(4 * MIN); expect(calls).toHaveLength(1);
  await at(5 * MIN); expect(calls).toHaveLength(2);
  active = false;
  await at(20 * MIN); expect(calls).toHaveLength(2);
  await live.check(); await live.check(); expect(calls).toHaveLength(3);
});
it('asks once when two requests come together', async () => {
  live.setEnabled(true);
  await Promise.all([live.check(), live.check(), live.tick()]);
  expect(calls).toHaveLength(1);
});
it('waits when the login has expired, and never touches the refresh token', async () => {
  live.setEnabled(true); creds = login(T0 - 1);
  await live.tick();
  expect(calls).toHaveLength(0);
  expect(live.state().problem).toMatch(/expired/);
  creds = login(); await at(MIN);
  expect(calls).toHaveLength(1);
  expect(JSON.stringify(calls)).not.toContain('never-use');
  expect(live.state().problem).toBeNull();
});
it('turns itself off after three refusals in a row', async () => {
  live.setEnabled(true); reply = status(401);
  await at(0); await at(5 * MIN); reply = () => good(); await at(10 * MIN);
  reply = status(403); await at(15 * MIN); await at(20 * MIN);
  expect(readSettings(dir).liveClaudeQuota.enabled).toBe(true);
  await at(25 * MIN);
  expect(readSettings(dir).liveClaudeQuota).toMatchObject({ enabled: false, disabledReason: expect.stringContaining('403') });
  const n = calls.length; await at(90 * MIN); expect(calls).toHaveLength(n);
});
it('backs off up to 30 minutes on rate limits, server errors and no network', async () => {
  live.setEnabled(true); reply = status(429);
  const asked: number[] = [];
  for (let m = 0; m <= 105; m++) { const n = calls.length; await at(m * MIN); if (calls.length > n) asked.push(m);
    if (m === 10) reply = status(500); if (m === 30) reply = () => { throw new TypeError('fetch failed'); }; }
  expect(asked).toEqual([0, 10, 30, 60, 90]);
  reply = () => good(); await at(120 * MIN); await at(125 * MIN);
  expect(calls).toHaveLength(7);
});
it('skips an unknown reply and says so', async () => {
  live.setEnabled(true);
  for (const body of ['[]', 'null', '<html>', '{"five_hour": 3}', '{"five_hour": {"utilization": "9", "resets_at": 4}}', '{}']) {
    reply = () => new Response(body); now += 31 * MIN; await live.tick();
    expect(live.state().problem).toBe('usage endpoint format changed');
  }
  expect(rows()).toEqual([]);
  reply = () => new Response('{"five_hour": {"utilization": 0, "resets_at": null}, "seven_day": null}');
  now += 31 * MIN; await live.tick();
  expect(live.state().problem).toBeNull();
  expect(rows()).toEqual([]);
});
it('stores nothing when it is turned off while asking', async () => {
  live.setEnabled(true);
  reply = async () => { live.setEnabled(false); return good(); };
  await live.tick();
  expect(rows()).toEqual([]);
});
it('leaves the token nowhere, also when things fail', async () => {
  const out = ['log', 'warn', 'error'].map((m) => vi.spyOn(console, m as 'log').mockImplementation(() => {}));
  live.setEnabled(true);
  await at(0);
  reply = () => { throw new Error(`bad header Bearer ${TOKEN}`); }; await at(5 * MIN);
  reply = () => new Response(JSON.stringify({ error: TOKEN })); await at(60 * MIN);
  creds = `{broken ${TOKEN}`; await at(120 * MIN);
  const everything = JSON.stringify([live.state(), fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), db.prepare('SELECT * FROM quota_snapshot').all(), out.map((s) => s.mock.calls)]);
  expect(everything).not.toContain(TOKEN);
});
it('is turned on only through the API, with the box ticked', async () => {
  const srv = await startServer({ db, engine: new Engine({ db, adapters: [], tables: testTables }), tables: testTables,
    config: { port: 0, token: 'a'.repeat(64) }, liveQuota: live });
  const headers = { authorization: 'Bearer ' + 'a'.repeat(64), 'content-type': 'application/json' };
  const base = `http://127.0.0.1:${srv.port}/api`;
  const post = async (b: unknown) => (await fetch(`${base}/settings/live-claude-quota`, { method: 'POST', headers, body: JSON.stringify(b) })).status;
  try {
    expect(await post({ enabled: true })).toBe(400);
    expect(await post({ enabled: true, accept: 'yes' })).toBe(400);
    expect(await post(null)).toBe(400);
    expect(readSettings(dir).liveClaudeQuota.enabled).toBe(false);
    expect(await post({ enabled: true, accept: true })).toBe(200);
    expect(await (await fetch(`${base}/settings`, { headers })).json()).toMatchObject({ liveClaudeQuota: { enabled: true, acceptedAt: T0, problem: null } });
    await fetch(`${base}/now`, { headers });
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(await (await fetch(`${base}/health`, { headers })).json()).toMatchObject({ liveClaudeQuota: { enabled: true, problem: null } });
    expect(await post({ enabled: false })).toBe(200);
    expect(readSettings(dir).liveClaudeQuota.enabled).toBe(false);
  } finally { await srv.close(); }
});
