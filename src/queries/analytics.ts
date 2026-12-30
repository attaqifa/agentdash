import type { Db } from '../db/db.js';
import type { Harness } from '../model/types.js';
import type { Tables } from '../metrics/tables.js';
import { EVENT_TIMES, notCopied } from './forks.js';
import { daySummary, type DaySummary } from './today.js';
import { dayKey, GAP_MS } from './usage.js';

export interface ToolUse {
  harness: Harness;
  /** The tool, or the MCP server when the row stands for one. */
  name: string;
  calls: number;
  failed: number;
  /** The middle duration of the calls that have an end. */
  medianMs: number | null;
}
export interface Analytics {
  from: number;
  to: number;
  total: DaySummary;
  /** The same length of time just before. Null when the logs do not go back that far. */
  before: DaySummary | null;
  /** Share of the input that came from the cache, 0 to 1. */
  cached: number | null;
  tools: ToolUse[];
  servers: ToolUse[];
}

/** Local midnight, `back` days before the day of `now`. */
function midnight(now: number, back: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - back);
  return d.getTime();
}

function median(list: number[]): number | null {
  if (list.length === 0) return null;
  const s = list.sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
}

/** What the last `count` days came to, next to the days before them, and which tools did the work. */
export function analytics(db: Db, now: number, count: number, tables: Tables): Analytics {
  const from = midnight(now, count - 1);
  // Up to the same time of day, so an unfinished day is not compared with a whole one.
  const past = new Date(now);
  past.setDate(past.getDate() - count);
  const first = (db.prepare('SELECT min(start_ms) AS t FROM session').get() as { t: number | null }).t;
  const start = midnight(now, 2 * count - 1);

  const use = db.prepare(`SELECT COALESCE(sum(input), 0) AS i, COALESCE(sum(cache_read), 0) AS r, COALESCE(sum(cache_write_5m + cache_write_1h), 0) AS w
      FROM usage x WHERE at_ms >= ? AND at_ms <= ? AND ${notCopied('usage', 'x')}`).get(from, now) as { i: number; r: number; w: number };
  const input = use.i + use.r + use.w;

  const steps = db.prepare(`SELECT s.harness, x.tool, x.mcp_server AS server, x.result, x.end_ms - x.start_ms AS ms
      FROM step x JOIN session s ON s.id = x.session_id WHERE x.start_ms >= ? AND x.start_ms <= ? AND x.tool IS NOT NULL AND ${notCopied('step', 'x')}`)
    .all(from, now) as Array<{ harness: Harness; tool: string; server: string | null; result: string | null; ms: number | null }>;
  const tools = new Map<string, ToolUse & { all: number[] }>();
  const servers = new Map<string, ToolUse & { all: number[] }>();
  for (const s of steps) {
    const into = s.server === null ? tools : servers;
    const name = s.server ?? s.tool;
    const key = `${s.harness} ${name}`;
    const t = into.get(key) ?? { harness: s.harness, name, calls: 0, failed: 0, medianMs: null, all: [] };
    t.calls++;
    if (s.result === 'failed') t.failed++;
    if (s.ms !== null && s.ms >= 0) t.all.push(s.ms);
    into.set(key, t);
  }
  const list = (m: typeof tools): ToolUse[] => [...m.values()].map(({ all, ...t }) => ({ ...t, medianMs: median(all) }))
    .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
  return {
    from, to: now,
    total: daySummary(db, from, now + 1, tables),
    before: first !== null && first < midnight(now, 2 * count - 2) ? daySummary(db, start, past.getTime() + 1, tables) : null,
    cached: input > 0 ? use.r / input : null,
    tools: list(tools), servers: list(servers),
  };
}

export interface YearDay { day: string; activeMs: number; tokens: number; prompts: number }
export interface YearView {
  /** 53 weeks, from a Monday to today. */
  days: YearDay[];
  /** The first day there is a log of. */
  since: string | null;
  worked: number;
  /** Days in a row with agent work: the longest run, and the one that still goes on. */
  best: number;
  streak: number;
}

export function yearView(db: Db, now: number): YearView {
  const today = new Date(now);
  const count = 52 * 7 + ((today.getDay() + 6) % 7) + 1;
  const from = midnight(now, count - 1);
  const days = new Map<string, YearDay>();
  for (let i = count - 1; i >= 0; i--) {
    const day = dayKey(new Date(midnight(now, i)));
    days.set(day, { day, activeMs: 0, tokens: 0, prompts: 0 });
  }
  const dayOf = (t: number) => days.get(dayKey(new Date(t)))!;
  for (const u of db.prepare(`SELECT at_ms AS t, input + output + cache_read + cache_write_5m + cache_write_1h AS n
      FROM usage x WHERE at_ms >= ? AND at_ms <= ? AND ${notCopied('usage', 'x')}`).all(from, now) as Array<{ t: number; n: number }>) dayOf(u.t).tokens += u.n;
  for (const p of db.prepare(`SELECT start_ms AS t FROM prompt x WHERE start_ms >= ? AND start_ms <= ? AND ${notCopied('prompt', 'x')}`).all(from, now) as Array<{ t: number }>) dayOf(p.t).prompts++;
  const events = db.prepare(`SELECT session_id AS id, t FROM (${EVENT_TIMES}) ORDER BY id, t`).all(from, now + 1) as Array<{ id: string; t: number }>;
  events.forEach((e, i) => {
    const last = events[i - 1];
    if (last && last.id === e.id && e.t - last.t <= GAP_MS) dayOf(last.t).activeMs += e.t - last.t;
  });

  const list = [...days.values()];
  let run = 0;
  let best = 0;
  let streak = 0;
  list.forEach((d, i) => {
    run = d.activeMs > 0 ? run + 1 : 0;
    best = Math.max(best, run);
    // Today may still be to come.
    if (run > 0 || i < list.length - 1) streak = run;
  });
  const first = (db.prepare('SELECT min(start_ms) AS t FROM session').get() as { t: number | null }).t;
  return { days: list, since: first === null ? null : dayKey(new Date(first)), worked: list.filter((d) => d.activeMs > 0).length, best, streak };
}
