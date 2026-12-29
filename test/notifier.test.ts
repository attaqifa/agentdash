import { it, expect } from 'vitest';
import { Notifier, type Notice } from '../src/notify/notifier.js';
import type { SessionStatus, StatusKind } from '../src/live/types.js';

const T0 = 1_000_000;

function setup(o: { enabled?: boolean; fail?: boolean } = {}) {
  let now = T0;
  let enabled = o.enabled ?? true;
  const statuses = new Map<string, SessionStatus>();
  const sent: Notice[] = [];
  const n = new Notifier({
    statusOf: (id) => statuses.get(id) ?? null,
    send: async (x) => { if (o.fail) throw new Error('no toast'); sent.push(x); },
    isEnabled: () => enabled, saveEnabled: (on) => { enabled = on; }, supported: true, now: () => now,
  });
  return {
    n, sent,
    set(kind: StatusKind, sinceMs = now, id = 'claude:a') {
      statuses.set(id, { kind, sinceMs, detail: null, basis: 'registry' });
      n.changed([id]);
    },
    async pass(ms: number) { now += ms; await n.tick(); },
  };
}

it('tells about a permission wait only after it has lasted 10 seconds, and only once', async () => {
  const s = setup();
  s.set('permission');
  await s.pass(9000);
  expect(s.sent).toEqual([]);
  await s.pass(1000);
  s.n.changed(['claude:a']);
  await s.pass(60_000);
  expect(s.sent).toEqual([{ sessionId: 'claude:a', kind: 'permission' }]);
});

it('stays quiet when the wait is answered in time', async () => {
  const s = setup();
  s.set('input');
  await s.pass(3000);
  s.set('running');
  await s.pass(20_000);
  expect(s.sent).toEqual([]);
});

it('tells about a finished turn only when the turn was long', async () => {
  const s = setup();
  s.set('running');
  await s.pass(30_000);
  s.set('your_turn');
  await s.pass(10_000);
  expect(s.sent).toEqual([]);
  s.set('running');
  await s.pass(30_000);
  s.set('permission');
  await s.pass(2000);
  s.set('running');
  await s.pass(40_000);
  s.set('your_turn');
  await s.pass(5000);
  expect(s.sent).toEqual([{ sessionId: 'claude:a', kind: 'your_turn' }]);
});

it('ignores what was already so at start', async () => {
  const s = setup();
  s.set('permission', T0 - 1);
  await s.pass(60_000);
  expect(s.sent).toEqual([]);
});

it('holds a wait while the dashboard is in front, and drops a finished turn seen there', async () => {
  const s = setup();
  s.set('running');
  s.set('running', T0, 'claude:b');
  await s.pass(70_000);
  s.set('your_turn');
  s.set('permission', undefined, 'claude:b');
  s.n.focus();
  await s.pass(12_000);
  expect(s.sent).toEqual([]);
  await s.pass(5000);
  expect(s.sent).toEqual([{ sessionId: 'claude:b', kind: 'permission' }]);
});

it('sends nothing when off, and keeps the reason when sending fails', async () => {
  const off = setup({ enabled: false });
  off.set('permission');
  await off.pass(20_000);
  expect(off.sent).toEqual([]);
  const bad = setup({ fail: true });
  expect((await bad.n.test()).problem).toBe('no toast');
});

const stuck = { kind: 'stuck' as const, sessionId: 'claude:a', harness: 'claude' as const, sinceMs: T0, detail: null };
const quota = { kind: 'quota_high' as const, harness: 'codex' as const, sinceMs: T0, detail: 'five_hour', usedPct: 91 };

it('sends an alert once, and not for what was already so at the first look', async () => {
  const s = setup();
  await s.n.needs([stuck]);
  await s.n.needs([stuck, quota]);
  // The same window, now with a forecast, is the same news.
  await s.n.needs([stuck, { ...quota, kind: 'quota_projected' }]);
  expect(s.sent).toEqual([{ sessionId: '', kind: 'quota', harness: 'codex' }]);
  await s.n.needs([{ ...stuck, sinceMs: T0 + 5 }]);
  expect(s.sent.slice(1)).toEqual([{ sessionId: 'claude:a', kind: 'stuck' }]);
});
it('repeats an alert only after it was gone for half an hour', async () => {
  const s = setup();
  await s.n.needs([]);
  await s.n.needs([quota]);
  await s.pass(10 * 60_000);
  await s.n.needs([]);
  await s.n.needs([quota]);
  expect(s.sent).toHaveLength(1);
  await s.pass(31 * 60_000);
  await s.n.needs([]);
  await s.n.needs([quota]);
  expect(s.sent).toHaveLength(2);
});
it('keeps alerts to itself while the dashboard is in front, or while notifications are off', async () => {
  const s = setup();
  await s.n.needs([]);
  s.n.focus();
  await s.n.needs([quota]);
  await s.pass(20_000);
  await s.n.needs([quota]);
  s.n.setEnabled(false);
  await s.n.needs([quota, stuck]);
  s.n.setEnabled(true);
  await s.n.needs([quota, stuck]);
  expect(s.sent).toEqual([]);
});
