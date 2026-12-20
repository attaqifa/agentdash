import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

export const DEFAULT_PORT = 7451;

export interface Config {
  port: number;
  token: string;
}

/** agentdash's data folder: AGENTDASH_HOME, or ~/.agentdash when unset. */
export function dataDir(env: NodeJS.ProcessEnv): string {
  const home = env.AGENTDASH_HOME;
  if (home && home.trim() !== '') return path.resolve(home);
  return path.join(os.homedir(), '.agentdash');
}

export function packageVersion(): string {
  const require = createRequire(import.meta.url);
  return (require('../package.json') as { version: string }).version;
}

/** True when 127.0.0.1:port can be bound right now. */
export function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

function osPickedPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function isConfig(v: unknown): v is Config {
  if (typeof v !== 'object' || v === null) return false;
  const c = v as Record<string, unknown>;
  return typeof c.port === 'number' && c.port > 0 && typeof c.token === 'string' && /^[0-9a-f]{64}$/.test(c.token);
}

/** Reads <dir>/config.json, creating it once (port chosen once per install). */
export async function loadOrCreateConfig(
  dir: string,
  isFree: (port: number) => Promise<boolean>,
): Promise<Config> {
  const file = path.join(dir, 'config.json');
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (isConfig(parsed)) return { port: parsed.port, token: parsed.token };
  } catch {
    // missing or unreadable: create below
  }
  const port = (await isFree(DEFAULT_PORT)) ? DEFAULT_PORT : await osPickedPort();
  const config: Config = { port, token: randomBytes(32).toString('hex') };
  await mkdir(dir, { recursive: true });
  await writeFile(file, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  return config;
}
