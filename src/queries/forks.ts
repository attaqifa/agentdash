/**
 * A forked session's log starts with a copy of its parent's history, under the same keys.
 * This condition keeps only the rows that happened in the session itself, for totals across sessions.
 * When the parent is not in the index, the first of its forks keeps the shared rows.
 */
export function notCopied(table: 'prompt' | 'step' | 'usage' | 'compaction', alias: string): string {
  return `NOT EXISTS (SELECT 1 FROM session_fork f JOIN ${table} parent ON parent.session_id = f.parent_id AND parent.key = ${alias}.key
      WHERE f.session_id = ${alias}.session_id)
    AND NOT EXISTS (SELECT 1 FROM session_fork f JOIN session_fork g ON g.parent_id = f.parent_id AND g.session_id < f.session_id
      JOIN ${table} twin ON twin.session_id = g.session_id AND twin.key = ${alias}.key
      WHERE f.session_id = ${alias}.session_id AND NOT EXISTS (SELECT 1 FROM session WHERE id = f.parent_id))`;
}

/** Every moment at which something happened, as (session_id, t), without copied history. Takes the range as ?1 and ?2. */
export const EVENT_TIMES = `
    SELECT x.session_id, x.start_ms AS t FROM prompt x WHERE x.start_ms >= ?1 AND x.start_ms < ?2 AND ${notCopied('prompt', 'x')}
    UNION ALL SELECT x.session_id, x.end_ms FROM prompt x WHERE x.end_ms >= ?1 AND x.end_ms < ?2 AND ${notCopied('prompt', 'x')}
    UNION ALL SELECT x.session_id, x.start_ms FROM step x WHERE x.start_ms >= ?1 AND x.start_ms < ?2 AND ${notCopied('step', 'x')}
    UNION ALL SELECT x.session_id, x.end_ms FROM step x WHERE x.end_ms >= ?1 AND x.end_ms < ?2 AND ${notCopied('step', 'x')}
    UNION ALL SELECT x.session_id, x.at_ms FROM usage x WHERE x.at_ms >= ?1 AND x.at_ms < ?2 AND ${notCopied('usage', 'x')}
    UNION ALL SELECT x.session_id, x.at_ms FROM compaction x WHERE x.at_ms >= ?1 AND x.at_ms < ?2 AND ${notCopied('compaction', 'x')}`;
