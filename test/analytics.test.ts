import { it, expect, beforeEach } from 'vitest';
import { openDb, type Db } from '../src/db/db.js';
import { analytics, yearView } from '../src/queries/analytics.js';
import { csv, daysCsv, sessionsCsv } from '../src/queries/export.js';
import { ingestFixtures, testTables } from './helpers.js';

const NOW = new Date(2026, 11, 10, 12).getTime();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
let db: Db; let n: number;
const session = (key: string, start: number, title: string | null = null) =>
  db.prepare("INSERT INTO session (id, harness, key, start_ms, last_event_ms, prompts, title) VALUES (?, 'claude', ?, ?, ?, 1, ?)").run(`claude:${key}`, key, start, start, title);
const step = (key: string, at: number, ms: number, o: { tool?: string; server?: string; result?: string } = {}) =>
  db.prepare("INSERT INTO step (session_id, key, type, tool, mcp_server, start_ms, end_ms, result) VALUES (?, ?, 'tool', ?, ?, ?, ?, ?)")
    .run(`claude:${key}`, `s${++n}`, o.tool ?? 'Bash', o.server ?? null, at, at + ms, o.result ?? 'ok');
beforeEach(() => { db = openDb(':memory:'); n = 0; });

it('counts tools and MCP servers apart, with failures and the usual time', () => {
  session('a', NOW - DAY);
  for (const [i, ms] of [100, 200, 9000].entries()) step('a', NOW - DAY + i * MIN, ms, { result: i === 2 ? 'failed' : 'ok' });
  step('a', NOW - DAY + 5 * MIN, 50, { tool: 'mcp__docs__find', server: 'docs' });
  step('a', NOW - DAY + 6 * MIN, 70, { tool: 'mcp__docs__read', server: 'docs' });
  step('a', NOW - 9 * DAY, 10);
  const a = analytics(db, NOW, 7, testTables);
  expect(a.tools).toEqual([{ harness: 'claude', name: 'Bash', calls: 3, failed: 1, medianMs: 200 }]);
  expect(a.servers).toEqual([{ harness: 'claude', name: 'docs', calls: 2, failed: 0, medianMs: 50 }]);
  expect(a.cached).toBeNull();
});
it('compares with the time before only when the logs go back that far', () => {
  session('new', NOW - 3 * DAY);
  step('new', NOW - 3 * DAY, 10);
  expect(analytics(db, NOW, 7, testTables).before).toBeNull();
  session('old', NOW - 20 * DAY);
  step('old', NOW - 8 * DAY, 10);
  // Later than now on the last day before: that day is only compared up to the same hour.
  session('late', NOW - 7 * DAY + MIN);
  step('late', NOW - 7 * DAY + MIN, 10);
  const a = analytics(db, NOW, 7, testTables);
  expect(a.total.sessions).toBe(1);
  expect(a.before!.sessions).toBe(1);
});
it('has a square for every day of 53 weeks, from a Monday to today', () => {
  session('a', NOW - 2 * DAY);
  for (const back of [6, 5, 4, 2, 1]) { step('a', NOW - back * DAY, 10); step('a', NOW - back * DAY + 2 * MIN, 0); }
  const y = yearView(db, NOW);
  expect(new Date(`${y.days[0]!.day}T12:00`).getDay()).toBe(1);
  expect(y.days.at(-1)!.day).toBe('2026-12-10');
  expect(Math.ceil(y.days.length / 7)).toBe(53);
  expect(new Set(y.days.map((d) => d.day)).size).toBe(y.days.length);
  expect(y.days.at(-2)!.activeMs).toBeGreaterThanOrEqual(2 * MIN - 10);
  // Today is still empty, which does not end the current run.
  expect(y).toMatchObject({ since: '2026-12-08', worked: 5, best: 3, streak: 2 });
});
it('says nothing about an empty index', () => {
  expect(yearView(db, NOW)).toMatchObject({ since: null, worked: 0, best: 0, streak: 0 });
  expect(analytics(db, NOW, 7, testTables)).toMatchObject({ before: null, cached: null, tools: [], servers: [] });
});
it('writes cells that a spreadsheet reads back and never runs', () => {
  expect(csv([['a', 1.5, null], ['say "hi", you', -2, '=cmd()'], ['two\nlines', 0, '@x']]).toString())
    .toBe('\uFEFFa,1.5,\r\n"say ""hi"", you",-2,\'=cmd()\r\n"two\nlines",0,\'@x\r\n');
  expect(csv([['a;b', 'c,d', 1.5]], { separator: ';', decimal: ',' }).toString()).toBe('\uFEFF"a;b";c,d;1,5\r\n');
});
it('exports every session that matches, not only the first page', () => {
  for (let i = 0; i < 60; i++) session(`k${i}`, NOW - i * MIN, `Title ${i}`);
  const lines = (f: object) => sessionsCsv(db, f, testTables).toString().trimEnd().split('\r\n');
  expect(lines({})).toHaveLength(61);
  expect(lines({ limit: 2 })).toHaveLength(61);
  expect(lines({ harness: 'codex' })).toHaveLength(1);
});
it('exports one line per day', async () => {
  await ingestFixtures(db);
  const lines = daysCsv(db, NOW, 14, testTables).toString().trimEnd().split('\r\n');
  expect(lines).toHaveLength(15);
  for (const l of lines) expect(l.split(',')).toHaveLength(10);
});
