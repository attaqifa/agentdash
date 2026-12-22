import { it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, type Db } from '../src/db/db.js';
import { LiveMonitor } from '../src/live/monitor.js';
import { applyHook, type HookEvent } from '../src/live/hook-events.js';
import { permissionWaitMs } from '../src/live/signals.js';
import { listSessions } from '../src/queries/session.js';
import type { Proc } from '../src/live/process.js';
import { testTables } from './helpers.js';

const T0 = Date.now();
let dir: string; let db: Db; let now: number; let dead: Set<number>; let procs: Proc[]; let mon: LiveMonitor; let seen: string[][];
const make = () => new LiveMonitor({
  db, claudeHome: dir, spoolDir: path.join(dir, 'spool'), now: () => now, isAlive: (p) => !dead.has(p), listProcesses: async () => procs,
});
const reg = (pid: number, sessionId: string, status: string, extra: Record<string, unknown> = {}) =>
  fs.writeFileSync(path.join(dir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId, status, statusUpdatedAt: now, updatedAt: now, ...extra }));
const hook = (event: string, extra: Partial<HookEvent> = {}) => applyHook(db, { v: 1, harness: 'codex', at: now, event, sessionId: 'x', ...extra });
const session = (id: string, lastTurn: string | null, lastEventMs: number) =>
  db.prepare('INSERT OR REPLACE INTO session (id, harness, key, last_turn, start_ms, last_event_ms) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, id.split(':')[0]!, id.split(':')[1]!, lastTurn, lastEventMs - 1000, lastEventMs);
const proc = (o: Partial<Proc>): Proc => ({ pid: 500, ppid: 50, name: 'powershell.exe', startMs: now, cmd: 'powershell -c npm i', ...o });
const kind = (id: string) => mon.statusOf(id)?.kind;
const later = async (ms: number) => { now += ms; await mon.tick(); };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-mon-'));
  fs.mkdirSync(path.join(dir, 'sessions'));
  db = openDb(':memory:'); now = T0; dead = new Set(); procs = []; seen = [];
  mon = make();
  mon.onChange((ids) => seen.push(ids));
});
afterEach(() => { mon.stop(); db.close(); });

it('follows a Claude session file from start to clean exit', async () => {
  reg(10, 'a', 'busy'); await later(0);
  expect(kind('claude:a')).toBe('running');
  now += 1000; reg(10, 'a', 'waiting', { waitingFor: 'permission prompt' }); await mon.tick();
  expect(kind('claude:a')).toBe('permission');
  await later(3000);
  fs.rmSync(path.join(dir, 'sessions', '10.json')); dead.add(10); await mon.tick();
  expect(kind('claude:a')).toBe('ended');
  expect(seen).toEqual([['claude:a'], ['claude:a'], ['claude:a']]);
  expect(permissionWaitMs(db, 'claude:a', now + 99_999)).toBe(3000);
});
it('calls a killed Claude session crashed, also after its file is cleaned up', async () => {
  reg(10, 'a', 'busy'); dead.add(10); await later(0);
  expect(kind('claude:a')).toBe('crashed');
  fs.rmSync(path.join(dir, 'sessions', '10.json')); await later(1000);
  expect(kind('claude:a')).toBe('crashed');
});
it('stops counting a permission wait when the session crashes', async () => {
  reg(10, 'a', 'waiting', { waitingFor: 'permission prompt' }); await later(0);
  dead.add(10); await later(2000);
  expect(kind('claude:a')).toBe('crashed');
  expect(permissionWaitMs(db, 'claude:a', now + 99_999)).toBe(2000);
});
it('does not end a session because its file was half-written for a moment', async () => {
  reg(10, 'a', 'busy'); await later(0);
  fs.writeFileSync(path.join(dir, 'sessions', '10.json'), '{"pid":'); await later(100);
  expect(kind('claude:a')).toBe('running');
});
it('ends the old session when its process moves on to another', async () => {
  reg(10, 'a', 'idle'); await later(0);
  now += 1000; reg(10, 'b', 'busy'); await mon.tick();
  expect([kind('claude:a'), kind('claude:b')]).toEqual(['ended', 'running']);
});
it('does not believe a pid that now belongs to another program', async () => {
  procs = [proc({ pid: 10, ppid: 1, name: 'notepad.exe' })];
  reg(10, 'a', 'busy'); await later(0); await later(0);
  expect(kind('claude:a')).toBe('crashed');
});
it('names the command a Claude permission waits for', async () => {
  session('claude:a', 'open', now);
  db.prepare("INSERT INTO step (session_id, key, type, command, start_ms) VALUES ('claude:a', 'k', 'command', 'npm i', ?)").run(now);
  reg(10, 'a', 'waiting', { waitingFor: 'permission prompt' }); await later(0);
  expect(mon.statusOf('claude:a')).toMatchObject({ kind: 'permission', detail: 'npm i' });
});

const waiting = async () => {
  hook('UserPromptSubmit', { pid: 50 }); now += 1000;
  hook('PermissionRequest', { command: 'npm i' }); await mon.tick();
  expect(mon.statusOf('codex:x')).toMatchObject({ kind: 'permission', detail: 'npm i' });
};
it('sees a Codex approval as a new child process, for as long as it runs', async () => {
  await waiting();
  now += 5000; procs = [proc({ startMs: now })]; await mon.tick();
  expect(mon.statusOf('codex:x')).toMatchObject({ kind: 'running', detail: 'npm i' });
  await later(20 * 60_000);
  expect(kind('codex:x')).toBe('running');
  hook('PostToolUse'); await later(10 * 60_000 + 1);
  expect(kind('codex:x')).toBe('idle');
});
it('is not fooled by hooks, git, conhost, older or foreign children', async () => {
  await waiting();
  const at = now + 5000;
  procs = [
    proc({ startMs: at, cmd: 'powershell -c & "node" "C:/x/bin/hook.mjs" codex' }), proc({ startMs: at, name: 'git.exe', cmd: 'git status' }),
    proc({ startMs: at, name: 'conhost.exe', cmd: 'conhost' }), proc({ startMs: now - 500 }), proc({ startMs: now + 400 }), proc({ startMs: at, ppid: 51 }),
  ];
  await later(6000);
  expect(kind('codex:x')).toBe('permission');
});
it('does not guess when two Codex sessions share a process', async () => {
  hook('UserPromptSubmit', { pid: 50, sessionId: 'y' });
  await waiting();
  now += 5000; procs = [proc({ startMs: now })]; await mon.tick();
  expect(kind('codex:x')).toBe('permission');
  hook('PostToolUse'); await mon.tick();
  expect(kind('codex:x')).toBe('running');
});
it('ends a Codex wait when the log moves past it', async () => {
  await waiting();
  session('codex:x', 'open', now + 4000);
  db.prepare("INSERT INTO step (session_id, key, type, command, start_ms, end_ms) VALUES ('codex:x', 'k', 'command', 'npm i', ?, ?)").run(now - 100, now + 4000);
  await later(5000);
  expect(kind('codex:x')).toBe('running');
  session('codex:x', 'interrupted', now); await later(10);
  expect(kind('codex:x')).toBe('your_turn');
});
it('without hooks, an open Codex turn runs and is never a permission wait', async () => {
  session('codex:z', 'open', now); await later(60_000);
  expect(mon.statusOf('codex:z')).toMatchObject({ kind: 'running', basis: 'log' });
});
it('works when the process list is empty', async () => {
  await waiting(); await later(5000);
  expect(kind('codex:x')).toBe('permission');
  dead.add(50); await later(10);
  expect(kind('codex:x')).toBe('crashed');
  dead.clear(); await later(10); // the pid was given to another program
  expect(kind('codex:x')).toBe('crashed');
});
it('drains the spool, and notices a session that comes back after ending', async () => {
  fs.mkdirSync(path.join(dir, 'spool'));
  fs.writeFileSync(path.join(dir, 'spool', 'a.json'), JSON.stringify({ v: 1, harness: 'codex', at: now, event: 'SessionEnd', sessionId: 'x' }));
  await later(0);
  expect(kind('codex:x')).toBe('ended');
  session('codex:x', 'open', now + 60_000); await later(60_000);
  expect(kind('codex:x')).toBe('running');
});
it('gives each session row its status, and null for what it cannot know', async () => {
  session('codex:z', 'ended', now); await later(0);
  expect(listSessions(db, {}, testTables, (id) => mon.statusOf(id)).sessions[0]!.status).toMatchObject({ kind: 'your_turn' });
  expect(listSessions(db, {}, testTables).sessions[0]!.status).toBeNull();
  expect(mon.statusOf('codex:nope')).toBeNull();
});
it('reacts to a file change by itself after start', async () => {
  now = Date.now();
  mon.start();
  reg(10, 'a', 'busy');
  const end = Date.now() + 2000;
  while (kind('claude:a') !== 'running' && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  expect(seen).toContainEqual(['claude:a']);
});
it('tells about changes while the slow process list is still loading', async () => {
  let release = (_: Proc[]) => {};
  const slow = new LiveMonitor({ db, claudeHome: dir, spoolDir: path.join(dir, 'spool'), now: () => now, isAlive: () => true,
    listProcesses: () => new Promise((ok) => { release = ok; }) });
  const told: string[][] = [];
  slow.onChange((ids) => told.push(ids));
  reg(10, 'a', 'busy');
  const pass = slow.tick();
  expect(told).toEqual([['claude:a']]);
  now += 1000; reg(10, 'a', 'idle');
  void slow.tick();
  expect(told).toEqual([['claude:a'], ['claude:a']]);
  expect(slow.statusOf('claude:a')!.kind).toBe('your_turn');
  release([]);
  await pass;
  slow.stop();
});
it('does not trust an old name for a pid that a new session got', async () => {
  procs = [proc({ pid: 10, name: 'claude.exe', startMs: now - 5000 }), proc({ pid: 20, name: 'notepad.exe', startMs: now - 5000 })];
  reg(10, 'a', 'busy'); await later(0);
  now += 60_000; procs[1] = proc({ pid: 20, name: 'claude.exe', startMs: now - 500 });
  reg(20, 'b', 'busy'); await mon.tick();
  expect(kind('claude:b')).toBe('running');
  // The same file name, first left behind by a session whose pid went to another program, then written by a new one.
  procs.push(proc({ pid: 30, name: 'notepad.exe', startMs: now })); reg(30, 'c', 'busy'); await later(3000);
  expect(kind('claude:c')).toBe('crashed');
  now += 60_000; procs[2] = proc({ pid: 30, name: 'claude.exe', startMs: now - 500 }); reg(30, 'd', 'busy');
  await mon.tick(); await later(3000);
  expect(kind('claude:d')).toBe('running');
});
it('does not take a later process of the same program for the old session', async () => {
  const day = 20 * 3_600_000;
  now -= day;
  reg(10, 'a', 'waiting', { waitingFor: 'permission prompt' });
  hook('PermissionRequest', { pid: 50, command: 'npm i' });
  now += day;
  procs = [proc({ pid: 10, name: 'claude.exe', startMs: now - 1000 }), proc({ pid: 50, ppid: 1, name: 'node.exe', startMs: now - 1000 })];
  await later(0); await later(3000);
  expect([kind('claude:a'), kind('codex:x')]).toEqual(['crashed', 'crashed']);
});
it('sees an approval although another session of the process lost its Stop hook', async () => {
  hook('UserPromptSubmit', { pid: 50, sessionId: 'y' });
  session('codex:y', 'ended', now + 500); now += 600;
  await waiting();
  now += 5000; procs = [proc({ pid: 50, ppid: 1, name: 'codex.exe', startMs: now - 60_000 }), proc({ startMs: now })]; await mon.tick();
  expect([kind('codex:y'), kind('codex:x')]).toEqual(['your_turn', 'running']);
});
it('closes the wait of a session that crashed long before agentdash looked', async () => {
  reg(10, 'a', 'waiting', { waitingFor: 'permission prompt' }); await later(2000);
  mon.stop(); mon = make(); dead.add(10);
  await later(10 * 3_600_000); await later(5 * 3_600_000);
  expect(kind('claude:a')).toBe('crashed');
  expect(permissionWaitMs(db, 'claude:a', now)).toBe(0);
});
it('keeps the measured wait of a crash after a restart', async () => {
  reg(10, 'a', 'waiting', { waitingFor: 'permission prompt' }); await later(0);
  dead.add(10); await later(2000);
  mon.stop(); mon = make(); await later(1000);
  expect(permissionWaitMs(db, 'claude:a', now)).toBe(2000);
});
it('knows a Claude session without a session file is closed, also when it closed before agentdash started', async () => {
  session('claude:a', 'ended', now - 60_000); await later(0);
  expect(mon.statusOf('claude:a')).toMatchObject({ kind: 'ended', endedAs: 'finished', sinceMs: now - 60_000 });
  // An open turn without a file may be a kind of run that writes none: the log decides.
  session('claude:b', 'open', now - 1000); await later(0);
  expect(kind('claude:b')).toBe('running');
  // An older Claude Code keeps no session files at all.
  fs.rmSync(path.join(dir, 'sessions'), { recursive: true }); await later(0);
  expect(kind('claude:a')).toBe('your_turn');
});
