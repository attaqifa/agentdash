import type { Db } from '../db/db.js';
import type { Harness } from '../model/types.js';
import { lookup, type Tables } from '../metrics/tables.js';
import { EVENT_TIMES, notCopied } from './forks.js';
import { MEASURED_SOURCES } from './quota.js';

/** As in the session list: a longer pause between two events is not work. */
const GAP_MS = 300_000;

export interface UsageDay {
  day: string;
  tokens: Record<Harness, number>;
  activeMs: Record<Harness, number>;
  prompts: number;
  testsRun: number;
  testsFailed: number;
  linesAdded: number;
  linesRemoved: number;
}
export interface ProjectUsage { project: string | null; tokens: number; activeMs: number; sessions: number; linesAdded: number; linesRemoved: number }
export interface ModelUsage { model: string; harness: Harness; tokens: number; usd: number | null }
export interface UsageView {
  from: number;
  to: number;
  days: UsageDay[];
  /** Active minutes by weekday (0 is Monday) and hour, summed over the range. */
  heat: number[][];
  models: ModelUsage[];
  projects: ProjectUsage[];
  /** Commands that failed more than once. */
  failing: Array<{ command: string; label: string | null; runs: number; failed: number; sessions: number }>;
  quota: Array<{ harness: Harness; at: number; pct: number; resetsAt: number }>;
  sessions: number;
  /** List-price value of the tokens that have a price; `unpriced` names the models that have none. */
  pricedUsd: number;
  unpriced: string[];
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Totals for the `count` local days that end with the day of `now`. */
export function usageView(db: Db, now: number, count: number, tables: Tables): UsageView {
  const first = new Date(now);
  first.setHours(0, 0, 0, 0);
  first.setDate(first.getDate() - count + 1);
  const from = first.getTime();
  const days = new Map<string, UsageDay>();
  for (let i = 0; i < count; i++) {
    const d = new Date(first);
    d.setDate(d.getDate() + i);
    const day = dayKey(d);
    days.set(day, { day, tokens: { claude: 0, codex: 0 }, activeMs: { claude: 0, codex: 0 }, prompts: 0, testsRun: 0, testsFailed: 0, linesAdded: 0, linesRemoved: 0 });
  }
  const dayOf = (t: number) => days.get(dayKey(new Date(t)))!;
  const info = new Map((db.prepare('SELECT id, harness, project FROM session').all() as Array<{ id: string; harness: Harness; project: string | null }>)
    .map((s) => [s.id, s]));
  const projects = new Map<string | null, ProjectUsage & { ids: Set<string> }>();
  const projectOf = (id: string) => {
    const project = info.get(id)?.project ?? null;
    const p = projects.get(project) ?? { project, tokens: 0, activeMs: 0, sessions: 0, linesAdded: 0, linesRemoved: 0, ids: new Set<string>() };
    projects.set(project, p);
    p.ids.add(id);
    return p;
  };

  const models = new Map<string, ModelUsage>();
  let pricedUsd = 0;
  const unpriced = new Set<string>();
  const usage = db.prepare(`SELECT session_id AS id, COALESCE(model, 'unknown') AS model, at_ms AS at, input, output, cache_read AS cr, cache_write_5m AS w5, cache_write_1h AS w1
      FROM usage x WHERE at_ms >= ? AND at_ms <= ? AND ${notCopied('usage', 'x')}`).all(from, now) as
    Array<{ id: string; model: string; at: number; input: number; output: number; cr: number; w5: number; w1: number }>;
  for (const u of usage) {
    const tokens = u.input + u.output + u.cr + u.w5 + u.w1;
    if (tokens === 0) continue;
    const harness = info.get(u.id)!.harness;
    dayOf(u.at).tokens[harness] += tokens;
    projectOf(u.id).tokens += tokens;
    const m = models.get(u.model) ?? { model: u.model, harness, tokens: 0, usd: 0 };
    m.tokens += tokens;
    const p = lookup(tables.prices, u.model);
    if (p) {
      const usd = (u.input * p.input + u.output * p.output + u.cr * p.cacheRead + u.w5 * p.cacheWrite5m + u.w1 * p.cacheWrite1h) / 1e6;
      m.usd = (m.usd ?? 0) + usd;
      pricedUsd += usd;
    } else {
      m.usd = null;
      unpriced.add(u.model);
    }
    models.set(u.model, m);
  }

  for (const p of db.prepare(`SELECT start_ms AS t FROM prompt x WHERE start_ms >= ? AND start_ms <= ? AND ${notCopied('prompt', 'x')}`).all(from, now) as Array<{ t: number }>) dayOf(p.t).prompts++;
  const steps = db.prepare(`SELECT session_id AS id, start_ms AS t, is_test, result, lines_added AS a, lines_removed AS r FROM step x
      WHERE start_ms >= ? AND start_ms <= ? AND (is_test = 1 OR lines_added > 0 OR lines_removed > 0) AND ${notCopied('step', 'x')}`).all(from, now) as
    Array<{ id: string; t: number; is_test: number; result: string; a: number; r: number }>;
  for (const s of steps) {
    const d = dayOf(s.t);
    if (s.is_test === 1) d.testsRun++;
    if (s.is_test === 1 && s.result === 'failed') d.testsFailed++;
    d.linesAdded += s.a;
    d.linesRemoved += s.r;
    const p = projectOf(s.id);
    p.linesAdded += s.a;
    p.linesRemoved += s.r;
  }

  const heat = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const events = db.prepare(`SELECT session_id AS id, t FROM (${EVENT_TIMES}) ORDER BY id, t`).all(from, now + 1) as Array<{ id: string; t: number }>;
  events.forEach((e, i) => {
    const last = events[i - 1];
    if (!last || last.id !== e.id || e.t - last.t > GAP_MS) return;
    const gap = e.t - last.t;
    const d = new Date(last.t);
    dayOf(last.t).activeMs[info.get(e.id)!.harness] += gap;
    heat[(d.getDay() + 6) % 7]![d.getHours()]! += gap / 60_000;
    projectOf(e.id).activeMs += gap;
  });

  const failing = db.prepare(`SELECT command, max(label) AS label, count(*) AS runs, sum(result = 'failed') AS failed, count(DISTINCT session_id) AS sessions FROM step x
      WHERE command IS NOT NULL AND start_ms >= ? AND start_ms <= ? AND ${notCopied('step', 'x')} GROUP BY command HAVING failed > 1 ORDER BY failed DESC, runs DESC LIMIT 8`)
    .all(from, now) as unknown as UsageView['failing'];
  const quota = db.prepare(`SELECT harness, observed_ms AS at, used_pct AS pct, resets_at_ms AS resetsAt FROM quota_snapshot
      WHERE window = 'five_hour' AND used_pct IS NOT NULL AND resets_at_ms IS NOT NULL AND observed_ms >= ? AND observed_ms <= ?
      AND source IN (${MEASURED_SOURCES.map(() => '?').join(', ')}, 'api_error') ORDER BY harness, observed_ms`)
    .all(from, now, ...MEASURED_SOURCES) as unknown as UsageView['quota'];
  // Codex repeats a reading many times a minute; the ends of a flat stretch say the same.
  const same = (a: UsageView['quota'][number] | undefined, b: UsageView['quota'][number]) => a?.harness === b.harness && a.pct === b.pct && Math.abs(a.resetsAt - b.resetsAt) <= 60_000;

  return {
    from, to: now,
    days: [...days.values()],
    heat: heat.map((r) => r.map(Math.round)),
    models: [...models.values()].sort((a, b) => b.tokens - a.tokens),
    projects: [...projects.values()].map(({ ids, ...p }) => ({ ...p, sessions: ids.size })).sort((a, b) => b.activeMs - a.activeMs),
    failing,
    quota: quota.filter((q, i) => !(same(quota[i - 1], q) && same(quota[i + 1], q))),
    sessions: [...projects.values()].reduce((n, p) => n + p.ids.size, 0),
    pricedUsd, unpriced: [...unpriced].sort(),
  };
}
