import type { Db } from '../db/db.js';
import { getSignal } from '../live/signals.js';
import type { SessionStatus, SignalState } from '../live/types.js';
import { apiValueUsd, totalTokens, type TokenCounts } from '../metrics/basic.js';
import type { Tables } from '../metrics/tables.js';

/** Time the agent stood still until the user answered. `to` is null while it still waits. */
export interface Wait { kind: 'permission' | 'input'; from: number; to: number | null; detail: string | null }

export interface SessionMarks {
  waits: Wait[];
  compactions: Array<{ atMs: number; trigger: string | null; preTokens: number | null; postTokens: number | null }>;
  /** Used context of the main agent over time: [time, tokens]. */
  context: Array<[number, number]>;
  contextWindow: number | null;
  /** Running totals of every agent: [time, tokens, API value]. The value is null from the first model without a price. */
  totals: Array<[number, number, number | null]>;
}

/** Observed waits, oldest first. A request nobody saw answered has no length, so it is left out unless it is still open. */
export function waitsOf(db: Db, sessionId: string, now: number, status: SessionStatus | null): Wait[] {
  const events = db.prepare('SELECT at_ms AS at, state, detail FROM status_event WHERE session_id = ? ORDER BY at_ms, id').all(sessionId) as
    Array<{ at: number; state: SignalState; detail: string | null }>;
  const out: Wait[] = [];
  events.forEach((e, i) => {
    if (e.state !== 'permission' && e.state !== 'input') return;
    const to = events[i + 1]?.at ?? null;
    const last = out.at(-1);
    // The same request reported twice is one wait.
    if (last && last.kind === e.state && last.to === e.at && last.detail === e.detail) last.to = to;
    else out.push({ kind: e.state, from: e.at, to, detail: e.detail });
  });
  const open = out.at(-1);
  if (open?.to === null) {
    const waiting = status ? status.kind === open.kind : getSignal(db, sessionId)?.state === open.kind;
    if (!waiting || open.from > now) out.pop();
  }
  return out;
}

/** Everything the flow shows besides prompts and steps. */
export function sessionMarks(db: Db, id: string, tables: Tables, now: number, status: SessionStatus | null): SessionMarks {
  const compactions = db.prepare(`SELECT at_ms AS atMs, trigger, pre_tokens AS preTokens, post_tokens AS postTokens
      FROM compaction WHERE session_id = ? AND at_ms IS NOT NULL ORDER BY at_ms`).all(id) as unknown as SessionMarks['compactions'];
  const usage = db.prepare(`SELECT at_ms AS t, agent_key AS agent, context_tokens AS c, model, input, output, cache_read AS cacheRead,
        cache_write_5m AS cacheWrite5m, cache_write_1h AS cacheWrite1h
      FROM usage WHERE session_id = ? AND at_ms IS NOT NULL ORDER BY at_ms, key`).all(id) as unknown as
    Array<TokenCounts & { t: number; agent: string; c: number | null; model: string | null }>;
  const context: SessionMarks['context'] = [];
  const totals: SessionMarks['totals'] = [];
  let tokens = 0;
  let usd: number | null = 0;
  for (const u of usage) {
    if (u.agent === '' && u.c !== null && context.at(-1)?.[1] !== u.c) context.push([u.t, u.c]);
    const cost = apiValueUsd([{ ...u, model: u.model ?? '' }], tables.prices).usd;
    tokens += totalTokens(u);
    usd = usd === null || cost === null ? null : usd + cost;
    totals.push([u.t, tokens, usd]);
  }
  const w = db.prepare('SELECT context_window AS w FROM session WHERE id = ?').get(id) as { w: number | null } | undefined;
  return { waits: waitsOf(db, id, now, status), compactions, context, contextWindow: w?.w ?? null, totals };
}
