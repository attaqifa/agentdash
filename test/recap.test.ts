import { it, expect, beforeEach } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { openDb, type Db } from '../src/db/db.js';
import { ALERT_DEFAULTS, parseLimits } from '../src/alerts.js';
import { readSettings, writeSettings } from '../src/settings.js';
import { commitSubjects } from '../src/queries/commit-message.js';
import { quotaUse } from '../src/queries/quota.js';
import { recap, type RecapRange } from '../src/queries/recap.js';
import { testTables } from './helpers.js';

const NOW = new Date(2026, 11, 10, 12).getTime(); // a Thursday
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
let db: Db;
let n = 0;
const view = (range: RecapRange = 'day', back = 0) => recap(db, NOW, range, back, testTables, () => null);
const add = (key: string, last: number, project: string | null = 'C:\\one', turn = 'ended') =>
  db.prepare("INSERT INTO session (id, harness, key, title, start_ms, last_event_ms, prompts, project, last_turn) VALUES (?, 'codex', ?, ?, ?, ?, 1, ?, ?)").run(`codex:${key}`, key, `Title ${key}`, last - HOUR, last, project, turn);
const prompt = (key: string, seq: number, start: number, end: number | null) =>
  db.prepare('INSERT INTO prompt (session_id, key, seq, start_ms, end_ms, turn_ended, first_line) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`codex:${key}`, `p${seq}`, seq, start, end, end === null ? 0 : 1, `Ask ${seq}`);
const step = (key: string, at: number, o: { commit?: string; test?: boolean; result?: string; added?: number }) =>
  db.prepare("INSERT INTO step (session_id, key, type, start_ms, command, is_test, is_commit, result, lines_added) VALUES (?, ?, 'command', ?, ?, ?, ?, ?, ?)")
    .run(`codex:${key}`, `s${++n}`, at, o.commit ?? 'x', o.test ? 1 : 0, o.commit ? 1 : 0, o.result ?? 'ok', o.added ?? 0);
const event = (key: string, at: number, state: string) => db.prepare("INSERT INTO status_event (session_id, at_ms, state, source) VALUES (?, ?, ?, 'hook')").run(`codex:${key}`, at, state);
beforeEach(() => { db = openDb(':memory:'); });

it('starts days at midnight and weeks on Monday', () => {
  expect(view()).toMatchObject({ from: new Date(2026, 11, 10).getTime(), to: new Date(2026, 11, 11).getTime(), running: true });
  expect(view('week')).toMatchObject({ from: new Date(2026, 11, 7).getTime(), to: new Date(2026, 11, 14).getTime(), running: true });
  expect(view('week', 1)).toMatchObject({ from: new Date(2026, 10, 30).getTime(), to: new Date(2026, 11, 7).getTime(), running: false });
  const sunday = recap(db, new Date(2026, 11, 13, 9).getTime(), 'week', 0, testTables, () => null);
  expect(sunday.from).toBe(new Date(2026, 11, 7).getTime());
});
it('compares a running day with the day before up to the same time', () => {
  add('a', NOW);
  prompt('a', 1, NOW - DAY - HOUR, null);
  prompt('a', 2, NOW - DAY + HOUR, null);
  prompt('a', 3, NOW - HOUR, null);
  expect(view().total.prompts).toBe(1);
  expect(view().before.prompts).toBe(1);
  expect(view('day', 1).total.prompts).toBe(2);
});
it('lists what each session of a project got done', () => {
  add('a', NOW - HOUR);
  add('b', NOW - HOUR, 'C:\\two');
  add('c', NOW - HOUR);
  prompt('c', 1, NOW - 2 * HOUR, null);
  step('a', NOW - 3 * HOUR, { commit: 'git commit -m "Add the recap"', added: 4 });
  step('a', NOW - 2 * HOUR, { commit: 'git commit -F message.txt' });
  step('a', NOW - 2 * HOUR, { commit: 'git commit -m "One" && git commit -m "Two"' });
  step('a', NOW - 2 * HOUR, { commit: 'git commit -m "Rejected"', result: 'failed' });
  step('a', NOW - HOUR, { test: true, result: 'failed' });
  step('b', NOW - HOUR, { added: 90 });
  step('b', NOW - 2 * DAY, { added: 900 });
  const v = view();
  expect(v.projects.map((p) => [p.project, p.sessions.map((s) => s.id)])).toEqual([['C:\\one', ['codex:a', 'codex:c']], ['C:\\two', ['codex:b']]]);
  expect(v.projects[0]!.sessions[0]).toMatchObject({ title: 'Title a', commits: ['Add the recap', 'One', 'Two'], commitCount: 4, testsRun: 1, testsFailed: 1, lastTest: 'failed', linesAdded: 4 });
  expect(v.projects[1]!.sessions[0]!.linesAdded).toBe(90);
  expect(v.total.commits).toBe(4); // the total and the list count the same way
});
it('lists what was left hanging in that period only', () => {
  add('today', NOW - HOUR, 'C:\\one', 'interrupted');
  add('earlier', NOW - DAY, 'C:\\one', 'open');
  expect(view().hanging.map((s) => s.key)).toEqual(['today']);
  expect(view('day', 1).hanging.map((s) => s.key)).toEqual(['earlier']);
});
it('measures how long agents waited', () => {
  add('a', NOW);
  expect(view().waits).toEqual({ blockedMs: null, answers: 0, answersMs: 0, medianMs: null });
  prompt('a', 1, NOW - 5 * HOUR, NOW - 4 * HOUR);
  prompt('a', 2, NOW - 4 * HOUR + 10 * MIN, NOW - 3 * HOUR);
  prompt('a', 3, NOW - 3 * HOUR + 2 * MIN, NOW - 3 * HOUR + 3 * MIN);
  prompt('a', 4, NOW, null); // almost three hours later: away, not waiting
  const midnight = new Date(2026, 11, 10).getTime();
  event('a', midnight - 5 * MIN, 'permission');
  event('a', midnight + 5 * MIN, 'busy');
  event('a', NOW - HOUR, 'input');
  event('a', NOW - HOUR + MIN, 'busy');
  event('a', NOW - MIN, 'permission'); // nothing says that it still waits
  expect(view().waits).toEqual({ blockedMs: 6 * MIN, answers: 2, answersMs: 12 * MIN, medianMs: 10 * MIN });
});
it('names conversations that filled up again and again', () => {
  add('a', NOW);
  add('b', NOW);
  for (let i = 0; i < 4; i++) db.prepare('INSERT INTO compaction (session_id, key, at_ms) VALUES (?, ?, ?)').run(i < 3 ? 'codex:a' : 'codex:b', `c${i}`, NOW - i * MIN);
  expect(view().tooLong).toEqual([{ id: 'codex:a', harness: 'codex', title: 'Title a', compactions: 3 }]);
});

it('finds commit messages however they are written', () => {
  const all: Array<[string, string[]]> = [
    ['git add . && git commit -qm "Fix \\"it\\"\n\nLonger text" && git push', ['Fix "it"']],
    ["git -C repo commit --amend -m 'One' ; git commit -a -m 'Two'", ['One', 'Two']],
    ["git commit -m \"$(cat <<'EOF'\nFrom a here-document\n\nBody\nEOF\n)\"", ['From a here-document']],
    ["git commit -q -F - <<'EOF'\nfeat: from stdin\nEOF", ['feat: from stdin']],
    ["git commit -m @'\r\nFrom PowerShell\r\n'@", ['From PowerShell']],
    ['git commit --message="Long option"', ['Long option']],
    ['git commit -F message.txt && echo "not this"', []],
    ['git commit --amend --no-edit', []],
  ];
  for (const [command, want] of all) expect(commitSubjects(command), command).toEqual(want);
});

it('splits a quota window over the sessions that used it', () => {
  const reset = NOW + HOUR;
  const start = reset - 5 * HOUR;
  const read = (at: number, pct: number, resets = reset) => db.prepare("INSERT INTO quota_snapshot (harness, window, used_pct, resets_at_ms, observed_ms, source) VALUES ('codex', 'five_hour', ?, ?, ?, 'token_count')").run(pct, resets, at);
  const use = (key: string, at: number, tokens: number) => db.prepare('INSERT INTO usage (session_id, key, at_ms, input) VALUES (?, ?, ?, ?)').run(`codex:${key}`, `u${++n}`, at, tokens);
  add('a', NOW); add('b', NOW);
  use('a', start - MIN, 5000); // the window before
  use('a', start + 10 * MIN, 300);
  use('b', start + 20 * MIN, 100);
  read(start - MIN, 80, start);
  read(start + 30 * MIN, 40);
  use('b', start + 40 * MIN, 50); // a rounded reading does not move, so this led to the next rise
  read(start + 50 * MIN, 40);
  read(start + 60 * MIN, 45);
  read(start + 90 * MIN, 52); // nobody here was at work
  const [u] = quotaUse(db, NOW);
  expect(u).toMatchObject({ harness: 'codex', window: 'five_hour', others: 0, elsewhere: 7 });
  expect(u!.top.map((s) => [s.id, s.title, s.pct])).toEqual([['codex:a', 'Title a', 30], ['codex:b', 'Title b', 15]]);
  expect(quotaUse(db, reset + 1)).toEqual([]);
});

it('keeps alert limits, and takes only numbers that make sense', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agentdash-alerts-'));
  expect(readSettings(dir).alerts).toEqual(ALERT_DEFAULTS);
  writeSettings(dir, { alerts: { ...ALERT_DEFAULTS, failures: 5, quotaPct: null } });
  expect(readSettings(dir).alerts).toEqual({ ...ALERT_DEFAULTS, failures: 5, quotaPct: null });
  writeFileSync(path.join(dir, 'settings.json'), '{"alerts":{"failures":"many","contextPct":500,"stuckMinutes":30}}');
  expect(readSettings(dir).alerts).toEqual({ ...ALERT_DEFAULTS, stuckMinutes: 30 });
  expect(parseLimits({ failures: 4, quotaPct: null })).toEqual({ failures: 4, quotaPct: null });
  for (const bad of [null, [], {}, { failures: 1 }, { failures: 2.5 }, { other: 3 }, { contextPct: '80' }]) expect(parseLimits(bad)).toBeNull();
});
