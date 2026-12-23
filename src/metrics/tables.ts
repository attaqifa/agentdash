import path from 'node:path';
import { readFileSync } from 'node:fs';

/** USD per million tokens. */
export interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  /** Where the numbers come from, and the day they were checked. */
  source?: string;
  checked?: string;
}

export interface Tables {
  prices: Record<string, Price>;
  context: Record<string, number>;
}

/** Bundled list prices (USD per million tokens). Filled from published price pages. */
export const PRICES: Record<string, Price> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite5m: 10, cacheWrite1h: 16, source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-23' },
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8, source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-23' },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4, source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-23' },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8, source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-20' },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 4, source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-20' },
  // Haiku 5.5 is priced by prompt length; these are the prompts-up-to-100k prices.
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite5m: 0.125, cacheWrite1h: 0.2, source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-12-20' },
  // Short-context (up to 272k input) prices; OpenAI's 30-minute and 12-hour cache writes fill the 5m and 1h slots.
  'gpt-6.2-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 5, source: 'https://developers.openai.com/api/docs/models/gpt-6.2-sol', checked: '2026-12-20' },
  // Cache writes are not priced on OpenAI's pages for these; the slots follow gpt-6.2-sol's ratio to input (Codex logs record none).
  'gpt-6.1-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite5m: 2.5, cacheWrite1h: 5, source: 'https://openai.com/index/introducing-gpt-6-1-sol/', checked: '2026-12-22' },
  'gpt-6.2-astra': { input: 8, output: 40, cacheRead: 0.4, cacheWrite5m: 10, cacheWrite1h: 20, source: 'https://developers.openai.com/api/docs/models/gpt-6.2-astra', checked: '2026-12-22' },
};

/** Bundled context window sizes, in tokens. */
export const CONTEXT: Record<string, number> = {
  // https://platform.claude.com/docs/en/models/overview (checked 2026-12-20)
  'claude-fable-5-2': 1_000_000,
  'claude-opus-5-6': 1_000_000,
  'claude-sonnet-5-6': 1_000_000,
  'claude-opus-5-5': 1_000_000,
  'claude-sonnet-5-5': 1_000_000,
  'claude-haiku-5-5': 1_000_000,
  // https://developers.openai.com/api/docs/models/gpt-6.2-sol (checked 2026-12-20)
  'gpt-6.2-sol': 1_050_000,
};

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
