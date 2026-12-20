import path from 'node:path';
import os from 'node:os';
import { mkdirSync } from 'node:fs';
import { dataDir, packageVersion } from './config.js';
import { openDb } from './db/db.js';
import { Engine, type AdapterHealth } from './engine.js';
import { createClaudeAdapter } from './adapters/claude/adapter.js';
import { createCodexAdapter } from './adapters/codex/adapter.js';
import { bundledTables } from './metrics/tables.js';
import { anonymizeFile } from './anonymize.js';

export interface CliIo {
  out(s: string): void;
  err(s: string): void;
  env: NodeJS.ProcessEnv;
}

const HELP = `Usage: agentdash [command]

Commands:
  start                 Start the local dashboard (the default)
  index                 Index harness logs once and exit
  anonymize <in> <out>  Write a same-shape anonymized copy of a log file
  --version             Print the version
  help                  Show this help
`;

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [cmd = 'start'] = argv;
  switch (cmd) {
    case '--version':
    case '-v':
    case 'version':
      io.out(packageVersion() + '\n');
      return 0;
    case 'help':
    case '--help':
    case '-h':
      io.out(HELP);
      return 0;
    case 'anonymize': {
      const [, inPath, outPath] = argv;
      if (!inPath || !outPath) {
        io.err('Usage: agentdash anonymize <in> <out>\n');
        return 2;
      }
      const { lines } = await anonymizeFile(inPath, outPath);
      io.out(`anonymized ${lines} lines to ${outPath}\n`);
      return 0;
    }
    case 'index':
      return runIndex(io);
    case 'start':
      io.err(`agentdash ${cmd}: not implemented yet\n`);
      return 1;
    default:
      io.err(`agentdash: unknown command "${cmd}"\n\n${HELP}`);
      return 2;
  }
}

/** One line per adapter: files, lines read and skipped, and anything unusual. */
export function healthLine(h: AdapterHealth): string {
  let line = `${h.harness}: ${h.files} files, ${h.linesRead} lines read, ${h.linesSkipped} skipped`;
  if (h.olderFormatFiles > 0) line += `, ${h.olderFormatFiles} older-format files`;
  if (!h.found) line += `, not found at ${h.root}`;
  return line;
}

/** The harness adapters, rooted at CLAUDE_CONFIG_DIR and CODEX_HOME (or their defaults). */
export function harnessAdapters(env: NodeJS.ProcessEnv) {
  return [
    createClaudeAdapter(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')),
    createCodexAdapter(env.CODEX_HOME || path.join(os.homedir(), '.codex')),
  ];
}

async function runIndex(io: CliIo): Promise<number> {
  const dir = dataDir(io.env);
  mkdirSync(dir, { recursive: true });
  const db = openDb(path.join(dir, 'index.db'));
  try {
    const engine = new Engine({ db, adapters: harnessAdapters(io.env), tables: bundledTables(dir) });
    await engine.syncAll();
    for (const h of engine.health()) io.out(healthLine(h) + '\n');
    return 0;
  } finally {
    db.close();
  }
}
