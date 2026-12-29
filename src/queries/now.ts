import type { Db } from '../db/db.js';
import type { Harness } from '../model/types.js';
import type { Tables } from '../metrics/tables.js';
import { ALERT_DEFAULTS, type AlertLimits } from '../alerts.js';
import type { StatusKind } from '../live/types.js';
import { quotaStrip } from './quota.js';
import { sessionRows, type SessionRow, type StatusOf } from './session.js';

export type NeedKind = 'permission' | 'input' | 'your_turn' | 'crashed' | 'stuck' | 'repeated_failure' | 'context_high' | 'quota_high' | 'quota_projected';
export interface NeedsYou { kind: NeedKind; sessionId?: string; harness: Harness; sinceMs: number; detail: string | null; /** For a quota: how much is used. */ usedPct?: number }
export interface NowView { needsYou: NeedsYou[]; active: SessionRow[]; recent: SessionRow[] }

const NEEDS: NeedKind[] = ['permission', 'input', 'your_turn', 'crashed', 'stuck', 'repeated_failure', 'context_high', 'quota_high', 'quota_projected'];
const ACTIVE: StatusKind[] = ['permission', 'input', 'running', 'your_turn', 'idle'];

/** What blocks an agent waits longest first; the rest is newest first. */
const byTime = (kind: string, a: number, b: number) => (kind === 'permission' || kind === 'input' ? a - b : b - a);

/** The newest command in the session whose last runs all failed. */
function repeatedFailure(db: Db, id: string, times: number): { command: string; at: number } | null {
  const r = db.prepare(`SELECT command, max(end_ms) AS at FROM (
        SELECT command, end_ms, result, row_number() OVER (PARTITION BY command ORDER BY start_ms DESC, end_ms DESC) AS n
        FROM step WHERE session_id = ? AND command IS NOT NULL AND end_ms IS NOT NULL)
      WHERE n <= ? GROUP BY command HAVING count(*) = ? AND sum(result = 'failed') = ? ORDER BY at DESC LIMIT 1`)
    .get(id, times, times, times) as { command: string; at: number } | undefined;
  return r ?? null;
}

/** What runs now, what ended today, and what waits for the user. */
export function nowView(db: Db, now: number, _tables: Tables, statusOf: StatusOf, limits: AlertLimits = ALERT_DEFAULTS): NowView {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const today = day.getTime();
  const ids = (db.prepare(`SELECT id FROM session WHERE last_event_ms >= ?
      OR id IN (SELECT session_id FROM live_signal WHERE state <> 'ended' OR since_ms >= ?)`).all(today, today) as Array<{ id: string }>).map((r) => r.id);
  // Building a row costs far more than its status, and sessions without a clean end stay in live_signal.
  const status = new Map(ids.map((id) => [id, statusOf(id)]));
  const shown = ids.filter((id) => {
    const s = status.get(id);
    return s && (ACTIVE.includes(s.kind) || s.sinceMs >= today);
  });
  const rows = sessionRows(db, shown, (id) => status.get(id) ?? null);
  const kindOf = (s: SessionRow) => s.status!.kind;
  const active = rows.filter((s) => ACTIVE.includes(kindOf(s)))
    .sort((a, b) => ACTIVE.indexOf(kindOf(a)) - ACTIVE.indexOf(kindOf(b)) || byTime(kindOf(a), a.status!.sinceMs, b.status!.sinceMs));
  const recent = rows.filter((s) => !ACTIVE.includes(kindOf(s)))
    .sort((a, b) => b.status!.sinceMs - a.status!.sinceMs);

  const needs: NeedsYou[] = [];
  for (const s of [...active, ...recent]) {
    const { kind, sinceMs, detail } = s.status!;
    const base = { sessionId: s.id, harness: s.harness };
    if (kind === 'permission' || kind === 'input' || kind === 'your_turn' || kind === 'crashed') needs.push({ kind, ...base, sinceMs, detail });
  }
  for (const s of active) {
    const base = { sessionId: s.id, harness: s.harness };
    const { kind, sinceMs, detail } = s.status!;
    const lastSign = Math.max(s.lastEventMs ?? 0, sinceMs);
    if (limits.stuckMinutes !== null && (kind === 'running' || kind === 'idle') && now - lastSign >= limits.stuckMinutes * 60_000) {
      needs.push({ kind: 'stuck', ...base, sinceMs: lastSign, detail });
    }
    const failed = limits.failures === null ? null : repeatedFailure(db, s.id, limits.failures);
    if (failed) needs.push({ kind: 'repeated_failure', ...base, sinceMs: failed.at, detail: failed.command });
    if (limits.contextPct !== null && s.contextFill !== null && s.contextFill * 100 >= limits.contextPct) {
      needs.push({ kind: 'context_high', ...base, sinceMs: s.lastEventMs ?? s.status!.sinceMs, detail: `${Math.round(s.contextFill * 100)}%` });
    }
  }
  for (const h of limits.quotaPct === null ? [] : quotaStrip(db, now)) {
    for (const [window, state] of Object.entries(h.windows)) {
      if (state?.projection) needs.push({ kind: 'quota_projected', harness: h.harness, sinceMs: state.observedAt, detail: window });
      else if (state?.usedPct != null && state.usedPct >= limits.quotaPct!) needs.push({ kind: 'quota_high', harness: h.harness, sinceMs: state.observedAt, detail: window, usedPct: state.usedPct });
    }
  }
  needs.sort((a, b) => NEEDS.indexOf(a.kind) - NEEDS.indexOf(b.kind) || byTime(a.kind, a.sinceMs, b.sinceMs));
  return { needsYou: needs, active, recent };
}
