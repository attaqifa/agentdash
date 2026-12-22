import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import * as nodeModule from 'node:module';
import os from 'node:os';
import path from 'node:path';

const strip = (nodeModule as unknown as { stripTypeScriptTypes(s: string): string }).stripTypeScriptTypes;

/** A data folder with one runner installed alone in bin/, the way setup installs it. */
export function installRunner(name: 'hook' | 'statusline', config: { port: number; token: string } | null = null): { dir: string; script: string; spool: () => string[] } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ad run ')); // a space in the path, on purpose
  mkdirSync(path.join(dir, 'bin'));
  const script = path.join(dir, 'bin', `${name}.mjs`);
  writeFileSync(script, strip(readFileSync(path.join(import.meta.dirname, '..', 'src', 'runners', `${name}.ts`), 'utf8')));
  if (config) writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
  const spoolDir = path.join(dir, 'spool');
  return {
    dir, script,
    spool: () => { try { return readdirSync(spoolDir).map((n) => readFileSync(path.join(spoolDir, n), 'utf8')); } catch { return []; } },
  };
}

export function runScript(script: string, args: string[], stdin: string, o: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<{ code: number | null; out: string; err: string; ms: number }> {
  return new Promise((resolve) => {
    const t = Date.now();
    const p = spawn(process.execPath, [script, ...args], { stdio: 'pipe', ...o });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.stdin.on('error', () => {});
    p.on('close', (code) => resolve({ code, out, err, ms: Date.now() - t }));
    p.stdin.end(stdin);
  });
}
