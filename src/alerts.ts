/** From where on something is worth an alert. Null turns that alert off. */
export interface AlertLimits {
  /** Minutes without a sign of life from an agent that should be working. */
  stuckMinutes: number | null;
  /** How often in a row the same command failed. */
  failures: number | null;
  /** How full the context of a conversation is. */
  contextPct: number | null;
  /** How much of a quota window is used. Also covers a limit that comes before the reset. */
  quotaPct: number | null;
}

export const ALERT_DEFAULTS: AlertLimits = { stuckMinutes: 15, failures: 3, contextPct: 80, quotaPct: 90 };
/** The lowest and highest limit that makes sense. */
export const ALERT_RANGES: Record<keyof AlertLimits, [number, number]> = { stuckMinutes: [2, 240], failures: [2, 10], contextPct: [30, 99], quotaPct: [10, 99] };
const RULES = Object.keys(ALERT_DEFAULTS) as Array<keyof AlertLimits>;

const fits = (rule: keyof AlertLimits, v: unknown): v is number | null =>
  v === null || (Number.isInteger(v) && (v as number) >= ALERT_RANGES[rule][0] && (v as number) <= ALERT_RANGES[rule][1]);

/** Limits from a file: whatever is missing or out of range is as if it was never set. */
export function readLimits(raw: unknown): AlertLimits {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(RULES.map((k) => [k, fits(k, r[k]) ? r[k] : ALERT_DEFAULTS[k]])) as unknown as AlertLimits;
}

/** What to change, from a request; null when any of it is not a limit. */
export function parseLimits(raw: unknown): Partial<AlertLimits> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const all = Object.entries(raw);
  return all.length > 0 && all.every(([k, v]) => RULES.includes(k as keyof AlertLimits) && fits(k as keyof AlertLimits, v)) ? (raw as Partial<AlertLimits>) : null;
}
