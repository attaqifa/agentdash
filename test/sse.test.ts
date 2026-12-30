import { it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, type Db } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { startServer } from '../src/server/server.js';
import { startApp } from '../src/app.js';
import { packageVersion } from '../src/config.js';
import { testTables, copyFixtures } from './helpers.js';

const auth = { authorization: 'Bearer ' + 'a'.repeat(64) };
let srv: Awaited<ReturnType<typeof startServer>>; let db: Db; const open: AbortController[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function listen(url: string, headers: Record<string, string>) {
  const ac = new AbortController(); open.push(ac);
  const res = await fetch(url, { headers, signal: ac.signal });
  const got: Array<{ event: string; data: any; at: number }> = [];
  const state = { ended: false };
  if (res.ok) void (async () => {
    let buf = '';
    try {
      for await (const chunk of res.body!.pipeThrough(new TextDecoderStream())) {
        buf += chunk;
        for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
          const m = /^event: (.*)\ndata: (.*)$/.exec(buf.slice(0, i));
          if (m) got.push({ event: m[1]!, data: JSON.parse(m[2]!), at: Date.now() });
        }
      }
    } catch { /* aborted */ }
    state.ended = true;
  })();
  return { res, got, state, close: () => ac.abort() };
}
const events = (h = auth) => listen(`http://127.0.0.1:${srv.port}/api/events`, h);
beforeEach(async () => {
  db = openDb(':memory:');
  srv = await startServer({ db, engine: new Engine({ db, adapters: [], tables: testTables }), tables: testTables, config: { port: 0, token: 'a'.repeat(64) } });
});
afterEach(async () => { for (const a of open.splice(0)) a.abort(); await srv.close(); });

it('needs the token, and says hello', async () => {
  expect((await events({} as typeof auth)).res.status).toBe(401);
  const c = await events();
  expect(c.res.headers.get('content-type')).toBe('text/event-stream');
  await wait(50);
  expect(c.got).toMatchObject([{ event: 'hello', data: { version: packageVersion() } }]);
});
it('merges a burst of changes into one event', async () => {
  const c = await events();
  for (let i = 0; i < 50; i++) srv.notify([`codex:${i % 5}`]);
  await wait(500);
  expect(c.got.slice(1).map((e) => [e.event, e.data])).toEqual([['sessions', { ids: ['codex:0', 'codex:1', 'codex:2', 'codex:3', 'codex:4'] }]]);
});
it('says when a quota reading arrived', async () => {
  const c = await events();
  const r = await fetch(`http://127.0.0.1:${srv.port}/api/statusline`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({ v: 1, kind: 'statusline', at: Date.now(), sessionId: 's', fiveHour: { usedPct: 5, resetsAt: Date.now() + 1000 } }) });
  expect(r.status).toBe(204);
  await wait(500);
  expect(c.got.map((e) => e.event)).toEqual(['hello', 'quota']);
});
it('serves twenty clients at most, and frees a place when one leaves', async () => {
  const all = await Promise.all(Array.from({ length: 20 }, () => events()));
  expect(all.every((c) => c.res.status === 200)).toBe(true);
  expect((await events()).res.status).toBe(503);
  all[0]!.close();
  await wait(100);
  expect((await events()).res.status).toBe(200);
});
it('ends open streams when the server closes', async () => {
  const c = await events();
  await srv.close();
  await wait(50);
  expect(c.state.ended).toBe(true);
});
it('pushes a Claude status change within a second', async () => {
  const homes = await copyFixtures();
  fs.mkdirSync(path.join(homes.claude, 'sessions'));
  const app = await startApp({ env: { AGENTDASH_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'ad-')), CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, XDG_DATA_HOME: path.join(homes.codex, 'xdg') }, port: 0 });
  try {
    await app.ready;
    const headers = { authorization: `Bearer ${new URL(app.url).searchParams.get('token')}` };
    const c = await listen(new URL('/api/events', app.url).href, headers);
    await wait(400);
    const at = Date.now();
    fs.writeFileSync(path.join(homes.claude, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, status: 'waiting', waitingFor: 'permission prompt',
      sessionId: '11111111-1111-4111-8111-111111111111', statusUpdatedAt: at, updatedAt: at }));
    await wait(1100);
    const e = c.got.find((x) => x.event === 'sessions' && x.data.ids.includes('claude:11111111-1111-4111-8111-111111111111') && x.at >= at);
    expect(e).toBeDefined();
    expect(e!.at - at).toBeLessThan(1000);
    const now: any = await (await fetch(new URL('/api/now', app.url), { headers })).json();
    expect(now.needsYou[0]).toMatchObject({ kind: 'permission', harness: 'claude' });
    expect(now.active[0].status.kind).toBe('permission');
  } finally { await app.stop(); }
}, 15_000);
