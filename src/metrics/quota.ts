import type { QuotaWindow } from '../model/types.js';

export const WINDOW_MS: Record<QuotaWindow, number> = { five_hour: 18_000_000, seven_day: 604_800_000 };

export interface QuotaReading {
  at: number;
  pct: number;
  resetsAt: number;
}

export interface UsagePoint {
  key: string;
  group: string;
  at: number;
  tokens: number;
}

/** Sources round the same reset time differently. */
const sameReset = (a: QuotaReading, b: QuotaReading) => Math.abs(a.resetsAt - b.resetsAt) <= 60_000;

export function elapsedFraction(resetsAt: number, window: QuotaWindow, now: number): number {
  const start = resetsAt - WINDOW_MS[window];
  const f = (now - start) / WINDOW_MS[window];
  return Math.min(1, Math.max(0, f));
}

/** When the limit is hit at the last 30 minutes' rate, or null if not before the reset. */
export function projectLimit(readings: QuotaReading[], now: number): number | null {
  if (readings.length === 0) return null;
  const newest = readings.reduce((a, b) => (b.at > a.at ? b : a));
  const rs = readings
    .filter((r) => r.at >= now - 1_800_000 && r.at <= now && sameReset(r, newest))
    .sort((a, b) => a.at - b.at);
  if (rs.length < 2) return null;
  const first = rs[0]!;
  const last = rs[rs.length - 1]!;
  const dp = last.pct - first.pct;
  const dt = last.at - first.at;
  if (dt <= 0 || dp <= 0) return null;
  const hitsAt = last.at + ((100 - last.pct) * dt) / dp;
  return hitsAt < last.resetsAt ? hitsAt : null;
}

/** Splits each increase in used percent across the usage inside its interval, by token share. */
export function attributeQuota(
  readings: QuotaReading[],
  usage: UsagePoint[],
  window: QuotaWindow,
): { byKey: Map<string, { pct: number; splitAcross: number }>; unattributed: number } {
  const rs = [...readings].sort((a, b) => a.at - b.at);
  const byKey = new Map<string, { pct: number; splitAcross: number }>();
  let unattributed = 0;
  for (let i = 1; i < rs.length; i++) {
    const r1 = rs[i - 1]!;
    const r2 = rs[i]!;
    const sameWindow = sameReset(r1, r2);
    const d = Math.max(0, sameWindow ? r2.pct - r1.pct : r2.pct);
    const lo = Math.max(r1.at, r2.resetsAt - WINDOW_MS[window]);
    const inside = usage.filter((u) => u.at > lo && u.at <= r2.at && u.tokens > 0);
    const total = inside.reduce((s, u) => s + u.tokens, 0);
    if (total === 0) {
      if (d > 0) unattributed += d;
      continue;
    }
    const perKey = new Map<string, number>();
    for (const u of inside) perKey.set(u.key, (perKey.get(u.key) ?? 0) + u.tokens);
    const groups = new Set(inside.map((u) => u.group)).size;
    for (const [key, tokens] of perKey) {
      const prev = byKey.get(key) ?? { pct: 0, splitAcross: 0 };
      byKey.set(key, { pct: prev.pct + (d * tokens) / total, splitAcross: Math.max(prev.splitAcross, groups) });
    }
  }
  return { byKey, unattributed };
}

export function hasReadingNear(readings: QuotaReading[], t: number, toleranceMs = 300_000): boolean {
  return readings.some((r) => Math.abs(r.at - t) <= toleranceMs);
}
