import { it, expect, beforeEach } from 'vitest';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { openDb, type Db } from '../src/db/db.js';
import { overview, parseStatus, repoStates } from '../src/queries/overview.js';
import type { SessionStatus } from '../src/live/types.js';
import { ingestFixtures, testTables, B, CODEX_SID } from './helpers.js';

const NOW = new Date(2026, 11, 10, 12).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let db: Db; let status: Map<string, SessionStatus>;
const view = (now = NOW) => overview(db, now, testTables, (id) => status.get(id) ?? null);
const add = (key: string, last: number, o: { project?: string; turn?: string; repo?: string } = {}) => {
  db.prepare(`INSERT INTO session (id, harness, key, start_ms, last_event_ms, prompts, project, cwd, repo_root, last_turn) VALUES (?, 'codex', ?, ?, ?, 1, ?, 'C:\\work', ?, ?)`)
    .run(`codex:${key}`, key, last - HOUR, last, o.project ?? 'C:\\work', o.repo ?? null, o.turn ?? 'ended');
};
let n = 0;
const step = (key: string, at: number, o: { test?: boolean; commit?: boolean; result?: string; added?: number }) =>
  db.prepare(`INSERT INTO step (session_id, key, type, start_ms, is_test, is_commit, result, lines_added, lines_removed) VALUES (?, ?, 'command', ?, ?, ?, ?, ?, 0)`)
    .run(`codex:${key}`, `s${++n}`, at, o.test ? 1 : 0, o.commit ? 1 : 0, o.result ?? 'ok', o.added ?? 0);
beforeEach(() => { db = openDb(':memory:'); status = new Map(); });

it('sums up every project, the latest first', () => {
  add('a', NOW - DAY, { project: 'C:\\one' });
  add('b', NOW - HOUR, { project: 'C:\\two' });
  add('c', NOW - 2 * DAY, { project: 'C:\\one' });
  add('old', NOW - 40 * DAY, { project: 'C:\\gone' });
  step('c', NOW - 2 * DAY, { test: true, result: 'failed' });
  step('a', NOW - DAY, { test: true });
  step('a', NOW - DAY + 1, { commit: true, added: 5 });
  step('a', NOW - DAY + 2, { commit: true, result: 'failed' });
  const v = view();
  expect(v.projects.map((p) => p.project)).toEqual(['C:\\two', 'C:\\one']);
  expect(v.projects[1]).toMatchObject({ sessions: 2, lastSession: { id: 'codex:a' }, commits: 1, testsRun: 2, testsFailed: 1, lastTest: 'ok', linesAdded: 5 });
  expect(v.projects[0]).toMatchObject({ commits: 0, testsRun: 0, lastTest: null });
});
it('lists closed sessions that stopped before they were done', () => {
  add('fine', NOW - HOUR);
  add('stopped', NOW - 2 * HOUR, { turn: 'interrupted' });
  add('cut', NOW - 3 * HOUR, { turn: 'open' });
  add('red', NOW - 4 * HOUR);
  step('red', NOW - 5 * HOUR, { test: true });
  step('red', NOW - 4 * HOUR, { test: true, result: 'failed' });
  add('fixed', NOW - 4 * HOUR);
  step('fixed', NOW - 5 * HOUR, { test: true, result: 'failed' });
  step('fixed', NOW - 4 * HOUR, { test: true });
  add('working', NOW, { turn: 'open' });
  status.set('codex:working', { kind: 'running', sinceMs: NOW, detail: null, basis: 'log' });
  add('old', NOW - 20 * DAY, { turn: 'open' });
  add('forked', NOW - 6 * HOUR, { turn: 'interrupted' });
  db.prepare("INSERT INTO session_fork (session_id, parent_id) VALUES ('codex:fine', 'codex:forked')").run();
  expect(view().unfinished.map((u) => [u.key, u.reasons])).toEqual([['stopped', ['interrupted']], ['cut', ['cut_off']], ['red', ['tests_failed']]]);
  expect(view().unfinished[0]).toMatchObject({ cwd: 'C:\\work', harness: 'codex' });
});
it('compares today with the days that had work', () => {
  ingestFixtures(db); // work on two days
  const v = view(B + DAY);
  expect(v.today).toMatchObject({ sessions: 0, tokens: 0 });
  expect(v.usual).toMatchObject({ days: 2, sessions: 1 });
  expect(v.usual!.tokens).toBeGreaterThan(0);
  expect(overview(openDb(':memory:'), NOW, testTables, () => null)).toMatchObject({ usual: null, projects: [], unfinished: [] });
  expect(db.prepare('SELECT count(*) AS n FROM session WHERE id = ?').get(CODEX_SID)).toEqual({ n: 1 });
});
it('reads what git says', () => {
  expect(parseStatus('p', ['# branch.oid abc', '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1', '1 .M N... 1 1 1 a a x.ts', '2 R. N... 1 1 1 a a R100 new.ts', '1 old.ts', '? extra', ''].join('\0')))
    .toEqual({ project: 'p', branch: 'main', changed: 3, ahead: 2 });
  expect(parseStatus('p', '# branch.head (detached)\0')).toEqual({ project: 'p', branch: null, changed: 0, ahead: null });
});
it('asks git about projects that are repositories, and skips the ones that are gone', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'ad-ov-'));
  execFileSync('git', ['init', '-q', '-b', 'trunk', root]);
  writeFileSync(path.join(root, 'a.txt'), 'a');
  add('a', NOW, { project: root, repo: root });
  add('b', NOW, { project: `${root}-gone`, repo: `${root}-gone` });
  expect(await repoStates(db, NOW)).toEqual([{ project: root, branch: 'trunk', changed: 1, ahead: null }]);
});
