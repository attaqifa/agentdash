import type { Db } from '../db/db.js';
import type { Tables } from '../metrics/tables.js';
import { activeMs, apiValueUsd } from '../metrics/basic.js';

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
  const times = db.prepare(`
      SELECT session_id AS s, start_ms AS t FROM prompt UNION ALL SELECT session_id, end_ms FROM prompt
      UNION ALL SELECT session_id, start_ms FROM step UNION ALL SELECT session_id, end_ms FROM step
      UNION ALL SELECT session_id, at_ms FROM usage UNION ALL SELECT session_id, at_ms FROM compaction`).all() as Array<{ s: string; t: number | null }>;
  const bySession = new Map<string, number[]>();
  for (const { s, t } of times) {
    if (t === null || t < a || t >= b) continue;
    const list = bySession.get(s) ?? [];
    list.push(t);
    bySession.set(s, list);
  }
  let active = 0;
  for (const ts of bySession.values()) active += activeMs(ts);

  const sessions = (db.prepare(`SELECT count(*) AS n FROM (
      SELECT session_id FROM usage WHERE at_ms >= ?1 AND at_ms < ?2
      UNION SELECT session_id FROM step WHERE start_ms >= ?1 AND start_ms < ?2
      UNION SELECT session_id FROM prompt WHERE start_ms >= ?1 AND start_ms < ?2)`).get(a, b) as { n: number }).n;
  const prompts = (db.prepare('SELECT count(*) AS n FROM prompt WHERE start_ms >= ? AND start_ms < ?').get(a, b) as { n: number }).n;
  const usage = db.prepare(`SELECT model, input, output, cache_read AS cacheRead, cache_write_5m AS cacheWrite5m, cache_write_1h AS cacheWrite1h
      FROM usage WHERE at_ms >= ? AND at_ms < ?`).all(a, b) as Array<{ model: string | null; input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number }>;
  const tokens = usage.reduce((sum, u) => sum + u.input + u.output + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h, 0);
  const steps = db.prepare(`SELECT COALESCE(sum(lines_added), 0) AS la, COALESCE(sum(lines_removed), 0) AS lr,
      count(CASE WHEN is_commit = 1 AND result = 'ok' THEN 1 END) AS commits,
      count(CASE WHEN is_test = 1 THEN 1 END) AS tr, count(CASE WHEN is_test = 1 AND result = 'failed' THEN 1 END) AS tf
      FROM step WHERE start_ms >= ? AND start_ms < ?`).get(a, b) as { la: number; lr: number; commits: number; tr: number; tf: number };
  const api = apiValueUsd(usage.map((u) => ({ ...u, model: u.model ?? '' })), tables.prices);
  return {
    activeMs: active, sessions, prompts, tokens, apiValueUsd: api.usd, unpricedModels: api.unpriced,
    linesAdded: steps.la, linesRemoved: steps.lr, commits: steps.commits, testsRun: steps.tr, testsFailed: steps.tf,
  };
}
