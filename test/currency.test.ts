import { it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { startServer } from '../src/server/server.js';
import { ExchangeRates } from '../src/currency.js';
import { readSettings } from '../src/settings.js';
import { testTables } from './helpers.js';

const HOUR = 3_600_000;
const T0 = 1_800_000_000_000;
let dir: string; let now: number; let calls: string[]; let reply: () => Response; let rates: ExchangeRates;
const good = (idr = 18_000) => new Response(JSON.stringify({ amount: 1, base: 'USD', date: '2026-12-29', rates: { IDR: idr, EUR: 0.9, BAD: -1, nope: 2 } }));
const make = () => new ExchangeRates({ dataDir: dir, now: () => now, fetch: (async (url: any) => { calls.push(String(url)); return reply(); }) as typeof fetch });
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-fx-')); now = T0; calls = []; reply = () => good(); rates = make(); });
afterEach(() => { rates.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

it('asks nothing and shows dollars until it is turned on', async () => {
  await rates.tick();
  expect(calls).toEqual([]);
  expect(rates.state()).toEqual({ code: 'USD', rate: 1, date: null, online: false, codes: ['USD'], problem: null });
  expect(rates.setCode('IDR')).toBe(false);
});
it('gets the rates when it is turned on, and takes only currencies it has a rate for', async () => {
  await rates.setOnline(true);
  expect(calls).toEqual(['https://api.frankfurter.dev/v1/latest?base=USD']);
  expect(rates.state().codes).toEqual(['USD', 'EUR', 'IDR']);
  expect(rates.setCode('IDR')).toBe(true);
  expect(rates.setCode('BAD')).toBe(false);
  expect(rates.state()).toMatchObject({ code: 'IDR', rate: 18_000, date: '2026-12-29', online: true, problem: null });
});
it('asks again after twelve hours, and keeps the last rates when that fails', async () => {
  await rates.setOnline(true);
  rates.setCode('IDR');
  now = T0 + 11 * HOUR; await rates.tick(); expect(calls).toHaveLength(1);
  reply = () => new Response('', { status: 503 });
  now = T0 + 12 * HOUR; await rates.tick(); await rates.tick(); expect(calls).toHaveLength(2);
  expect(rates.state()).toMatchObject({ rate: 18_000, problem: 'the rate service answered 503' });
  reply = () => good(19_000);
  now = T0 + 13 * HOUR; await rates.tick();
  expect(rates.state()).toMatchObject({ rate: 19_000, problem: null });
});
it('says so when the answer is something else', async () => {
  for (const body of ['nope', '{}', 'null', '{"base":"EUR","date":"2026-12-29","rates":{"IDR":1}}', '{"base":"USD","date":"2026-12-29","rates":{}}']) {
    reply = () => new Response(body);
    await rates.setOnline(true);
    expect(rates.state(), body).toMatchObject({ codes: ['USD'], problem: expect.any(String) });
  }
});
it('uses the saved rates after a restart, also when it is off', async () => {
  await rates.setOnline(true);
  rates.setCode('EUR');
  await rates.setOnline(false);
  now += 100 * HOUR;
  const again = make();
  await again.tick();
  expect(calls).toHaveLength(1);
  expect(again.state()).toMatchObject({ code: 'EUR', rate: 0.9, online: false });
  fs.writeFileSync(path.join(dir, 'rates.json'), 'broken');
  expect(make().state()).toMatchObject({ code: 'USD', rate: 1 });
});
it('is changed through the server', async () => {
  const db = openDb(':memory:');
  const server = await startServer({ db, engine: new Engine({ db, adapters: [], tables: testTables }), config: { port: 0, token: 'tok' }, tables: testTables, port: 0, dataDir: dir, currency: rates });
  const headers = { authorization: 'Bearer tok', 'content-type': 'application/json' };
  const post = (b: unknown) => fetch(new URL('/api/settings/currency', server.url), { method: 'POST', headers, body: JSON.stringify(b) });
  try {
    for (const b of [{}, null, { online: 'yes' }, { code: 5 }, { code: 'IDR' }, { online: true, code: 'IDR' }]) expect((await post(b)).status, JSON.stringify(b)).toBe(400);
    expect(calls).toEqual([]);
    expect(await (await post({ online: true })).json()).toMatchObject({ currency: { online: true, code: 'USD' } });
    expect((await post({ code: 'IDR' })).status).toBe(200);
    expect(await (await fetch(new URL('/api/currency', server.url), { headers })).json()).toMatchObject({ code: 'IDR', rate: 18_000 });
    expect(readSettings(dir).currency).toEqual({ code: 'IDR', online: true });
  } finally {
    await server.close();
    db.close();
  }
});
