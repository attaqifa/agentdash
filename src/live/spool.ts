import fs from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/db.js';
import { parseStatusLine, storeStatusLine, type StatusLineEvent } from '../quota/status-line.js';
import { applyHook, parseHookEvent, recordHook, type HookEvent } from './hook-events.js';

const CURRENT_MS = 24 * 3_600_000;

/** Applies the events hooks and status lines left while the server was off, oldest first, and deletes their files. */
export function drainSpool(db: Db, dir: string, now: number): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const events: Array<{ file: string; event: HookEvent | StatusLineEvent | null }> = names.map((n) => {
    const file = path.join(dir, n);
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { file, event: parseStatusLine(raw, now) ?? parseHookEvent(raw, now) };
    } catch {
      return { file, event: null };
    }
  });
  events.sort((a, b) => (a.event?.at ?? 0) - (b.event?.at ?? 0));
  const changed = new Set<string>();
  for (const { file, event } of events) {
    if (event && 'kind' in event) storeStatusLine(db, event);
    else if (event && now - event.at > CURRENT_MS) recordHook(db, event);
    else if (event) {
      const id = applyHook(db, event);
      if (id !== null) changed.add(id);
    }
    fs.rmSync(file, { force: true });
  }
  return [...changed];
}
