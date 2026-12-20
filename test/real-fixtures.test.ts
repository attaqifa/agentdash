import { it, expect } from 'vitest';
import { openDb } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { bundledTables } from '../src/metrics/tables.js';
import { fixture } from './helpers.js';

it('parses the anonymized real logs with nothing skipped', async () => {
  const db = openDb(':memory:');
  const eng = new Engine({ db, adapters: [createClaudeAdapter(fixture('../real/claude')), createCodexAdapter(fixture('../real/codex'))], tables: bundledTables() });
  await eng.syncAll();
  for (const h of eng.health()) expect(h.linesSkipped).toBe(0);
  expect((db.prepare('SELECT count(*) AS n FROM session').get() as any).n).toBe(2);
  const s = (id: string) => db.prepare('SELECT * FROM session WHERE id = ?').get(id);
  expect(s('claude:51089f1c-9314-435d-492f-ecb08d9ee1b6')).toMatchObject({
    model: 'claude-opus-5-5', last_turn: 'ended', prompts: 2, steps: 10, steps_command: 2, steps_subagent: 1, steps_other: 7, commands: 2,
    tok_input: 22, tok_output: 6952, tok_cache_read: 492970, tok_cache_write_5m: 33775, tok_cache_write_1h: 26784,
    lines_added: 0, lines_removed: 0, context_tokens: 83224, context_window: 1000000, context_window_source: 'table',
  });
  expect(s('codex:91a85ed5-6f0d-f30b-3de0-6287328a3cb2')).toMatchObject({
    model: 'gpt-6.2-sol', last_turn: 'interrupted', prompts: 1, steps: 13, steps_command: 9, steps_other: 4, steps_failed: 1, commands: 9, commands_failed: 1,
    tok_input: 37595, tok_output: 931, tok_cache_read: 121344, lines_added: 0, lines_removed: 0, context_tokens: 52762, context_window: 475000,
  });
  expect((s('claude:51089f1c-9314-435d-492f-ecb08d9ee1b6') as any).api_value_usd).toBeCloseTo(0.361609585, 6);
  expect((s('codex:91a85ed5-6f0d-f30b-3de0-6287328a3cb2') as any).api_value_usd).toBeCloseTo(0.0966344, 6);
  db.close();
});
