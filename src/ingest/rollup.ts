import type { Db } from '../db/db.js';
import { lookup, type Tables } from '../metrics/tables.js';
import { activeMs, apiValueUsd } from '../metrics/basic.js';

const TOKENS = 'input + output + cache_read + cache_write_5m + cache_write_1h';

/** Recomputes the derived columns of one session from its rows. */
export function rollupSession(db: Db, sessionId: string, tables: Tables): void {
  const run = (sql: string, ...args: Array<string | number | null>) => db.prepare(sql).run(...args);
  const sid = sessionId;

  // 1. Prompt order.
  run(`UPDATE prompt SET seq = r.n FROM (SELECT key, ROW_NUMBER() OVER (ORDER BY start_ms, key) AS n FROM prompt WHERE session_id = ?1) AS r
       WHERE prompt.session_id = ?1 AND prompt.key = r.key`, sid);
  // 2. Which prompt each step and usage row belongs to.
  run(`UPDATE step SET prompt_seq = (SELECT max(seq) FROM prompt WHERE prompt.session_id = step.session_id AND prompt.start_ms <= step.start_ms)
       WHERE session_id = ?`, sid);
  run(`UPDATE usage SET prompt_seq = (SELECT max(seq) FROM prompt WHERE prompt.session_id = usage.session_id AND prompt.start_ms <= usage.at_ms)
       WHERE session_id = ?`, sid);
  // 3. Prompt ends and totals.
  run(`UPDATE prompt SET
         end_ms = (SELECT max(v) FROM (
           SELECT prompt.end_ms AS v
           UNION ALL SELECT max(end_ms) FROM step WHERE step.session_id = prompt.session_id AND step.prompt_seq = prompt.seq
           UNION ALL SELECT max(at_ms) FROM usage WHERE usage.session_id = prompt.session_id AND usage.prompt_seq = prompt.seq)),
         steps = (SELECT count(*) FROM step WHERE step.session_id = prompt.session_id AND step.prompt_seq = prompt.seq),
         tokens = (SELECT COALESCE(sum(${TOKENS}), 0) FROM usage WHERE usage.session_id = prompt.session_id AND usage.prompt_seq = prompt.seq)
       WHERE session_id = ?`, sid);

  // 4. Session counts.
  run(`UPDATE session SET
         prompts = (SELECT count(*) FROM prompt WHERE session_id = ?1),
         steps = (SELECT count(*) FROM step WHERE session_id = ?1),
         steps_read = (SELECT count(*) FROM step WHERE session_id = ?1 AND type = 'read'),
         steps_edit = (SELECT count(*) FROM step WHERE session_id = ?1 AND type = 'edit'),
         steps_command = (SELECT count(*) FROM step WHERE session_id = ?1 AND type = 'command'),
         steps_subagent = (SELECT count(*) FROM step WHERE session_id = ?1 AND type = 'subagent'),
         steps_other = (SELECT count(*) FROM step WHERE session_id = ?1 AND type = 'other'),
         steps_failed = (SELECT count(*) FROM step WHERE session_id = ?1 AND result = 'failed'),
         commands = (SELECT count(*) FROM step WHERE session_id = ?1 AND command IS NOT NULL),
         commands_failed = (SELECT count(*) FROM step WHERE session_id = ?1 AND command IS NOT NULL AND result = 'failed'),
         tests_run = (SELECT count(*) FROM step WHERE session_id = ?1 AND is_test = 1),
         tests_failed = (SELECT count(*) FROM step WHERE session_id = ?1 AND is_test = 1 AND result = 'failed'),
         files_read = (SELECT count(DISTINCT path) FROM step_file WHERE session_id = ?1 AND op = 'read'),
         files_changed = (SELECT count(DISTINCT path) FROM step_file WHERE session_id = ?1 AND op IN ('edit', 'create', 'delete')),
         lines_added = (SELECT COALESCE(sum(lines_added), 0) FROM step WHERE session_id = ?1),
         lines_removed = (SELECT COALESCE(sum(lines_removed), 0) FROM step WHERE session_id = ?1),
         commits = (SELECT count(*) FROM step WHERE session_id = ?1 AND is_commit = 1 AND result = 'ok'),
         compactions = (SELECT count(*) FROM compaction WHERE session_id = ?1),
         tok_input = (SELECT COALESCE(sum(input), 0) FROM usage WHERE session_id = ?1),
         tok_output = (SELECT COALESCE(sum(output), 0) FROM usage WHERE session_id = ?1),
         tok_cache_read = (SELECT COALESCE(sum(cache_read), 0) FROM usage WHERE session_id = ?1),
         tok_cache_write_5m = (SELECT COALESCE(sum(cache_write_5m), 0) FROM usage WHERE session_id = ?1),
         tok_cache_write_1h = (SELECT COALESCE(sum(cache_write_1h), 0) FROM usage WHERE session_id = ?1),
         tok_reasoning = (SELECT COALESCE(sum(reasoning), 0) FROM usage WHERE session_id = ?1)
       WHERE id = ?1`, sid);

  // 5. Context from the latest main-agent usage row that recorded it.
  const ctx = db.prepare(`SELECT model, context_tokens, context_window FROM usage
      WHERE session_id = ? AND agent_key = '' AND context_tokens IS NOT NULL ORDER BY at_ms DESC, key DESC LIMIT 1`).get(sid) as
    { model: string | null; context_tokens: number; context_window: number | null } | undefined;
  let window: number | null = null;
  let windowSource: string | null = null;
  let contextModel: string | null = null;
  if (ctx) {
    if (ctx.context_window !== null) { window = ctx.context_window; windowSource = 'recorded'; }
    else {
      const size = ctx.model === null ? undefined : lookup(tables.context, ctx.model);
      if (size !== undefined) { window = size; windowSource = 'table'; }
      else contextModel = ctx.model;
    }
  }

  // 6. API value.
  const usageRows = db.prepare(`SELECT model, input, output, cache_read AS cacheRead, cache_write_5m AS cacheWrite5m, cache_write_1h AS cacheWrite1h
      FROM usage WHERE session_id = ?`).all(sid) as Array<{ model: string | null; input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number }>;
  const api = apiValueUsd(usageRows.map((r) => ({ ...r, model: r.model ?? '' })), tables.prices);

  // 7. Active time.
  const times = (db.prepare(`
      SELECT start_ms AS t FROM prompt WHERE session_id = ?1 UNION ALL SELECT end_ms FROM prompt WHERE session_id = ?1
      UNION ALL SELECT start_ms FROM step WHERE session_id = ?1 UNION ALL SELECT end_ms FROM step WHERE session_id = ?1
      UNION ALL SELECT at_ms FROM usage WHERE session_id = ?1 UNION ALL SELECT at_ms FROM compaction WHERE session_id = ?1`)
    .all(sid) as Array<{ t: number | null }>).flatMap((r) => (r.t === null ? [] : [r.t]));

  // 8. How the latest turn ended.
  const last = db.prepare('SELECT interrupted, turn_ended FROM prompt WHERE session_id = ? ORDER BY seq DESC LIMIT 1').get(sid) as
    { interrupted: number; turn_ended: number } | undefined;
  const lastTurn = last === undefined ? null : last.interrupted ? 'interrupted' : last.turn_ended ? 'ended' : 'open';

  run(`UPDATE session SET context_tokens = ?, context_window = ?, context_window_source = ?, api_value_usd = ?, unpriced_models = ?,
         context_model = ?, active_ms = ?, last_turn = ? WHERE id = ?`,
    ctx?.context_tokens ?? null, window, windowSource, api.usd, api.unpriced.length ? api.unpriced.join(',') : null,
    contextModel, activeMs(times), lastTurn, sid);

  // 9. A session with no title takes its first prompt's first line.
  run(`UPDATE session SET title = (SELECT substr(first_line, 1, 80) FROM prompt WHERE session_id = ?1 ORDER BY seq LIMIT 1), title_source = 'prompt'
       WHERE id = ?1 AND (title IS NULL OR title_source = 'prompt') AND EXISTS (SELECT 1 FROM prompt WHERE session_id = ?1)`, sid);
}
