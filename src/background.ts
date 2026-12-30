import path from 'node:path';
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs';
import type { Config } from './config.js';

export interface Running { port: number; pid: number; url: string }

/** The agentdash that runs with this data folder, or null. The answer to our own token proves that it is ours. */
export async function running(dir: string): Promise<Running | null> {
  try {
    const { port, pid } = JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8')) as { port: number; pid: number };
    const { token } = JSON.parse(readFileSync(path.join(dir, 'config.json'), 'utf8')) as Config;
    if (!Number.isInteger(pid) || pid <= 0) return null;
    const r = await fetch(`http://127.0.0.1:${port}/api/running`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(3000) });
    const body = (await r.json()) as { pid?: number };
    return r.ok && body.pid === pid ? { port, pid, url: `http://127.0.0.1:${port}/?token=${token}` } : null;
  } catch {
    return null;
  }
}

/** Starts agentdash on its own, without a window. What goes wrong is written to background.log in the data folder. */
export function startAlone(dir: string, env: NodeJS.ProcessEnv, bin: string, args: string[], spawnFn: typeof spawn = spawn): void {
  mkdirSync(dir, { recursive: true });
  const log = openSync(path.join(dir, 'background.log'), 'w', 0o600);
  try {
    const child = spawnFn(process.execPath, [bin, 'start', '--no-open', ...args], { detached: true, windowsHide: true, stdio: ['ignore', 'ignore', log], env, cwd: dir });
    child.on('error', () => {});
    child.unref();
  } finally {
    closeSync(log);
  }
}

/** Waits until it answers. The server comes first, so this does not wait for the logs to be read. */
export async function untilRunning(dir: string, ms = 15_000): Promise<Running | null> {
  for (const end = Date.now() + ms; Date.now() < end;) {
    const r = await running(dir);
    if (r) return r;
    await new Promise((ok) => setTimeout(ok, 200));
  }
  return null;
}

export async function stopRunning(dir: string): Promise<Running | null> {
  const r = await running(dir);
  if (!r) return null;
  process.kill(r.pid, 'SIGTERM');
  for (let i = 0; i < 50 && (await running(dir)); i++) await new Promise((ok) => setTimeout(ok, 100));
  // Windows ends a program without telling it, so it cannot tidy up by itself.
  try { if ((JSON.parse(readFileSync(path.join(dir, 'run.json'), 'utf8')) as Running).pid === r.pid) rmSync(path.join(dir, 'run.json')); } catch { /* already gone */ }
  return r;
}
