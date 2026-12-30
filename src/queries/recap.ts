import type { Db } from '../db/db.js';
import type { Tables } from '../metrics/tables.js';
import type { Harness } from '../model/types.js';
import { commitsIn, commitSubjects } from './commit-message.js';
import { notCopied } from './forks.js';
import { midnight, unfinishedOf, type Unfinished } from './overview.js';
import type { StatusOf } from './session.js';
import { daySummary, type DaySummary } from './today.js';

export type RecapRange = 'day' | 'week';

/** A break longer than this means you were away, not that an agent was kept waiting. */
const AWAY_MS = 2 * 3_600_000;
/** From this many summaries on, a conversation was too long for one session. */
const MANY_COMPACTIONS = 3;

export interface RecapSession {
  id: string;
  harness: Harness;
  title: string | null;
  prompts: number;
  /** What it committed, as the first lines of the messages, oldest first. */
  commits: string[];
  /** Successful commits, also those whose message is not in the command. */
  commitCount: number;
  testsRun: number;
  testsFailed: number;
  /** How the last test run in this period ended. */
  lastTest: 'ok' | 'failed' | null;
  linesAdded: number;
  linesRemoved: number;
}
export interface RecapProject { project: string | null; sessions: RecapSession[] }
export interface Recap {
  range: RecapRange;
  back: number;
  from: number;
  to: number;
  /** The period is not over yet, so the one before is counted up to the same moment. */
  running: boolean;
  total: DaySummary;
  before: DaySummary;
  projects: RecapProject[];
  hanging: Unfinished[];
  waits: {
    /** How long agents were blocked on an answer; null when nothing was watching in that time. */
    blockedMs: number | null;
    /** Finished turns that got a next prompt within two hours. */
    answers: number;
    answersMs: number;
    medianMs: number | null;
  };
  /** Sessions whose conversation was summed up again and again. */
  tooLong: Array<{ id: string; harness: Harness; title: string | null; compactions: number }>;
}

/** The first moment of a day or a week; weeks start on Monday. */
function startOf(range: RecapRange, now: number, back: number): number {
  return range === 'day' ? midnight(now, -back) : midnight(now, -((new Date(now).getDay() + 6) % 7) - 7 * back);
}

function projectsOf(db: Db, from: number, to: number): RecapProject[] {
  const by = new Map<string, RecapSession>();
  const of = (id: string) => {
    const s = by.get(id) ?? { id, harness: 'claude', title: null, prompts: 0, commits: [], commitCount: 0, testsRun: 0, testsFailed: 0, lastTest: null, linesAdded: 0, linesRemoved: 0 };
    by.set(id, s);
    return s;
  };
  for (const r of db.prepare(`SELECT session_id AS id, count(*) AS n FROM prompt x WHERE start_ms >= ? AND start_ms < ? AND ${notCopied('prompt', 'x')} GROUP BY session_id`)
    .all(from, to) as Array<{ id: string; n: number }>) of(r.id).prompts = r.n;
  const steps = db.prepare(`SELECT session_id AS id, is_test, is_commit, result, lines_added AS a, lines_removed AS r, CASE WHEN is_commit = 1 THEN command END AS command
      FROM step x WHERE start_ms >= ? AND start_ms < ? AND (is_test = 1 OR is_commit = 1 OR lines_added > 0 OR lines_removed > 0) AND ${notCopied('step', 'x')}
      ORDER BY start_ms, key`).all(from, to) as Array<{ id: string; is_test: number; is_commit: number; result: string | null; a: number; r: number; command: string | null }>;
  for (const x of steps) {
    const s = of(x.id);
    s.linesAdded += x.a;
    s.linesRemoved += x.r;
    if (x.is_test === 1) s.testsRun++;
    if (x.is_test === 1 && x.result === 'failed') s.testsFailed++;
    if (x.is_test === 1 && (x.result === 'ok' || x.result === 'failed')) s.lastTest = x.result;
    if (x.is_commit !== 1 || x.result !== 'ok') continue;
    s.commitCount += commitsIn(x.command);
    for (const c of commitSubjects(x.command ?? '')) if (!s.commits.includes(c)) s.commits.push(c);
  }
  const about = db.prepare('SELECT harness, title, project FROM session WHERE id = ?');
  const projects = new Map<string | null, RecapSession[]>();
  for (const s of by.values()) {
    const { project, ...rest } = about.get(s.id) as { harness: Harness; title: string | null; project: string | null };
    projects.set(project, [...(projects.get(project) ?? []), { ...s, ...rest }]);
  }
  const weight = (s: RecapSession) => s.commitCount * 1e6 + s.linesAdded + s.linesRemoved;
  const sum = (l: RecapSession[]) => l.reduce((n, s) => n + weight(s), 0);
  return [...projects].map(([project, l]) => ({ project, sessions: l.sort((a, b) => weight(b) - weight(a) || b.prompts - a.prompts || (a.id < b.id ? -1 : 1)) }))
    .sort((a, b) => sum(b.sessions) - sum(a.sessions) || b.sessions.length - a.sessions.length);
}

function waitsOf(db: Db, from: number, to: number, now: number, statusOf: StatusOf): Recap['waits'] {
  // A wait that began before the period counts from its start, so one more event is read per session.
  const events = db.prepare(`SELECT session_id AS id, at_ms AS at, state FROM status_event WHERE at_ms < ? ORDER BY session_id, at_ms, id`).all(to) as Array<{ id: string; at: number; state: string }>;
  let blocked = 0;
  events.forEach((e, i) => {
    if (e.state !== 'permission' && e.state !== 'input') return;
    const next = events[i + 1]?.id === e.id ? events[i + 1]!.at : undefined;
    const end = Math.min(to, next ?? (statusOf(e.id)?.kind === e.state ? now : e.at));
    blocked += Math.max(0, end - Math.max(from, e.at));
  });
  const gaps = (db.prepare(`SELECT start_ms - done AS gap FROM (
        SELECT start_ms, session_id, key, lag(end_ms) OVER (PARTITION BY session_id ORDER BY seq) AS done, lag(turn_ended) OVER (PARTITION BY session_id ORDER BY seq) AS ended
        FROM prompt WHERE session_id IN (SELECT session_id FROM prompt WHERE start_ms >= ?1 AND start_ms < ?2)) x
      WHERE start_ms >= ?1 AND start_ms < ?2 AND ended = 1 AND start_ms > done AND start_ms - done <= ?3 AND ${notCopied('prompt', 'x')} ORDER BY gap`)
    .all(from, to, AWAY_MS) as Array<{ gap: number }>).map((r) => r.gap);
  return {
    blockedMs: events.some((e) => e.at >= from) ? blocked : null,
    answers: gaps.length, answersMs: gaps.reduce((n, g) => n + g, 0), medianMs: gaps[Math.floor(gaps.length / 2)] ?? null,
  };
}

/** What was done in a day or a week, what is left hanging, and what held it up. back counts periods into the past. */
export function recap(db: Db, now: number, range: RecapRange, back: number, tables: Tables, statusOf: StatusOf): Recap {
  const from = startOf(range, now, back);
  const to = midnight(from, range === 'day' ? 1 : 7);
  const running = now < to;
  const prior = startOf(range, now, back + 1);
  return {
    range, back, from, to, running,
    total: daySummary(db, from, to, tables),
    before: daySummary(db, prior, running ? Math.min(from, prior + now - from) : from, tables),
    projects: projectsOf(db, from, to),
    hanging: unfinishedOf(db, from, to, statusOf),
    waits: waitsOf(db, from, to, now, statusOf),
    tooLong: db.prepare(`SELECT s.id, s.harness, s.title, count(*) AS compactions FROM compaction x JOIN session s ON s.id = x.session_id
        WHERE x.at_ms >= ? AND x.at_ms < ? AND ${notCopied('compaction', 'x')} GROUP BY s.id HAVING count(*) >= ? ORDER BY compactions DESC, s.id LIMIT 5`)
      .all(from, to, MANY_COMPACTIONS) as unknown as Recap['tooLong'],
  };
}
