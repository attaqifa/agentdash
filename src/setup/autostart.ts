import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The compiled command of this package. */
export const builtBin = () => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin.js');
const KEEP = ['AGENTDASH_HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_DATA_HOME'];

/** The file in the user's Startup folder, or null where Windows has none. */
export function startupFile(env: NodeJS.ProcessEnv): string | null {
  if (process.platform !== 'win32' || !env.APPDATA) return null;
  const dir = path.join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  return fs.existsSync(dir) ? path.join(dir, 'agentdash.cmd') : null;
}

/** What Windows runs at login. The window closes at once, because agentdash goes on without it. */
export function startupScript(env: NodeJS.ProcessEnv, node: string, bin: string): string {
  // In a batch file a lone % would start a variable.
  const plain = (s: string) => s.replaceAll('%', '%%');
  return ['@echo off', 'chcp 65001 >nul',
    ...KEEP.filter((k) => env[k]).map((k) => `set "${k}=${plain(env[k]!)}"`),
    `"${plain(node)}" "${plain(bin)}" start --background --no-open`, ''].join('\r\n');
}

/** Whether agentdash starts at login, for the Settings screen. */
export function autostartState(env: NodeJS.ProcessEnv): { supported: boolean; enabled: boolean } {
  const file = startupFile(env);
  return { supported: file !== null, enabled: file !== null && fs.existsSync(file) };
}
