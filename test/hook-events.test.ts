import { it, expect, beforeEach } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { openDb, type Db } from '../src/db/db.js';
import { applyHook, parseHookEvent, type HookEvent } from '../src/live/hook-events.js';
import { getSignal } from '../src/live/signals.js';
import { drainSpool } from '../src/live/spool.js';

let db: Db;
const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;
const ev = (event: string, extra: Partial<HookEvent> = {}): HookEvent => ({ v: 1, harness: 'codex', at: NOW, event, sessionId: 's1', ...extra });
beforeEach(() => { db = openDb(':memory:'); });

it.each([
  ['SessionStart', 'idle'], ['UserPromptSubmit', 'busy'], ['PermissionRequest', 'permission'], ['PostToolUse', 'busy'],
  ['Stop', 'idle'], ['Interrupt', 'idle'], ['SessionEnd', 'ended'],
])('%s means %s', (event, state) => {
  expect(applyHook(db, ev(event))).toBe('codex:s1');
  expect(getSignal(db, 'codex:s1')).toMatchObject({ state, sinceMs: NOW, source: 'hook' });
});
it('ignores events it does not know', () => {
  expect(applyHook(db, ev('PreToolUse'))).toBeNull();
  expect(getSignal(db, 'codex:s1')).toBeNull();
});
it('shows the command that waits, else the tool', () => {
  applyHook(db, ev('PermissionRequest', { command: 'npm i', tool: 'shell' }));
  expect(getSignal(db, 'codex:s1')!.detail).toBe('npm i');
  applyHook(db, ev('PermissionRequest', { at: NOW + 1, tool: 'apply_patch' }));
  expect(getSignal(db, 'codex:s1')!.detail).toBe('apply_patch');
});
it('learns the pid from a second copy of the event, even after a newer one', () => {
  applyHook(db, ev('UserPromptSubmit'));
  applyHook(db, ev('PermissionRequest', { at: NOW + 500, command: 'x' }));
  expect(applyHook(db, ev('UserPromptSubmit', { pid: 77 }))).toBeNull();
  expect(getSignal(db, 'codex:s1')).toMatchObject({ state: 'permission', pid: 77 });
});
it('forgets the old pid when a session starts again', () => {
  applyHook(db, ev('UserPromptSubmit', { pid: 77 }));
  applyHook(db, ev('SessionStart', { at: NOW + 10 }));
  expect(getSignal(db, 'codex:s1')!.pid).toBeNull();
});
it('accepts only well-formed events', () => {
  expect(parseHookEvent(ev('Stop'), NOW)).toEqual(ev('Stop'));
  expect(parseHookEvent({ ...ev('Stop'), prompt: 'text' }, NOW)).toEqual(ev('Stop'));
  expect(parseHookEvent(ev('Stop', { at: NOW + HOUR }), NOW)!.at).toBe(NOW);
  for (const bad of [null, 5, {}, { ...ev('Stop'), v: 2 }, { ...ev('Stop'), harness: 'x' }, { ...ev('Stop'), sessionId: '' }, { ...ev('Stop'), at: 'now' }]) {
    expect(parseHookEvent(bad, NOW)).toBeNull();
  }
});

const spoolWith = (files: Record<string, unknown>) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ad-spool-'));
  for (const [n, v] of Object.entries(files)) writeFileSync(path.join(dir, n), typeof v === 'string' ? v : JSON.stringify(v));
  return dir;
};
it('drains the spool in time order and empties it', () => {
  const dir = spoolWith({
    'a.json': ev('Stop', { at: NOW - 1000 }), 'b.json': ev('UserPromptSubmit', { at: NOW - 5000 }),
    'c.json': 'broken', 'd.json': ev('Stop', { at: NOW - 900, sessionId: 's2' }), 'e.tmp': 'being written',
  });
  expect(drainSpool(db, dir, NOW).sort()).toEqual(['codex:s1', 'codex:s2']);
  expect(getSignal(db, 'codex:s1')!.state).toBe('idle');
  expect(readdirSync(dir)).toEqual(['e.tmp']);
  expect(drainSpool(db, dir, NOW)).toEqual([]);
  expect(drainSpool(db, path.join(dir, 'missing'), NOW)).toEqual([]);
});
it('never shows a day-old event as current', () => {
  const dir = spoolWith({ 'a.json': ev('PermissionRequest', { at: NOW - 25 * HOUR, command: 'npm i' }) });
  expect(drainSpool(db, dir, NOW)).toEqual([]);
  expect(getSignal(db, 'codex:s1')).toBeNull();
  expect(db.prepare('SELECT state FROM status_event').all()).toHaveLength(1);
  expect(readdirSync(dir)).toEqual([]);
});
