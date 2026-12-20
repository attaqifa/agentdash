import { lookup, type Price } from './tables.js';

export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export function totalTokens(t: TokenCounts): number {
  return t.input + t.output + t.cacheRead + t.cacheWrite5m + t.cacheWrite1h;
}

/** List-price value of the tokens. Null (never 0, never a guess) when any row with tokens is unpriced. */
export function apiValueUsd(
  rows: Array<TokenCounts & { model: string }>,
  prices: Record<string, Price>,
): { usd: number | null; unpriced: string[] } {
  let micro = 0;
  const unpriced = new Set<string>();
  for (const r of rows) {
    if (totalTokens(r) === 0) continue;
    const p = lookup(prices, r.model);
    if (!p) {
      unpriced.add(r.model);
      continue;
    }
    micro +=
      r.input * p.input +
      r.output * p.output +
      r.cacheRead * p.cacheRead +
      r.cacheWrite5m * p.cacheWrite5m +
      r.cacheWrite1h * p.cacheWrite1h;
  }
  if (unpriced.size > 0) return { usd: null, unpriced: [...unpriced].sort() };
  return { usd: micro / 1_000_000, unpriced: [] };
}

/** Sum of gaps of maxGapMs or less between distinct event times. */
export function activeMs(times: number[], maxGapMs = 300_000): number {
  const ts = [...new Set(times)].sort((a, b) => a - b);
  let sum = 0;
  for (let i = 1; i < ts.length; i++) {
    const gap = ts[i]! - ts[i - 1]!;
    if (gap <= maxGapMs) sum += gap;
  }
  return sum;
}
