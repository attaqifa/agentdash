import type { Db } from '../db/db.js';

/** Steps that only serve the harness itself (plans, tool lookups). They say nothing about the work. */
const HOUSEKEEPING = /^(?:ToolSearch|TodoWrite|Task(?:Create|Update|List|Get|Stop|Output)|SubagentHandback|update_running_summary|clock\.sleep)$|__(?:update_plan|wrap_up|mark_chapter|update_progress_checklist)$/;

export const isHousekeeping = (tool: string | null): boolean => tool !== null && HOUSEKEEPING.test(tool);

/**
 * The course of a session as one letter per phase: r read, e edit, c command, t test, o other tool, s subagent.
 * A capital C or T failed. Steps of one kind in a row are one phase, except commands and tests.
 */
export function sessionShape(db: Db, sessionId: string): string {
  const rows = db.prepare(`SELECT type, tool, is_test, result FROM step WHERE session_id = ? AND COALESCE(agent_key, '') = '' ORDER BY start_ms, key`)
    .all(sessionId) as Array<{ type: string; tool: string | null; is_test: number; result: string | null }>;
  let out = '';
  for (const r of rows) {
    if (isHousekeeping(r.tool)) continue;
    if (r.is_test === 1 || r.type === 'command') {
      const c = r.is_test === 1 ? 't' : 'c';
      out += r.result === 'failed' ? c.toUpperCase() : c;
      continue;
    }
    const c = r.type === 'read' ? 'r' : r.type === 'edit' ? 'e' : r.type === 'subagent' ? 's' : 'o';
    if (!out.endsWith(c)) out += c;
  }
  return out;
}
