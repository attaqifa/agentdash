import type { Db } from '../db/db.js';
import type { Harness, QuotaWindow } from '../model/types.js';
import { notCopied } from './forks.js';
import { measured, type Measured } from '../model/provenance.js';
import { attributeQuota, elapsedFraction, hasReadingNear, projectLimit, WINDOW_MS, type QuotaReading, type UsagePoint } from '../metrics/quota.js';

export const MEASURED_SOURCES = ['usage_report', 'status_line', 'usage_endpoint', 'token_count'];
const HARNESSES: Harness[] = ['claude', 'codex'];
const WINDOWS: QuotaWindow[] = ['five_hour', 'seven_day'];
const STALE_MS = 30 * 60_000;

export interface WindowState {
  usedPct: number | null;
  resetsAt: number | null;
  observedAt: number;
  source: string;
  ageMs: number;
  stale: boolean;
  staleReason: 'old' | 'reset' | null;
  elapsedFraction: number | null;
  projection: { hitsAt: number } | null;
  limitHit: boolean;
  /** The window has reset, and the last thing known about it is that it was used up. */
  wasFull: boolean;
}

export type Share = Measured<number> & { splitAcross?: number };

interface Snap { used_pct: number | null; resets_at_ms: number | null; observed_ms: number; source: string; status: string | null }

function windowState(db: Db, harness: Harness, window: QuotaWindow, now: number): WindowState | null {
  const rows = db.prepare(`SELECT used_pct, resets_at_ms, observed_ms, source, status FROM quota_snapshot
      WHERE harness = ? AND window = ? AND observed_ms <= ? ORDER BY observed_ms, source`).all(harness, window, now) as unknown as Snap[];
  if (rows.length === 0) return null;
  const base = [...rows].reverse().find((r) => r.used_pct !== null && MEASURED_SOURCES.includes(r.source));
  const limits = [...rows].reverse().filter((r) =>
    (r.source === 'api_error' || (r.source === 'limit_notice' && r.status === 'rejected')) &&
    (base === undefined || r.observed_ms > base.observed_ms) && r.resets_at_ms !== null);
  const limit = limits.find((r) => r.resets_at_ms! > now);
  // A limit that has reset is still newer than the reading before it, unless the window of that reading goes on.
  const past = base?.resets_at_ms != null && base.resets_at_ms > now ? undefined : limits[0];
  const shown = limit ?? past ?? base;
  if (shown === undefined) return null;
  const reset = limit === undefined && shown.resets_at_ms !== null && shown.resets_at_ms <= now;
  const ageMs = now - shown.observed_ms;
  const stale = ageMs > STALE_MS;
  let projection: { hitsAt: number } | null = null;
  if (!stale && !reset && !limit) {
    const readings: QuotaReading[] = rows
      .filter((r) => MEASURED_SOURCES.includes(r.source) && r.used_pct !== null && r.resets_at_ms !== null)
      .map((r) => ({ at: r.observed_ms, pct: r.used_pct!, resetsAt: r.resets_at_ms! }));
    const hitsAt = projectLimit(readings, now);
    projection = hitsAt === null ? null : { hitsAt };
  }
  return {
    usedPct: limit ? 100 : reset ? null : shown.used_pct,
    resetsAt: shown.resets_at_ms,
    observedAt: shown.observed_ms,
    source: shown.source,
    ageMs,
    stale,
    staleReason: reset ? 'reset' : stale ? 'old' : null,
    elapsedFraction: shown.resets_at_ms === null ? null : elapsedFraction(shown.resets_at_ms, window, now),
    projection,
    limitHit: limit !== undefined,
    wasFull: reset && (shown === past || (shown.used_pct ?? 0) >= 100),
  };
}

/** The current state of every harness's quota windows, as of now. */
export function quotaStrip(db: Db, now: number): Array<{ harness: Harness; windows: Record<QuotaWindow, WindowState | null> }> {
  return HARNESSES.map((harness) => ({
    harness,
    windows: { five_hour: windowState(db, harness, 'five_hour', now), seven_day: windowState(db, harness, 'seven_day', now) },
  }));
}

interface SessionSpan { harness: Harness; start_ms: number | null; last_event_ms: number | null }

function readingsFor(db: Db, harness: Harness, window: QuotaWindow): QuotaReading[] {
  const rows = db.prepare(`SELECT observed_ms AS at, used_pct AS pct, resets_at_ms AS resetsAt FROM quota_snapshot
      WHERE harness = ? AND window = ? AND used_pct IS NOT NULL AND resets_at_ms IS NOT NULL
      AND source IN (${MEASURED_SOURCES.map(() => '?').join(', ')}) ORDER BY observed_ms`).all(harness, window, ...MEASURED_SOURCES);
  return rows as unknown as QuotaReading[];
}

/** Readings and usage for a session's span, or null when the share cannot be computed. */
function inputs(db: Db, sessionId: string, window: QuotaWindow): { s: SessionSpan; readings: QuotaReading[]; usage: Array<UsagePoint & { sessionId: string; seq: number | null }> } | null {
  const s = db.prepare('SELECT harness, start_ms, last_event_ms FROM session WHERE id = ?').get(sessionId) as SessionSpan | undefined;
  if (!s || s.start_ms === null || s.last_event_ms === null) return null;
  const readings = readingsFor(db, s.harness, window);
  if (s.harness === 'claude' && !(hasReadingNear(readings, s.start_ms) && hasReadingNear(readings, s.last_event_ms))) return null;
  const rows = db.prepare(`SELECT u.session_id AS sessionId, u.prompt_seq AS seq, u.at_ms AS at,
        u.input + u.output + u.cache_read + u.cache_write_5m + u.cache_write_1h AS tokens
      FROM usage u JOIN session s ON s.id = u.session_id
      WHERE s.harness = ? AND u.at_ms BETWEEN ? AND ? AND ${notCopied('usage', 'u')} ORDER BY u.at_ms, u.session_id, u.key`)
    .all(s.harness, s.start_ms - 3_600_000, s.last_event_ms) as Array<{ sessionId: string; seq: number | null; at: number; tokens: number }>;
  return { s, readings, usage: rows.map((r) => ({ ...r, key: r.sessionId, group: r.sessionId })) };
}

/** The session's share of the change in used percent of one quota window. */
export function quotaShare(db: Db, sessionId: string, window: QuotaWindow): Share {
  const inp = inputs(db, sessionId, window);
  const harness = (db.prepare('SELECT harness FROM session WHERE id = ?').get(sessionId) as { harness: Harness } | undefined)?.harness ?? 'codex';
  if (!inp) return measured<number>('quotaShare', harness, null);
  const got = attributeQuota(inp.readings, inp.usage, window).byKey.get(sessionId);
  if (!got) return measured<number>('quotaShare', harness, null);
  return { ...measured('quotaShare', harness, got.pct), splitAcross: got.splitAcross };
}

/** Each prompt's share (by prompt seq) of the change in used percent of one quota window. */
export function promptQuotaShares(db: Db, sessionId: string, window: QuotaWindow): Map<number, Share> {
  const out = new Map<number, Share>();
  const harness = (db.prepare('SELECT harness FROM session WHERE id = ?').get(sessionId) as { harness: Harness } | undefined)?.harness;
  if (!harness) return out;
  const seqs = (db.prepare('SELECT seq FROM prompt WHERE session_id = ? AND seq IS NOT NULL ORDER BY seq').all(sessionId) as Array<{ seq: number }>).map((r) => r.seq);
  for (const seq of seqs) out.set(seq, measured<number>('quotaShare', harness, null));
  const inp = inputs(db, sessionId, window);
  if (!inp) return out;
  const usage = inp.usage.map((u) => ({ ...u, key: u.sessionId === sessionId ? `${sessionId}#${u.seq}` : u.sessionId }));
  const byKey = attributeQuota(inp.readings, usage, window).byKey;
  for (const seq of seqs) {
    const got = byKey.get(`${sessionId}#${seq}`);
    if (got) out.set(seq, { ...measured('quotaShare', harness, got.pct), splitAcross: got.splitAcross });
  }
  return out;
}

export interface QuotaUser { id: string; harness: Harness; title: string | null; project: string | null; pct: number }
export interface QuotaUse {
  harness: Harness;
  window: QuotaWindow;
  /** The sessions that used most of the window so far, largest first. */
  top: QuotaUser[];
  /** Points used by the other sessions here. */
  others: number;
  /** Points used while no session here was at work: on the web, or on another computer. */
  elsewhere: number;
}

const TOP_USERS = 3;

/** Which sessions used the quota windows that run now. An estimate: every rise is split by the tokens used during it. */
export function quotaUse(db: Db, now: number): QuotaUse[] {
  const out: QuotaUse[] = [];
  for (const { harness, windows } of quotaStrip(db, now)) {
    for (const window of WINDOWS) {
      const resetsAt = windows[window]?.resetsAt;
      if (windows[window]?.usedPct == null || resetsAt == null || resetsAt <= now) continue;
      const from = resetsAt - WINDOW_MS[window];
      // Percentages are rounded, so only the first reading of every new height counts: what was used before it led to it.
      const rises: QuotaReading[] = [{ at: from, pct: 0, resetsAt }];
      for (const r of readingsFor(db, harness, window)) {
        if (r.at > from && r.at <= now && Math.abs(r.resetsAt - resetsAt) <= 60_000 && r.pct > rises.at(-1)!.pct) rises.push({ ...r, resetsAt });
      }
      const usage = db.prepare(`SELECT u.session_id AS key, u.session_id AS "group", u.at_ms AS at,
            u.input + u.output + u.cache_read + u.cache_write_5m + u.cache_write_1h AS tokens
          FROM usage u JOIN session s ON s.id = u.session_id WHERE s.harness = ? AND u.at_ms > ? AND u.at_ms <= ? AND ${notCopied('usage', 'u')}`)
        .all(harness, from, now) as unknown as UsagePoint[];
      const { byKey, unattributed } = attributeQuota(rises, usage, window);
      const all = [...byKey].map(([id, v]) => ({ id, pct: v.pct })).sort((a, b) => b.pct - a.pct || (a.id < b.id ? -1 : 1));
      const about = db.prepare('SELECT title, project FROM session WHERE id = ?');
      const top = all.filter((x) => x.pct >= 0.5).slice(0, TOP_USERS);
      out.push({
        harness, window, elsewhere: unattributed, others: all.slice(top.length).reduce((n, x) => n + x.pct, 0),
        top: top.map((x) => ({ harness, ...x, ...(about.get(x.id) as { title: string | null; project: string | null }) })),
      });
    }
  }
  return out;
}

export { WINDOWS };
