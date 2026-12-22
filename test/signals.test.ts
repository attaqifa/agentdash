import { it, expect, beforeEach } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { openDb, type Db } from '../src/db/db.js';
import { MIGRATIONS } from '../src/db/schema.js';
import { getSignal, permissionWaitMs, putSignal, recordEvent } from '../src/live/signals.js';
import type { LiveSignal, SignalState } from '../src/live/types.js';

let db: Db;
const S = 'codex:s1';
const sig = (state: SignalState, sinceMs: number, extra: Partial<LiveSignal> = {}): LiveSignal =>
  ({ state, sinceMs, detail: null, pid: null, source: 'hook', ...extra });
const events = () => db.prepare('SELECT at_ms, state FROM status_event ORDER BY at_ms, id').all().map((r) => ({ ...r }));
beforeEach(() => { db = openDb(':memory:'); });

it('stores and reads back a signal', () => {
  expect(getSignal(db, S)).toBeNull();
  expect(putSignal(db, S, sig('busy', 1000, { pid: 42 }))).toBe(true);
  expect(getSignal(db, S)).toEqual({ state: 'busy', sinceMs: 1000, detail: null, pid: 42, source: 'hook' });
});
it('keeps a late, older signal only as history', () => {
  putSignal(db, S, sig('busy', 5000));
  expect(putSignal(db, S, sig('permission', 3000))).toBe(false);
  expect(getSignal(db, S)!.state).toBe('busy');
  expect(events()).toEqual([{ at_ms: 3000, state: 'permission' }, { at_ms: 5000, state: 'busy' }]);
});
it('ignores an exact repeat', () => {
  expect(putSignal(db, S, sig('busy', 1000))).toBe(true);
  expect(putSignal(db, S, sig('busy', 1000))).toBe(false);
  expect(events()).toHaveLength(1);
});
it('moves the time of a repeated state forward, so an older signal cannot win later', () => {
  putSignal(db, S, sig('busy', 1000));
  expect(putSignal(db, S, sig('busy', 5000))).toBe(false);
  expect(putSignal(db, S, sig('permission', 3000))).toBe(false);
  expect(getSignal(db, S)).toMatchObject({ state: 'busy', sinceMs: 5000 });
});
it('keeps the known pid when a signal has none, and replaces it when it has one', () => {
  putSignal(db, S, sig('busy', 1000, { pid: 42 }));
  putSignal(db, S, sig('idle', 2000));
  expect(getSignal(db, S)!.pid).toBe(42);
  putSignal(db, S, sig('busy', 3000, { pid: 43 }));
  expect(getSignal(db, S)!.pid).toBe(43);
});
it('masks secrets in the detail', () => {
  putSignal(db, S, sig('permission', 1000, { detail: 'deploy --token abc123secretvalue' }));
  expect(getSignal(db, S)!.detail).toContain('deploy');
  expect(JSON.stringify([db.prepare('SELECT * FROM live_signal').all(), db.prepare('SELECT * FROM status_event').all()])).not.toContain('abc123secretvalue');
});
it('adds up the time spent waiting for permission', () => {
  expect(permissionWaitMs(db, S, 10_000)).toBeNull();
  putSignal(db, S, sig('permission', 1000));
  putSignal(db, S, sig('busy', 4000));
  expect(permissionWaitMs(db, S, 10_000)).toBe(3000);
  putSignal(db, S, sig('permission', 9000));
  expect(permissionWaitMs(db, S, 10_000)).toBe(4000);
  recordEvent(db, S, 'ended', 9500, 'hook');
  expect(permissionWaitMs(db, S, 99_000)).toBe(3500);
  expect(getSignal(db, S)!.state).toBe('permission');
});
it('upgrades a version 2 database without losing rows', () => {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'ad-')), 'index.db');
  const old = openDb(file, MIGRATIONS.slice(0, 2));
  old.prepare("INSERT INTO session (id, harness, key) VALUES ('claude:a', 'claude', 'a')").run();
  old.close();
  const now = openDb(file);
  expect(now.prepare('SELECT id FROM session').get()).toEqual({ id: 'claude:a' });
  expect(putSignal(now, 'claude:a', sig('busy', 1))).toBe(true);
  now.close();
});
