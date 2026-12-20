import { it, expect } from 'vitest';
import { runCli } from '../src/cli.js';
import { packageVersion } from '../src/config.js';

it('prints the package version', async () => {
  const out: string[] = [];
  const code = await runCli(['--version'], { out: (s) => out.push(s), err: () => {}, env: {} });
  expect(code).toBe(0);
  expect(out.join('')).toContain(packageVersion());
});
it('rejects an unknown command with exit code 2 and names it', async () => {
  const err: string[] = [];
  expect(await runCli(['frobnicate'], { out: () => {}, err: (s) => err.push(s), env: {} })).toBe(2);
  expect(err.join('')).toContain('frobnicate');
});
