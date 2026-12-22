import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/db.js';
import { applyPlanned, claudeHome, codexHome, planSetup, type Planned, type SetupItem } from './changes.js';
import { copyRunner } from './runners.js';

export const SETUP_ITEMS: SetupItem[] = ['codex-hooks', 'claude-statusline', 'claude-retention'];
export const isSetupItem = (v: unknown): v is SetupItem => SETUP_ITEMS.includes(v as SetupItem);

export interface SetupContext { env: NodeJS.ProcessEnv; dataDir: string; node: string; /** Where the compiled runner scripts are; only tests change it. */ runners?: string }

export interface SetupState {
  item: SetupItem;
  /** `partly`: agentdash's entries are there, but not the ones this version would write. */
  state: 'on' | 'off' | 'partly' | 'no_harness' | 'unreadable';
  file: string;
  problem: string | null;
  /** When this connection last delivered something. */
  lastSignalMs: number | null;
}

export interface SetupPlan { item: SetupItem; remove: boolean; file: string; diff: string; notes: string[]; /** Names this exact change; applying needs it. */ id: string }

const plan = (c: SetupContext, item: SetupItem, remove: boolean): Planned | undefined =>
  planSetup([item], { env: c.env, dataDir: c.dataDir, node: c.node, remove })[0];
const changes = (p: Planned | undefined) => p !== undefined && p.after !== p.before;
const fileOf = (c: SetupContext, item: SetupItem) =>
  item === 'codex-hooks' ? path.join(codexHome(c.env), 'hooks.json') : path.join(claudeHome(c.env), 'settings.json');
const idOf = (p: Planned, remove: boolean) => createHash('sha256').update(JSON.stringify([p.item, remove, p.file, p.before, p.after])).digest('hex');

/** Whether each connection is there now. Reads the harness's settings and changes nothing. */
export function setupStates(db: Db, c: SetupContext): SetupState[] {
  const last = (sql: string) => (db.prepare(sql).get() as { at: number | null }).at;
  return SETUP_ITEMS.map((item) => {
    const base = {
      item, file: fileOf(c, item), problem: null,
      lastSignalMs: item === 'codex-hooks' ? last("SELECT max(at_ms) AS at FROM status_event WHERE source = 'hook'")
        : item === 'claude-statusline' ? last("SELECT max(observed_ms) AS at FROM quota_snapshot WHERE source = 'status_line'") : null,
    };
    if (!fs.existsSync(item === 'codex-hooks' ? codexHome(c.env) : claudeHome(c.env))) return { ...base, state: 'no_harness' as const };
    try {
      if (!changes(plan(c, item, false))) return { ...base, state: 'on' as const };
      return { ...base, state: item !== 'claude-retention' && changes(plan(c, item, true)) ? 'partly' as const : 'off' as const };
    } catch (e) {
      return { ...base, state: 'unreadable' as const, problem: (e as Error).message };
    }
  });
}

/** The change as it would be written. Null when there is nothing to change. Throws when the file cannot be edited. */
export function setupPlan(c: SetupContext, item: SetupItem, remove: boolean): SetupPlan | null {
  const p = plan(c, item, remove);
  return p && changes(p) ? { item, remove, file: p.file, diff: p.diff, notes: p.notes, id: idOf(p, remove) } : null;
}

/** Writes the change the person looked at. Null when the file or the change is no longer the same. */
export function applySetup(c: SetupContext, item: SetupItem, remove: boolean, id: string): { file: string; backup: string } | null {
  const p = plan(c, item, remove);
  if (!p || !changes(p) || idOf(p, remove) !== id) return null;
  if (!remove && item === 'codex-hooks') copyRunner('hook', c.dataDir, c.runners);
  if (!remove && item === 'claude-statusline') copyRunner('statusline', c.dataDir, c.runners);
  return { file: p.file, backup: applyPlanned(p, path.join(c.dataDir, 'backups')) };
}
