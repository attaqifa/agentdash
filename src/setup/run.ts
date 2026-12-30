import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../config.js';
import { applyPlanned, codexHome, planSetup, type SetupItem } from './changes.js';
import { startupFile } from './autostart.js';
import { copyRunner, refreshRunners } from './runners.js';

export interface SetupIo {
  out(s: string): void;
  err(s: string): void;
  env: NodeJS.ProcessEnv;
  /** Asks a question in the terminal. Missing when there is no terminal. */
  ask?(question: string): Promise<string>;
  /** Where the compiled runner scripts are; only tests change it. */
  runners?: string;
  /** The compiled command; only tests change it. */
  bin?: string;
}

interface Item { item: SetupItem; title: string; byDefault: boolean }

const ITEMS: Item[] = [
  { item: 'codex-hooks', title: 'Codex hooks (shows when Codex waits for your permission)', byDefault: true },
  { item: 'claude-statusline', title: 'Claude Code status line (quota in terminal sessions; the desktop app does not show it)', byDefault: false },
  { item: 'claude-retention', title: 'Keep Claude Code history for 365 days', byDefault: false },
  { item: 'autostart', title: 'Start agentdash when you log in to Windows (in the background, without opening the browser)', byDefault: false },
];

const TRUST = 'Codex skips these hooks until you trust them: open /hooks in the Codex CLI, or Settings > Hooks in the desktop app.\n';

export async function runSetup(args: string[], io: SetupIo): Promise<number> {
  const flags = new Set(args);
  const known = ['--remove', '--yes', '--dry-run', ...ITEMS.map((i) => `--${i.item}`)];
  const bad = args.find((a) => !known.includes(a));
  if (bad !== undefined) {
    io.err(`agentdash: unknown option "${bad}"\nOptions for setup: ${known.join(' ')}\n`);
    return 2;
  }
  const remove = flags.has('--remove');
  const dryRun = flags.has('--dry-run');
  const yes = flags.has('--yes');
  const named = ITEMS.filter((i) => flags.has(`--${i.item}`));
  const items = named.length > 0 ? named : yes && !dryRun && !remove ? ITEMS.filter((i) => i.byDefault) : ITEMS;
  const dir = dataDir(io.env);
  let withheld = false;

  for (const { item, title, byDefault } of items) {
    io.out(`\n${title}\n`);
    if (item === 'codex-hooks' && !fs.existsSync(codexHome(io.env))) {
      io.out(`Codex was not found at ${codexHome(io.env)}. Skipped.\n`);
      continue;
    }
    if (item === 'autostart' && !startupFile(io.env)) {
      io.out('This works on Windows only. Skipped.\n');
      continue;
    }
    try {
      const [p] = planSetup([item], { env: io.env, dataDir: dir, node: process.execPath, remove, ...(io.bin ? { bin: io.bin } : {}) });
      for (const note of p?.notes ?? []) io.out(note + '\n');
      if (!p || p.after === p.before) {
        if (!dryRun && !remove) refreshRunners(dir, io.runners);
        io.out('There is nothing to change.\n');
        continue;
      }
      io.out(p.diff);
      if (dryRun || (!yes && !io.ask)) { withheld = true; continue; }
      if (!yes) {
        const yesIsDefault = byDefault || named.length > 0 || remove;
        const answer = (await io.ask!(`${remove ? 'Remove' : 'Apply'} this change? ${yesIsDefault ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
        if (answer === '' ? !yesIsDefault : answer !== 'y' && answer !== 'yes') { io.out('Skipped.\n'); continue; }
      }
      if (item === 'codex-hooks' && !remove) copyRunner('hook', dir, io.runners);
      if (item === 'claude-statusline' && !remove) copyRunner('statusline', dir, io.runners);
      const backup = applyPlanned(p, path.join(dir, 'backups'));
      io.out(`${p.after === '' ? 'Deleted' : 'Saved'} ${p.file}.${backup ? ` The previous version is in ${backup}.` : ''}\n`);
      if (item === 'codex-hooks' && !remove) io.out(TRUST);
    } catch (e) {
      io.err(`agentdash: ${(e as Error).message}\n`);
      return 1;
    }
  }
  if (withheld) io.out(`\nNothing was written.${dryRun ? '' : ' Run this in a terminal, or add --yes.'}\n`);
  return 0;
}
