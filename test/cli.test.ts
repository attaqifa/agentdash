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

it('anonymizes a file through the anonymize command', async () => {
  const { mkdtemp, writeFile, readFile } = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  const inp = path.join(dir, 'in.jsonl');
  const outp = path.join(dir, 'out.jsonl');
  await writeFile(inp, '{"message":{"content":"secret words"}}\n');
  const out: string[] = [];
  expect(await runCli(['anonymize', inp, outp], { out: (s) => out.push(s), err: () => {}, env: {} })).toBe(0);
  expect(out.join('')).toBe(`anonymized 1 lines to ${outp}\n`);
  expect(await readFile(outp, 'utf8')).not.toContain('secret');
});
it('asks for both paths when anonymize is missing one', async () => {
  const err: string[] = [];
  expect(await runCli(['anonymize', 'only-one'], { out: () => {}, err: (s) => err.push(s), env: {} })).toBe(2);
  expect(err.join('')).toContain('anonymize <in> <out>');
});
