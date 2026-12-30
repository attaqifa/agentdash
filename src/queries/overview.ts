import { execFile } from 'node:child_process';
import type { Db } from '../db/db.js';
import type { Tables } from '../metrics/tables.js';
import type { Harness } from '../model/types.js';
import { maskSecrets } from '../model/mask.js';
import { commitsIn } from './commit-message.js';
import { notCopied } from './forks.js';
import { quotaUse, type QuotaUse } from './quota.js';
import type { StatusOf } from './session.js';
import { daySummary, type DaySummary } from './today.js';

const DAY_MS = 86_400_000;
/** How far back the average looks. */
const USUAL_DAYS = 14;
const PROJECT_DAYS = 30;
const UNFINISHED_DAYS = 14;
const UNFINISHED_MAX = 30;

export type Usual = Pick<DaySummary, 'activeMs' | 'sessions' | 'prompts' | 'tokens' | 'commits' | 'testsRun' | 'linesAdded' | 'linesRemoved'> & {
  /** Days with work that the average is made of. */
  days: number;
};
export interface ProjectRow {
  project: string;
  sessions: number;
  lastMs: number;
  /** The newest session, for a way in. */
  lastSession: { id: string; harness: Harness; title: string | null };
  commits: number;
  testsRun: number;
  testsFailed: number;
  /** How the newest test run went. */
  lastTest: 'ok' | 'failed' | null;
  linesAdded: number;
  linesRemoved: number;
}
export type UnfinishedReason = 'interrupted' | 'cut_off' | 'tests_failed';
export interface Unfinished {
  id: string;
  key: string;
  harness: Harness;
  title: string | null;
  project: string | null;
  cwd: string | null;
  lastEventMs: number;
  reasons: UnfinishedReason[];
  /** What the user asked for last. */
  prompt: string | null;
}
export interface Overview { today: DaySummary; usual: Usual | null; projectDays: number; projects: ProjectRow[]; unfinishedDays: number; unfinished: Unfinished[]; quotaUse: QuotaUse[] }

export const midnight = (t: number, days = 0): number => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
};

const USUAL_KEYS = ['activeMs', 'sessions', 'prompts', 'tokens', 'commits', 'testsRun', 'linesAdded', 'linesRemoved'] as const;
const known = new WeakMap<Db, Map<number, { at: number; sum: DaySummary }>>();

/**
 * The average of the days before today on which any agent worked. Old logs can still come in, so a day is read again
 * after ten minutes, but only one each time: all of them together would hold up everything else for a second.
 */
function usualDay(db: Db, now: number, tables: Tables): Usual | null {
  const had = known.get(db) ?? new Map<number, { at: number; sum: DaySummary }>();
  const next: typeof had = new Map();
  let again = true;
  for (let i = 1; i <= USUAL_DAYS; i++) {
    const day = midnight(now, -i);
    let d = had.get(day);
    if (!d || (again && Math.abs(now - d.at) >= 600_000)) {
      if (d) again = false;
      d = { at: now, sum: daySummary(db, day, midnight(now, -i + 1), tables) };
    }
    next.set(day, d);
  }
  known.set(db, next);
  const days = [...next.values()].map((d) => d.sum).filter((s) => s.sessions > 0);
  return days.length === 0 ? null
    : { days: days.length, ...Object.fromEntries(USUAL_KEYS.map((k) => [k, days.reduce((n, d) => n + d[k], 0) / days.length])) } as Usual;
}

function projectsOf(db: Db, now: number): ProjectRow[] {
  const from = now - PROJECT_DAYS * DAY_MS;
  const sessions = db.prepare(`SELECT id, harness, title, project, last_event_ms AS at FROM session
      WHERE project IS NOT NULL AND last_event_ms >= ? AND (prompts > 0 OR steps > 0) ORDER BY last_event_ms DESC, id`).all(from) as
    Array<{ id: string; harness: Harness; title: string | null; project: string; at: number }>;
  const out = new Map<string, ProjectRow>();
  for (const s of sessions) {
    const p = out.get(s.project);
    if (p) { p.sessions++; continue; }
    out.set(s.project, {
      project: s.project, sessions: 1, lastMs: s.at, lastSession: { id: s.id, harness: s.harness, title: s.title },
      commits: 0, testsRun: 0, testsFailed: 0, lastTest: null, linesAdded: 0, linesRemoved: 0,
    });
  }
  const steps = db.prepare(`SELECT s.project, x.is_test, x.is_commit, x.result, x.lines_added AS a, x.lines_removed AS r, CASE WHEN x.is_commit = 1 THEN x.command END AS command
      FROM step x JOIN session s ON s.id = x.session_id
      WHERE x.start_ms >= ? AND (x.is_test = 1 OR x.is_commit = 1 OR x.lines_added > 0 OR x.lines_removed > 0) AND ${notCopied('step', 'x')}
      ORDER BY x.start_ms`).all(from) as Array<{ project: string | null; is_test: number; is_commit: number; result: string | null; a: number; r: number; command: string | null }>;
  for (const x of steps) {
    const p = x.project === null ? undefined : out.get(x.project);
    if (!p) continue;
    p.linesAdded += x.a;
    p.linesRemoved += x.r;
    if (x.is_commit === 1 && x.result === 'ok') p.commits += commitsIn(x.command);
    if (x.is_test !== 1) continue;
    p.testsRun++;
    if (x.result === 'failed') p.testsFailed++;
    if (x.result === 'ok' || x.result === 'failed') p.lastTest = x.result;
  }
  return [...out.values()];
}

const OPEN = ['permission', 'input', 'running', 'your_turn', 'idle'];

/** Sessions that last did something in [from, to) and ended before their work did, newest first. One that goes on in a fork or is still open is not among them. */
export function unfinishedOf(db: Db, from: number, to: number, statusOf: StatusOf): Unfinished[] {
  const rows = db.prepare(`SELECT s.id, s.key, s.harness, s.title, s.project, s.cwd, s.last_event_ms AS lastEventMs, s.last_turn AS turn,
        (SELECT result FROM step x WHERE x.session_id = s.id AND x.is_test = 1 AND x.result IN ('ok', 'failed') ORDER BY x.start_ms DESC LIMIT 1) AS test,
        (SELECT first_line FROM prompt p WHERE p.session_id = s.id ORDER BY p.seq DESC LIMIT 1) AS prompt
      FROM session s WHERE s.last_event_ms >= ? AND s.last_event_ms < ? AND s.prompts > 0
        AND NOT EXISTS (SELECT 1 FROM session_fork f JOIN session c ON c.id = f.session_id WHERE f.parent_id = s.id AND c.last_event_ms > s.last_event_ms)
      ORDER BY s.last_event_ms DESC, s.id`).all(from, to) as
    Array<Omit<Unfinished, 'reasons'> & { turn: string | null; test: string | null }>;
  const out: Unfinished[] = [];
  for (const { turn, test, ...s } of rows) {
    const reasons: UnfinishedReason[] = [];
    if (turn === 'interrupted') reasons.push('interrupted');
    if (turn === 'open') reasons.push('cut_off');
    if (test === 'failed') reasons.push('tests_failed');
    if (reasons.length === 0 || OPEN.includes(statusOf(s.id)?.kind ?? '')) continue;
    out.push({ ...s, reasons });
    if (out.length === UNFINISHED_MAX) break;
  }
  return out;
}

/** What the first page shows besides the open sessions and the quota. */
export function overview(db: Db, now: number, tables: Tables, statusOf: StatusOf): Overview {
  return {
    today: daySummary(db, midnight(now), midnight(now, 1), tables), usual: usualDay(db, now, tables),
    projectDays: PROJECT_DAYS, projects: projectsOf(db, now), unfinishedDays: UNFINISHED_DAYS, unfinished: unfinishedOf(db, now - UNFINISHED_DAYS * DAY_MS, now + 1, statusOf),
    quotaUse: quotaUse(db, now),
  };
}

/* ---------- what git says ---------- */

export interface RepoState {
  project: string;
  branch: string | null;
  /** Files with changes that are not committed. */
  changed: number;
  /** Commits that are not pushed; null when the branch follows no other. */
  ahead: number | null;
}

const FRESH_MS = 30_000;
const AT_ONCE = 4;
let repos = new Map<string, { at: number; state: Promise<RepoState | null> }>();

/** Reads the answer of `git status --porcelain=v2 --branch -z`. */
export function parseStatus(project: string, out: string): RepoState {
  const s: RepoState = { project, branch: null, changed: 0, ahead: null };
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const l = parts[i]!;
    if (l.startsWith('# branch.head ')) s.branch = l.slice(14) === '(detached)' ? null : maskSecrets(l.slice(14));
    else if (l.startsWith('# branch.ab ')) s.ahead = Number(/\+(\d+)/.exec(l)?.[1] ?? 0);
    else if (/^[12u?] /.test(l)) {
      s.changed++;
      if (l.startsWith('2 ')) i++; // the old name of a renamed file
    }
  }
  return s;
}

/** Only reads: no locks and no file system monitor of the repository. Null when git fails. */
function gitState(root: string): Promise<RepoState | null> {
  return new Promise((resolve) => {
    execFile('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', root, 'status', '--porcelain=v2', '--branch', '-z'],
      { timeout: 5000, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (e, out) => resolve(e ? null : parseStatus(root, out)));
  });
}

/** The state of every repository that agents worked in lately. */
export async function repoStates(db: Db, now: number): Promise<RepoState[]> {
  const roots = (db.prepare(`SELECT DISTINCT repo_root AS root FROM session WHERE repo_root IS NOT NULL AND project = repo_root AND last_event_ms >= ?`)
    .all(now - PROJECT_DAYS * DAY_MS) as Array<{ root: string }>).map((r) => r.root);
  repos = new Map([...repos].filter(([, r]) => now - r.at < FRESH_MS));
  const out: Array<RepoState | null> = [];
  const next = roots.values();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const root of next) {
      const r = repos.get(root) ?? { at: now, state: gitState(root) };
      repos.set(root, r);
      out.push(await r.state);
    }
  }));
  return out.filter((r) => r !== null);
}
