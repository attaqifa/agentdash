import { it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { dataDir, loadOrCreateConfig, DEFAULT_PORT } from '../src/config.js';

it('uses AGENTDASH_HOME when set, else ~/.agentdash', () => {
  expect(dataDir({ AGENTDASH_HOME: '/x/y' })).toBe(path.resolve('/x/y'));
  expect(dataDir({})).toBe(path.join(os.homedir(), '.agentdash'));
});
it('creates config once and keeps port and token', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const a = await loadOrCreateConfig(dir, async () => true);
  expect(a.port).toBe(DEFAULT_PORT);
  expect(a.token).toMatch(/^[0-9a-f]{64}$/);
  const b = await loadOrCreateConfig(dir, async () => false); // busy now, but already saved
  expect(b).toEqual(a);
});
it('falls back to a free OS port when the default is busy', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const c = await loadOrCreateConfig(dir, async (p) => p !== DEFAULT_PORT);
  expect(c.port).not.toBe(DEFAULT_PORT);
  expect(c.port).toBeGreaterThan(0);
});
