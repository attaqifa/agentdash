import type { Db } from '../db/db.js';
import type { Tables } from '../metrics/tables.js';
import { activeMs, apiValueUsd } from '../metrics/basic.js';
import { commitsIn } from './commit-message.js';
import { EVENT_TIMES, notCopied } from './forks.js';

export interface DaySummary {
  activeMs: number;
  sessions: number;
  prompts: number;
  tokens: number;
  apiValueUsd: number | null;
  /** Models used that day with no price in the bundled table; apiValueUsd is null when there are any. */
  unpricedModels: string[];
  linesAdded: number;
  linesRemoved: number;
  commits: number;
  testsRun: number;
  testsFailed: number;
}

/** Totals for [dayStart, dayEnd). */
export function daySummary(db: Db, dayStart: number, dayEnd: number, tables: Tables): DaySummary {
  const a = dayStart;
  const b = dayEnd;
  const times = db.prepare(EVENT_TIMES).all(a, b) as Array<{ session_id: string; t: number }>;
  const bySession = new Map<string, number[]>();
  for (const { session_id: s, t } of times) {
    const list = bySession.get(s) ?? [];
    list.push(t);
    bySession.set(s, list);
  }
  let active = 0;
  for (const ts of bySession.values()) active += activeMs(ts);

  const sessions = (db.prepare(`SELECT count(*) AS n FROM (
      SELECT session_id FROM usage x WHERE at_ms >= ?1 AND at_ms < ?2 AND ${notCopied('usage', 'x')}
      UNION SELECT session_id FROM step x WHERE start_ms >= ?1 AND start_ms < ?2 AND ${notCopied('step', 'x')}
      UNION SELECT session_id FROM prompt x WHERE start_ms >= ?1 AND start_ms < ?2 AND ${notCopied('prompt', 'x')})`).get(a, b) as { n: number }).n;
  const prompts = (db.prepare(`SELECT count(*) AS n FROM prompt x WHERE start_ms >= ? AND start_ms < ? AND ${notCopied('prompt', 'x')}`).get(a, b) as { n: number }).n;
  const usage = db.prepare(`SELECT model, input, output, cache_read AS cacheRead, cache_write_5m AS cacheWrite5m, cache_write_1h AS cacheWrite1h
      FROM usage x WHERE at_ms >= ? AND at_ms < ? AND ${notCopied('usage', 'x')}`).all(a, b) as Array<{ model: string | null; input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number }>;
  const tokens = usage.reduce((sum, u) => sum + u.input + u.output + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h, 0);
  const steps = db.prepare(`SELECT COALESCE(sum(lines_added), 0) AS la, COALESCE(sum(lines_removed), 0) AS lr,
      count(CASE WHEN is_test = 1 THEN 1 END) AS tr, count(CASE WHEN is_test = 1 AND result = 'failed' THEN 1 END) AS tf
      FROM step x WHERE start_ms >= ? AND start_ms < ? AND ${notCopied('step', 'x')}`).get(a, b) as { la: number; lr: number; tr: number; tf: number };
  const commits = (db.prepare(`SELECT command FROM step x WHERE is_commit = 1 AND result = 'ok' AND start_ms >= ? AND start_ms < ? AND ${notCopied('step', 'x')}`)
    .all(a, b) as Array<{ command: string | null }>).reduce((n, c) => n + commitsIn(c.command), 0);
  const api = apiValueUsd(usage.map((u) => ({ ...u, model: u.model ?? '' })), tables.prices);
  return {
    activeMs: active, sessions, prompts, tokens, apiValueUsd: api.usd, unpricedModels: api.unpriced,
    linesAdded: steps.la, linesRemoved: steps.lr, commits, testsRun: steps.tr, testsFailed: steps.tf,
  };
}
