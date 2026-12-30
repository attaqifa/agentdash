import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { unifiedDiff } from './diff.js';
import { builtBin, startupFile, startupScript } from './autostart.js';
import { JsonText, readText, writeText } from './json-file.js';

export type SetupItem = 'codex-hooks' | 'claude-statusline' | 'claude-retention' | 'autostart';

export interface Planned {
  item: SetupItem;
  file: string;
  /** The whole file now, '' when it does not exist yet. */
  before: string;
  after: string;
  diff: string;
  notes: string[];
  /** A file in agentdash's own folder that goes with the change; null text deletes it. */
  keep?: { file: string; text: string | null };
}

export interface SetupOptions { env: NodeJS.ProcessEnv; dataDir: string; node: string; remove?: boolean; /** The command that autostart runs. */ bin?: string }

/** Every event that changes a status. PreToolUse is left out: a process per tool call, and no new status. */
const CODEX_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'Stop', 'Interrupt', 'SessionEnd'];
const RETENTION_DAYS = 365;

export const codexHome = (env: NodeJS.ProcessEnv) => env.CODEX_HOME || path.join(os.homedir(), '.codex');
export const claudeHome = (env: NodeJS.ProcessEnv) => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const slashes = (p: string) => p.replaceAll('\\', '/');
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Quotes a path for both kinds of shell, each with its own escapes. */
const quote = (p: string, shell: 'sh' | 'powershell') =>
  `"${shell === 'sh' ? p.replace(/[$`"\\]/g, '\\$&') : p.replace(/[$`"]/g, '`$&')}"`;

function codexEntry(event: string, o: SetupOptions): Record<string, unknown> {
  const node = slashes(o.node);
  const script = slashes(path.join(o.dataDir, 'bin', 'hook.mjs'));
  const last = event === 'Interrupt' || event === 'SessionEnd';
  return {
    type: 'command',
    command: `${quote(node, 'sh')} ${quote(script, 'sh')} codex`,
    commandWindows: `& ${quote(node, 'powershell')} ${quote(script, 'powershell')} codex`,
    timeout: last ? 3 : 10,
    // Codex always waits for SessionEnd hooks.
    ...(event === 'SessionEnd' ? {} : { async: true }),
  };
}

/** True for a hook group that runs a script from agentdash's folder. */
function isOurs(group: unknown, dataDir: string): boolean {
  const bin = slashes(path.join(dataDir, 'bin')) + '/';
  const plain = (s: unknown) => (typeof s === 'string' ? s.replace(/[\\`](?=[$`"\\])/g, '') : '');
  return isObject(group) && Array.isArray(group.hooks) && group.hooks.length > 0
    && group.hooks.every((h) => isObject(h) && (plain(h.command).includes(bin) || plain(h.commandWindows).includes(bin)));
}

function codexHooks(doc: JsonText, o: SetupOptions, notes: string[]): void {
  const root = doc.value;
  if (!isObject(root) || (root.hooks !== undefined && !isObject(root.hooks))) throw new Error('"hooks" is not an object');
  const hooks = (root.hooks ?? {}) as Record<string, unknown>;
  for (const [event, groups] of Object.entries(hooks)) if (!Array.isArray(groups)) throw new Error(`"hooks.${event}" is not a list`);

  if (o.remove) {
    const later: string[] = [];
    let removed = 0;
    for (const event of Object.keys(hooks)) {
      const groups = hooks[event] as unknown[];
      const ours = groups.map((g) => isOurs(g, o.dataDir));
      const first = ours.indexOf(true);
      if (first < 0) continue;
      if (ours.includes(false) && ours.lastIndexOf(false) > first) later.push(event);
      if (ours.every(Boolean)) doc.remove(['hooks', event]);
      else for (let i = ours.length - 1; i >= 0; i--) if (ours[i]) doc.remove(['hooks', event, i]);
      removed++;
    }
    if (removed > 0 && Object.keys((doc.value as { hooks: object }).hooks).length === 0) doc.remove(['hooks']);
    if (later.length > 0) notes.push(`Other hooks come after agentdash's in ${later.join(', ')}. They move up one place, so Codex may ask you to trust them again.`);
    return;
  }

  if (root.hooks === undefined) doc.set(['hooks'], {});
  for (const event of CODEX_EVENTS) {
    const group = { hooks: [codexEntry(event, o)] };
    const groups = hooks[event] as unknown[] | undefined;
    const at = groups?.findIndex((g) => isOurs(g, o.dataDir)) ?? -1;
    // Codex remembers trust by position, so existing groups must keep theirs: always add at the end.
    if (groups === undefined) doc.set(['hooks', event], [group]);
    else if (at < 0) doc.append(['hooks', event], group);
    else if (!isDeepStrictEqual(groups[at], group)) doc.set(['hooks', event, at], group);
  }
}

function claudeRetention(doc: JsonText, o: SetupOptions, notes: string[]): void {
  const root = doc.value;
  if (!isObject(root)) throw new Error('it is not an object');
  if (o.remove) {
    if (root.cleanupPeriodDays === RETENTION_DAYS) {
      notes.push('cleanupPeriodDays stays at 365: lowering it would make Claude Code delete old sessions. Change it in settings.json if you want that.');
    }
    return;
  }
  if (typeof root.cleanupPeriodDays === 'number' && root.cleanupPeriodDays >= RETENTION_DAYS) return;
  doc.set(['cleanupPeriodDays'], RETENTION_DAYS);
}

/** The status line command. Claude Code runs it through Git Bash, or PowerShell when there is no Git Bash. */
function statusLineCommand(o: SetupOptions): string {
  const script = quote(slashes(path.join(o.dataDir, 'bin', 'statusline.mjs')), 'sh');
  // PowerShell cannot start a quoted program without "&", which Git Bash does not know. A bare "node" works in both.
  if (process.platform === 'win32') {
    const onPath = (o.env.PATH ?? o.env.Path ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, 'node.exe')).find((f) => fs.existsSync(f));
    if (onPath && onPath.toLowerCase() === path.normalize(o.node).toLowerCase()) return `node ${script}`;
  }
  return `${quote(slashes(o.node), 'sh')} ${script}`;
}

function claudeStatusLine(doc: JsonText, o: SetupOptions): Planned['keep'] {
  const root = doc.value;
  if (!isObject(root)) throw new Error('it is not an object');
  const original = path.join(o.dataDir, 'statusline-original.json');
  const current = root.statusLine;
  const ours = isObject(current) && typeof current.command === 'string'
    && current.command.replace(/\\(?=[$`"\\])/g, '').includes(slashes(path.join(o.dataDir, 'bin')) + '/statusline.mjs');
  if (o.remove) {
    if (!ours) return undefined;
    const saved = readText(original);
    if (saved === null) doc.remove(['statusLine']);
    else doc.setRaw(['statusLine'], (JSON.parse(saved) as { raw: string }).raw);
    return { file: original, text: null };
  }
  const next = { ...(isObject(current) ? current : {}), type: 'command', command: statusLineCommand(o) };
  if (isDeepStrictEqual(current, next)) return undefined;
  const keep = current === undefined || ours ? undefined
    : { file: original, text: JSON.stringify({ value: current, raw: doc.raw(['statusLine']) }, null, 2) + '\n' };
  doc.set(['statusLine'], next);
  return keep;
}

function autostart(o: SetupOptions): Planned | null {
  const file = startupFile(o.env);
  if (!file) return null;
  const bin = o.bin ?? builtBin();
  if (!o.remove && /[\\/]_npx[\\/]/.test(bin)) throw new Error('This agentdash is a copy that npx deletes after a while. Install it first, then run setup again.');
  if (!o.remove && !fs.existsSync(bin)) throw new Error(`${bin} is missing. Run "npm run build" first.`);
  const before = readText(file) ?? '';
  const after = o.remove ? '' : startupScript(o.env, o.node, bin);
  return after === before ? null : { item: 'autostart', file, before, after, diff: unifiedDiff(file, before, after), notes: [] };
}

/** The changes setup would make, one per item that has something to change. Reads files and writes none. */
export function planSetup(items: SetupItem[], o: SetupOptions): Planned[] {
  const out: Planned[] = [];
  const latest = new Map<string, string>();
  for (const item of items) {
    if (item === 'autostart') {
      const p = autostart(o);
      if (p) out.push(p);
      continue;
    }
    const file = item === 'codex-hooks' ? path.join(codexHome(o.env), 'hooks.json') : path.join(claudeHome(o.env), 'settings.json');
    const notes: string[] = [];
    let before: string;
    let after: string;
    let keep: Planned['keep'];
    try {
      before = latest.get(file) ?? readText(file) ?? '';
      const doc = new JsonText(before);
      const untouched = doc.toString();
      if (item === 'codex-hooks') codexHooks(doc, o, notes);
      else if (item === 'claude-retention') claudeRetention(doc, o, notes);
      else keep = claudeStatusLine(doc, o);
      after = doc.toString() === untouched ? before : doc.toString();
    } catch (e) {
      throw new Error(`Cannot edit ${file}: ${(e as Error).message}. Nothing was changed.`);
    }
    if (after === before && notes.length === 0) continue;
    latest.set(file, after);
    out.push({ item, file, before, after, diff: after === before ? '' : unifiedDiff(file, before, after), notes, ...(keep ? { keep } : {}) });
  }
  return out;
}

/** Writes one planned change after saving a copy of the file. Returns the copy's path, '' when there was no file. */
export function applyPlanned(p: Planned, backupDir: string): string {
  if (p.after === p.before) return '';
  const now = readText(p.file);
  if ((now ?? '') !== p.before) throw new Error(`${p.file} changed since the diff was made. Nothing was written; run setup again.`);
  let backup = '';
  if (now !== null) {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    for (let n = 0; ; n++) {
      backup = path.join(backupDir, `${path.basename(p.file)}.${stamp}${n === 0 ? '' : `-${n}`}`);
      try {
        fs.writeFileSync(backup, now, { flag: 'wx', mode: 0o600 });
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
  }
  if (p.keep && p.keep.text !== null) {
    fs.mkdirSync(path.dirname(p.keep.file), { recursive: true });
    writeText(p.keep.file, p.keep.text);
  }
  // Only the startup file is all ours, so only that one goes away.
  if (p.item === 'autostart' && p.after === '') fs.rmSync(p.file);
  else writeText(p.file, p.after);
  if (p.keep && p.keep.text === null) fs.rmSync(p.keep.file, { force: true });
  return backup;
}
