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

import type { Db } from '../src/db/db.js';
import { tx } from '../src/db/db.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { applyEvents } from '../src/ingest/builder.js';
import { rollupSession } from '../src/ingest/rollup.js';

/** Parses the four fixture files with their adapters and builds the index from them. */
export function ingestFixtures(db: Db, order: 'forward' | 'reverse' = 'forward'): void {
  const adapters = [createClaudeAdapter(fixture('claude')), createCodexAdapter(fixture('codex'))];
  let files = adapters.flatMap((a) => a.listFiles().map((f) => ({ a, f })));
  if (order === 'reverse') files = files.reverse();
  const touched = new Set<string>();
  for (const { a, f } of files) {
    const parser = a.createParser(f, null);
    const lines = readFileSync(f.path, 'utf8').split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    const events = lines.flatMap((l, i) => parser.parse(l.replace(/\r$/, ''), i + 1));
    tx(db, () => applyEvents(db, f, events)).forEach((id) => touched.add(id));
  }
  for (const id of touched) rollupSession(db, id, testTables);
}

/** Copies the synthetic harness homes to a fresh temp dir, so tests can change them. */
export async function copyFixtures(): Promise<{ claude: string; codex: string }> {
  const { mkdtemp, cp } = await import('node:fs/promises');
  const os = await import('node:os');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-fx-'));
  const claude = path.join(dir, 'claude');
  const codex = path.join(dir, 'codex');
  await cp(fixture('claude'), claude, { recursive: true });
  await cp(fixture('codex'), codex, { recursive: true });
  return { claude, codex };
}
