import path from 'node:path';
import { readFileSync } from 'node:fs';

/** USD per million tokens. */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface Tables {
  prices: Record<string, Price>;
  context: Record<string, number>;
}

/** Bundled list prices (USD per million tokens). Filled from published price pages. */
export const PRICES: Record<string, Price> = {};

/** Bundled context window sizes, in tokens. */
export const CONTEXT: Record<string, number> = {};

/** Exact key first; otherwise the longest key k where model starts with `k-` (dated ids). */
export function lookup<T>(table: Record<string, T>, model: string): T | undefined {
  if (Object.hasOwn(table, model)) return table[model];
  let best: string | undefined;
  for (const k of Object.keys(table)) {
    if (model.startsWith(k + '-') && (best === undefined || k.length > best.length)) best = k;
  }
  return best === undefined ? undefined : table[best];
}

function readOverride<T>(file: string, valid: (v: unknown) => v is T): Record<string, T> {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
  const out: Record<string, T> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) if (valid(v)) out[k] = v;
  }
  return out;
}

function isPrice(v: unknown): v is Price {
  if (!v || typeof v !== 'object') return false;
  const p = v as Record<string, unknown>;
  return ['input', 'output', 'cacheRead', 'cacheWrite5m', 'cacheWrite1h'].every((k) => typeof p[k] === 'number');
}

function isSize(v: unknown): v is number {
  return typeof v === 'number' && v > 0;
}

/** The bundled tables, with per-model overrides from <dataDir>/prices.json and context.json. */
export function bundledTables(dataDir?: string): Tables {
  const prices = { ...PRICES };
  const context = { ...CONTEXT };
  if (dataDir) {
    Object.assign(prices, readOverride(path.join(dataDir, 'prices.json'), isPrice));
    Object.assign(context, readOverride(path.join(dataDir, 'context.json'), isSize));
  }
  return { prices, context };
}
