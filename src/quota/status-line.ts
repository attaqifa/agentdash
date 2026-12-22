import type { Db } from '../db/db.js';
import type { QuotaWindow } from '../model/types.js';

interface Reading { usedPct: number; resetsAt: number }

/** What the status line script sends. */
export interface StatusLineEvent { v: 1; kind: 'statusline'; at: number; sessionId: string; fiveHour?: Reading; sevenDay?: Reading }

const REPEAT_MS = 5 * 60_000;

function reading(v: unknown): Reading | null {
  const r = v as Partial<Reading> | null | undefined;
  return typeof r?.usedPct === 'number' && typeof r.resetsAt === 'number' && Number.isFinite(r.usedPct) && Number.isFinite(r.resetsAt)
    ? { usedPct: r.usedPct, resetsAt: Math.round(r.resetsAt) } : null;
}

/** Checks a reading that came from outside. Null when it is not one of ours. */
export function parseStatusLine(raw: unknown, now: number): StatusLineEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || r.kind !== 'statusline' || typeof r.sessionId !== 'string' || r.sessionId === '' || r.sessionId.length > 200) return null;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || r.at <= 0) return null;
  const five = reading(r.fiveHour);
  const seven = reading(r.sevenDay);
  if (!five && !seven) return null;
  return { v: 1, kind: 'statusline', at: Math.min(Math.round(r.at), now), sessionId: r.sessionId,
    ...(five ? { fiveHour: five } : {}), ...(seven ? { sevenDay: seven } : {}) };
}

/** Stores the reading, unless the last one said the same less than 5 minutes ago. True when something was stored. */
export function storeStatusLine(db: Db, e: StatusLineEvent): boolean {
  let stored = false;
  const put = (window: QuotaWindow, r: Reading | undefined) => {
    if (!r) return;
    const last = db.prepare(`SELECT used_pct, resets_at_ms, observed_ms FROM quota_snapshot
        WHERE harness = 'claude' AND window = ? AND source = 'status_line' AND observed_ms <= ? ORDER BY observed_ms DESC LIMIT 1`)
      .get(window, e.at) as { used_pct: number; resets_at_ms: number; observed_ms: number } | undefined;
    if (last && last.used_pct === r.usedPct && last.resets_at_ms === r.resetsAt && e.at - last.observed_ms < REPEAT_MS) return;
    const done = db.prepare(`INSERT OR IGNORE INTO quota_snapshot (harness, window, used_pct, resets_at_ms, observed_ms, source, session_id)
        VALUES ('claude', ?, ?, ?, ?, 'status_line', ?)`).run(window, r.usedPct, r.resetsAt, e.at, `claude:${e.sessionId}`);
    if (Number(done.changes) > 0) stored = true;
  };
  put('five_hour', e.fiveHour);
  put('seven_day', e.sevenDay);
  return stored;
}
