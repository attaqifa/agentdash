import { it, expect, beforeEach } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { openDb, type Db } from '../src/db/db.js';
import { parseStatusLine, storeStatusLine } from '../src/quota/status-line.js';
import { drainSpool } from '../src/live/spool.js';
import { applyPlanned, planSetup } from '../src/setup/changes.js';
import { installRunner, runScript } from './runner-helper.js';

const HOUR = 3_600_000;
// Two hours into the 5-hour window: 40% has passed.
const resets = Math.ceil((Date.now() + 3 * HOUR) / 60_000) * 60;
const input = (o: Record<string, unknown> = {}) => JSON.stringify({
  session_id: 's1', cost: { total_cost_usd: 1.204 }, context_window: { used_percentage: 31.4 },
  rate_limits: { five_hour: { used_percentage: 38.2, resets_at: resets }, seven_day: { used_percentage: 18, resets_at: resets + 86_400 } }, ...o });
const hm = (s: number) => { const d = new Date(s * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
let db: Db;
const rows = () => db.prepare('SELECT harness, window, used_pct, resets_at_ms, source, session_id FROM quota_snapshot ORDER BY observed_ms, window').all().map((r) => ({ ...r }));
beforeEach(() => { db = openDb(':memory:'); });

it('prints quota, context and API value on one line', async () => {
  const r = installRunner('statusline');
  expect(await runScript(r.script, [], input())).toMatchObject({ code: 0, err: '',
    out: `5h 38% (resets ${hm(resets)})  week 18%  context 31%  API value $1.20\n` });
});
it('marks a 5-hour quota that runs ahead of the clock', async () => {
  const r = installRunner('statusline');
  const fast = input({ rate_limits: { five_hour: { used_percentage: 42, resets_at: resets } } });
  expect((await runScript(r.script, [], fast)).out).toBe(`5h 42%! (resets ${hm(resets)})  context 31%  API value $1.20\n`);
});
it('leaves out what it does not know, and then sends nothing', async () => {
  const r = installRunner('statusline');
  expect((await runScript(r.script, [], input({ rate_limits: undefined }))).out).toBe('context 31%  API value $1.20\n');
  expect((await runScript(r.script, [], input({ rate_limits: {}, context_window: { used_percentage: null } }))).out).toBe('API value $1.20\n');
  for (const bad of ['garbage', '', 'null']) expect(await runScript(r.script, [], bad)).toMatchObject({ code: 0, out: '', err: '' });
  expect(r.spool()).toEqual([]);
});
it('sends the reading in milliseconds, or keeps one spool file per five minutes', async () => {
  const got: any[] = [];
  const s = http.createServer((q, a) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { got.push([q.url, JSON.parse(b)]); a.writeHead(204).end(); }); });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const r = installRunner('statusline', { port: (s.address() as AddressInfo).port, token: 'a'.repeat(64) });
  await runScript(r.script, [], input());
  s.close(); s.closeAllConnections();
  expect(got).toEqual([['/api/statusline', { v: 1, kind: 'statusline', at: expect.any(Number), sessionId: 's1',
    fiveHour: { usedPct: 38.2, resetsAt: resets * 1000 }, sevenDay: { usedPct: 18, resetsAt: (resets + 86_400) * 1000 } }]]);
  expect(r.spool()).toEqual([]);
  for (let i = 0; i < 3; i++) await runScript(r.script, [], input());
  expect(r.spool().length).toBeLessThanOrEqual(2);
  expect(drainSpool(db, path.join(r.dir, 'spool'), Date.now())).toEqual([]);
  expect(rows()).toHaveLength(2);
}, 15_000);
it('shows the status line it replaced first, and survives a broken or slow one', async () => {
  const r = installRunner('statusline');
  const wrap = (code: string) => {
    fs.writeFileSync(path.join(r.dir, 'other.cjs'), code);
    fs.writeFileSync(path.join(r.dir, 'statusline-original.json'), JSON.stringify({ value: { type: 'command', command: `node "${path.join(r.dir, 'other.cjs').replaceAll('\\', '/')}"` } }));
  };
  wrap("let b='';process.stdin.on('data',d=>b+=d).on('end',()=>console.log('mine '+JSON.parse(b).session_id))");
  const short = input({ rate_limits: undefined, cost: undefined });
  expect((await runScript(r.script, [], short)).out).toBe('mine s1\ncontext 31%\n');
  wrap('process.exit(3)');
  expect((await runScript(r.script, [], short)).out).toBe('context 31%\n');
  wrap('setInterval(() => {}, 1000); console.log("partial")');
  const slow = await runScript(r.script, [], short);
  expect(slow.out).toBe('context 31%\n');
  expect(slow.ms).toBeLessThan(4000);
}, 20_000);

it('stores a reading once, again when it changes or grows old', () => {
  const at = 1_800_000_000_000;
  const line = (ms: number, usedPct: number) => parseStatusLine({ v: 1, kind: 'statusline', at: ms, sessionId: 's1', fiveHour: { usedPct, resetsAt: at + HOUR } }, at + HOUR)!;
  expect(storeStatusLine(db, line(at, 10))).toBe(true);
  expect(storeStatusLine(db, line(at + 1000, 10))).toBe(false);
  expect(storeStatusLine(db, line(at + 2000, 11))).toBe(true);
  expect(storeStatusLine(db, line(at + 2000 + 5 * 60_000, 11))).toBe(true);
  expect(rows()).toHaveLength(3);
  expect(rows()[0]).toEqual({ harness: 'claude', window: 'five_hour', used_pct: 10, resets_at_ms: at + HOUR, source: 'status_line', session_id: 'claude:s1' });
});
it('rejects readings that make no sense', () => {
  const ok = { v: 1, kind: 'statusline', at: 5, sessionId: 's1', fiveHour: { usedPct: 1, resetsAt: 9 } };
  expect(parseStatusLine(ok, 10)).toEqual(ok);
  for (const bad of [null, { ...ok, v: 2 }, { ...ok, kind: 'x' }, { ...ok, sessionId: 1 }, { ...ok, fiveHour: { usedPct: 'a', resetsAt: 9 } }, { ...ok, fiveHour: undefined }]) {
    expect(parseStatusLine(bad, 10)).toBeNull();
  }
});

it('installs around an existing status line and puts it back unchanged', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-sl-'));
  const env = { CLAUDE_CONFIG_DIR: root };
  const file = path.join(root, 'settings.json');
  const dataDir = path.join(root, 'data');
  const run = (remove = false, node = '/usr/bin/node') => planSetup(['claude-statusline'], { env, dataDir, node, remove }).map((p) => applyPlanned(p, path.join(dataDir, 'backups')));
  const text = '{"a": 1, "statusLine": {"type":"command",  "command":"mine.sh", "padding": 2}, "b": 2}\n';
  fs.writeFileSync(file, text);
  run();
  const bin = `${dataDir.replaceAll('\\', '/')}/bin/statusline.mjs`;
  expect(JSON.parse(fs.readFileSync(file, 'utf8')).statusLine).toEqual({ type: 'command', command: `"/usr/bin/node" "${bin}"`, padding: 2 });
  const saved = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'statusline-original.json'), 'utf8')).value.command;
  expect(saved()).toBe('mine.sh');
  expect(run()).toEqual([]);
  run(false, '/new/node'); // an update must not save agentdash's own line as the original
  expect(saved()).toBe('mine.sh');
  run(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(text);
  expect(fs.existsSync(path.join(dataDir, 'statusline-original.json'))).toBe(false);

  fs.writeFileSync(file, '{"a": 1}');
  run(); run(true);
  expect(fs.readFileSync(file, 'utf8')).toBe('{"a": 1}');
});
it('uses the bare node command on Windows when it is the same node', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-sl-'));
  const [p] = planSetup(['claude-statusline'], { env: { CLAUDE_CONFIG_DIR: root, PATH: path.dirname(process.execPath) }, dataDir: root, node: process.execPath });
  const command: string = JSON.parse(p!.after).statusLine.command;
  if (process.platform === 'win32') expect(command.startsWith('node "')).toBe(true);
  else expect(command.startsWith('"/')).toBe(true);
});
it.runIf(process.platform === 'win32')('never runs a bash that lies in the project folder', async () => {
  const r = installRunner('statusline');
  fs.writeFileSync(path.join(r.dir, 'statusline-original.json'), JSON.stringify({ value: { type: 'command', command: 'echo hello' } }));
  const project = path.join(r.dir, 'project');
  fs.mkdirSync(project);
  fs.copyFileSync(process.execPath, path.join(project, 'bash.exe'));
  // Preloaded by every node, so a planted copy leaves a mark when it runs.
  const mark = path.join(r.dir, 'mark.cjs');
  fs.writeFileSync(mark, "if (/bash/.test(process.execPath)) require('fs').writeFileSync(__dirname + '/planted-ran', '')");
  const env: NodeJS.ProcessEnv = { ...process.env, MSYSTEM: 'MINGW64', NODE_OPTIONS: `--require "${mark.replaceAll('\\', '/')}"` };
  for (const k of Object.keys(env)) if (/^NoDefaultCurrentDirectoryInExePath$/i.test(k)) delete env[k];
  await runScript(r.script, [], input(), { cwd: project, env });
  expect(fs.existsSync(path.join(r.dir, 'planted-ran'))).toBe(false);
}, 20_000);
