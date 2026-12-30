import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { dataDir, packageVersion } from './config.js';
import { openDb } from './db/db.js';
import { Engine, type AdapterHealth } from './engine.js';
import { Archiver } from './archive.js';
import { readSettings } from './settings.js';
import { harnessAdapters, openBrowser, startApp } from './app.js';
import { bundledTables } from './metrics/tables.js';
import { anonymizeFiles } from './anonymize.js';
import { builtBin } from './setup/autostart.js';
import { running, startAlone, stopRunning, untilRunning } from './background.js';
import { runSetup, type SetupIo } from './setup/run.js';

export type CliIo = SetupIo;

const HELP = `Usage: agentdash [command]

Commands:
  start                 Start the local dashboard (the default)
  stop                  Stop the agentdash that runs in the background
  index                 Index harness logs once and exit
  setup                 Connect Codex and Claude Code; shows each change and asks first
  anonymize <in> <out>  Write a same-shape anonymized copy of a log file
                        (more <in> <out> pairs share one set of pseudonyms)
  --version             Print the version
  help                  Show this help

Options for start:
  --port <n>            Use this port for one run
  --no-open             Do not open the browser
  --background          Go on without this window; end it with "agentdash stop"

Options for setup:
  --codex-hooks         Only the Codex hooks
  --claude-statusline   Only the Claude Code status line
  --claude-retention    Only the Claude Code history setting
  --autostart           Only the start at login (Windows)
  --dry-run             Show the changes and write nothing
  --yes                 Do not ask
  --remove              Take agentdash's entries out again
`;

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const cmd = argv[0] === undefined || argv[0].startsWith('--port') || argv[0] === '--no-open' || argv[0] === '--background' ? 'start' : argv[0];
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
      const paths = argv.slice(1);
      if (paths.length < 2 || paths.length % 2 !== 0) {
        io.err('Usage: agentdash anonymize <in> <out> [<in> <out>...]\n');
        return 2;
      }
      const pairs: [string, string][] = [];
      for (let i = 0; i < paths.length; i += 2) pairs.push([paths[i]!, paths[i + 1]!]);
      const { lines } = await anonymizeFiles(pairs);
      io.out(`anonymized ${lines} lines to ${pairs.map((p) => p[1]).join(', ')}\n`);
      return 0;
    }
    case 'index':
      return runIndex(io);
    case 'stop': {
      const r = await stopRunning(dataDir(io.env));
      io.out(r ? 'agentdash was stopped.\n' : 'agentdash is not running.\n');
      return r ? 0 : 1;
    }
    case 'setup':
      return runSetup(argv.slice(1), io);
    case 'start':
      return runStart(argv[0] === 'start' ? argv.slice(1) : argv, io);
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

async function runIndex(io: CliIo): Promise<number> {
  const dir = dataDir(io.env);
  mkdirSync(dir, { recursive: true });
  const db = openDb(path.join(dir, 'index.db'));
  try {
    const engine = new Engine({ db, adapters: harnessAdapters(io.env), tables: bundledTables(dir) });
    await engine.syncAll();
    for (const h of engine.health()) io.out(healthLine(h) + '\n');
    const archive = new Archiver({ db, isEnabled: () => readSettings(dir).archive.enabled });
    await archive.run();
    const { problem } = archive.state();
    if (problem) io.err(`agentdash: the archive is not complete: ${problem}\n`);
    return 0;
  } finally {
    db.close();
  }
}

async function runStart(args: string[], io: CliIo): Promise<number> {
  let port: number | undefined;
  let open = true;
  let background = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--no-open') open = false;
    else if (a === '--background') background = true;
    else if (a === '--port' || a.startsWith('--port=')) {
      const v = a === '--port' ? args[++i] : a.slice('--port='.length);
      const n = v === undefined || v === '' ? NaN : Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 65535) {
        io.err('agentdash: --port needs a port number\n');
        return 2;
      }
      port = n;
    } else {
      io.err(`agentdash: unknown option "${a}"\n\n${HELP}`);
      return 2;
    }
  }
  if (background) return runBackground(port, open, io);
  const app = await startApp({ env: io.env, ...(port === undefined ? {} : { port }) });
  io.out(`agentdash is running at ${app.url}\n`);
  if (open) openBrowser(app.url);
  const stop = () => { void app.stop().finally(() => process.exit(0)); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await app.ready;
  return 0;
}

async function runBackground(port: number | undefined, open: boolean, io: CliIo): Promise<number> {
  const dir = dataDir(io.env);
  let r = await running(dir);
  if (!r) {
    const bin = io.bin ?? builtBin();
    if (!existsSync(bin)) {
      io.err(`agentdash: ${bin} is missing. Run "npm run build" first.\n`);
      return 1;
    }
    startAlone(dir, io.env, bin, port === undefined ? [] : ['--port', String(port)]);
    // At login nobody waits for the address.
    if (!open) { io.out('agentdash starts in the background.\n'); return 0; }
    r = await untilRunning(dir);
    if (!r) {
      io.err(`agentdash: it did not start. See ${path.join(dir, 'background.log')}\n`);
      return 1;
    }
  }
  io.out(`agentdash is running in the background at ${r.url}\nStop it with "agentdash stop".\n`);
  if (open) openBrowser(r.url);
  return 0;
}
