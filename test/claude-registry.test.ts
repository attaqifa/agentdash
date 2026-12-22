import { it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readRegistry, watchRegistry } from '../src/live/claude-registry.js';
import { isAlive, listProcesses, type ProcInfo } from '../src/live/process.js';

let home: string;
const put = (pid: number, body: unknown) =>
  fs.writeFileSync(path.join(home, 'sessions', `${pid}.json`), typeof body === 'string' ? body : JSON.stringify(body));
const entry = (pid: number, extra: Record<string, unknown> = {}) =>
  ({ pid, sessionId: `s${pid}`, status: 'busy', statusUpdatedAt: 5000, updatedAt: 6000, entrypoint: 'cli', ...extra });
const deps = (o: Partial<{ alive: boolean; bootMs: number; procs: Map<number, ProcInfo> }> = {}) =>
  ({ isAlive: () => o.alive ?? true, bootMs: o.bootMs ?? 0, procs: o.procs ?? new Map<number, ProcInfo>() });

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-reg-'));
  fs.mkdirSync(path.join(home, 'sessions'));
});

it('maps every documented state', () => {
  put(1, entry(1));
  put(2, entry(2, { status: 'waiting', waitingFor: 'permission prompt' }));
  put(3, entry(3, { status: 'waiting', waitingFor: 'answer to a question' }));
  put(4, entry(4, { status: 'idle' }));
  expect(readRegistry(home, deps())).toEqual([
    { pid: 1, sessionId: 's1', state: 'busy', sinceMs: 5000, detail: null, alive: true },
    { pid: 2, sessionId: 's2', state: 'permission', sinceMs: 5000, detail: null, alive: true },
    { pid: 3, sessionId: 's3', state: 'input', sinceMs: 5000, detail: 'answer to a question', alive: true },
    { pid: 4, sessionId: 's4', state: 'idle', sinceMs: 5000, detail: null, alive: true },
  ]);
});
it('never opens .key files', () => {
  put(1, entry(1));
  fs.writeFileSync(path.join(home, 'sessions', '1.key'), 'peer-token');
  fs.writeFileSync(path.join(home, 'sessions', 'notes.json'), JSON.stringify(entry(9)));
  const spy = vi.spyOn(fs, 'readFileSync');
  try {
    expect(readRegistry(home, deps())).toHaveLength(1);
    expect(spy.mock.calls.map((c) => path.basename(String(c[0])))).toEqual(['1.json']);
  } finally { spy.mockRestore(); }
});
it('skips spare processes, half-written files and unknown states', () => {
  put(1, { pid: 1, sessionId: 's1', spare: true });
  put(2, '{"pid":2,"sess');
  put(3, entry(3, { status: 'compacting-or-new' }));
  put(4, 'null');
  put(5, entry(5, { sessionId: undefined }));
  expect(readRegistry(home, deps())).toEqual([]);
});
it('does not trust a leftover file', () => {
  put(7, entry(7));
  const alive = (d: ReturnType<typeof deps>) => readRegistry(home, d)[0]!.alive;
  expect(alive(deps({ alive: false }))).toBe(false);
  expect(alive(deps({ bootMs: 6001 }))).toBe(false);
  // The file was last written at 6000.
  const proc = (name: string, startMs = 1000, listedAt = 9000) => deps({ procs: new Map([[7, { name, startMs, listedAt }]]) });
  expect(alive(proc('notepad.exe'))).toBe(false);
  for (const name of ['Claude.exe', 'node', '2.1.347']) expect(alive(proc(name))).toBe(true);
  expect(alive(proc('claude.exe', 60_000, 70_000))).toBe(false); // another Claude, started after the file was written
  expect(alive(proc('notepad.exe', 1000, 5000))).toBe(true); // listed before the file was written: out of date
});
it('gives nothing without a sessions folder', () => {
  expect(readRegistry(path.join(home, 'nope'), deps())).toEqual([]);
});
it('reports a changed file, also when the folder appears later', async () => {
  fs.rmdirSync(path.join(home, 'sessions'));
  let n = 0;
  const stop = watchRegistry(home, () => n++, 50);
  try {
    fs.mkdirSync(path.join(home, 'sessions'));
    put(1, entry(1));
    await vi.waitFor(() => expect(n).toBeGreaterThan(0), { timeout: 3000 });
    await new Promise((r) => setTimeout(r, 200));
    const before = n;
    await new Promise((r) => setTimeout(r, 200));
    expect(n).toBe(before);
    put(1, entry(1, { status: 'idle', statusUpdatedAt: 7000 }));
    await vi.waitFor(() => expect(n).toBeGreaterThan(before), { timeout: 3000 });
  } finally { stop(); }
});
it('sees real processes', async () => {
  expect(isAlive(process.pid)).toBe(true);
  expect(isAlive(0)).toBe(false);
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'ad-marker'], { stdio: 'ignore' });
  try {
    const at = Date.now();
    const mine = (await listProcesses()).find((p) => p.pid === child.pid)!;
    expect(mine).toMatchObject({ ppid: process.pid });
    expect(mine.name.toLowerCase()).toContain('node');
    expect(mine.cmd).toContain('ad-marker');
    expect(Math.abs(mine.startMs - at)).toBeLessThan(15_000);
  } finally {
    child.kill();
    await new Promise((r) => child.once('exit', r));
  }
  expect(isAlive(child.pid!)).toBe(false);
}, 20_000);
