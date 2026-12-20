import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 2026-12-01T10:00:00Z — start of the synthetic Claude session. */
export const T = 1796119200000;
/** 2026-12-02T09:00:00Z — start of the synthetic Codex session. */
export const B = 1796202000000;
export const CLAUDE_SID = 'claude:11111111-1111-4111-8111-111111111111';
export const CODEX_SID = 'codex:019a0000-0000-7000-8000-000000000001';
export const CHILD = '019a0000-0000-7000-8000-000000000002';

export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'synthetic');

import type { Tables } from '../src/metrics/tables.js';

/** The only price and context tables used in tests (plan: Fixture facts). */
export const testTables: Tables = {
  prices: {
    'claude-test-1': { input: 5, output: 25, cacheRead: 0.5, cacheWrite5m: 6.25, cacheWrite1h: 10 },
    'claude-test-haiku': { input: 1, output: 5, cacheRead: 0.1, cacheWrite5m: 1.25, cacheWrite1h: 2 },
    'gpt-test-1': { input: 1, output: 10, cacheRead: 0.1, cacheWrite5m: 1, cacheWrite1h: 1 },
  },
  context: {
    'claude-test-1': 200000,
    'claude-test-haiku': 200000,
  },
};

import { readFileSync } from 'node:fs';

/** Absolute path of a file under test/fixtures/synthetic/. */
export function fixture(rel: string): string {
  return path.join(FIXTURES, ...rel.split('/'));
}

/** The lines of a fixture file (no trailing empty line). */
export function fixtureLines(rel: string): string[] {
  const lines = readFileSync(fixture(rel), 'utf8').split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}
