import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type Runner = 'hook' | 'statusline';
const RUNNERS: Runner[] = ['hook', 'statusline'];

/** The compiled runner scripts in this package. */
const builtRunners = () => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'runners');
const installed = (dataDir: string, name: Runner) => path.join(dataDir, 'bin', `${name}.mjs`);

/** Copies a runner to agentdash's folder, so hooks keep working when npx cleans its cache. */
export function copyRunner(name: Runner, dataDir: string, from: string = builtRunners()): void {
  const source = path.join(from, `${name}.js`);
  if (!fs.existsSync(source)) throw new Error(`${source} is missing. Run "npm run build" first.`);
  fs.mkdirSync(path.join(dataDir, 'bin'), { recursive: true });
  const temp = `${installed(dataDir, name)}.${process.pid}.tmp`;
  fs.copyFileSync(source, temp);
  fs.renameSync(temp, installed(dataDir, name));
}

/** Brings runners installed by an older version up to date. Installs nothing new. */
export function refreshRunners(dataDir: string, from: string = builtRunners()): void {
  for (const name of RUNNERS) {
    try {
      const old = fs.readFileSync(installed(dataDir, name));
      if (!old.equals(fs.readFileSync(path.join(from, `${name}.js`)))) copyRunner(name, dataDir, from);
    } catch { /* not installed, or running from source */ }
  }
}
