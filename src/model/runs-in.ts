import type { Harness, RunsIn } from './types.js';

const MAP: Record<Harness, Record<string, RunsIn>> = {
  claude: {
    'claude-desktop': 'desktop',
    cli: 'terminal',
    orca: 'orca',
    'claude-vscode': 'vscode',
    'sdk-cli': 'sdk',
    't3-code': 't3code',
  },
  codex: {
    'Codex Desktop': 'desktop',
    'codex-tui': 'terminal',
    orca_desktop: 'orca',
    codex_vscode: 'vscode',
    'T3 Code': 't3code',
  },
  opencode: {}, // its database does not say
};

export function runsInOf(harness: Harness, raw: string | undefined): RunsIn {
  if (raw === undefined) return 'other';
  return Object.hasOwn(MAP[harness], raw) ? MAP[harness][raw]! : 'other';
}
