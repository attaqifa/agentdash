import type { StepRow } from '../../../src/queries/session.js';
import { within } from '../lib/format.js';

/** A file on the map, or a folder that stands for its files when there are too many to draw. */
export interface Spot { name: string; folder: string; side: 1 | -1; x: number; y: number }
export interface Folder { name: string; side: 1 | -1; x: number; y: number }
export interface MapLayout {
  width: number; height: number; wide: boolean;
  hub: { x: number; y: number }; terminal: { x: number; y: number };
  folders: Folder[]; spots: Spot[];
  /** The spot a file path is drawn at. */
  spotOf: Map<string, Spot>;
}

const ROW = 28;
const GAP = 0.6;
const PAD = 30;
const TERMINAL = 96;
export const WIDE = 640;

const dirOf = (p: string) => p.replace(/\/$/, '').split('/').slice(0, -1).join('/');

/** Files by themselves, or by folder when there are more than `most`. The deepest folders that still fit are used. */
export function placeNames(paths: string[], most: number): Map<string, string> {
  if (paths.length <= most) return new Map(paths.map((p) => [p, p]));
  for (let depth = Math.max(...paths.map((p) => p.split('/').length - 1)); ; depth--) {
    const names = new Map(paths.map((p) => {
      const dirs = p.split('/').slice(0, -1);
      return [p, dirs.length === 0 ? p : `${dirs.slice(0, Math.max(1, depth)).join('/')}/`];
    }));
    if (depth <= 1 || new Set(names.values()).size <= most) return names;
  }
}

/** The files a session touched, spread around the project. New files only add to it, so what is drawn stays on its side. */
export function layoutMap(steps: StepRow[], root: string | null, width: number): MapLayout {
  const wide = width >= WIDE;
  const paths = [...new Set(steps.flatMap((s) => s.files.map((f) => f.path)))];
  const names = placeNames([...new Set(paths.map((p) => within(p, root)))], wide ? 30 : 16);

  const sides: Record<1 | -1, Map<string, string[]>> = { 1: new Map(), [-1]: new Map() };
  const load = { 1: 0, [-1]: 0 };
  for (const name of new Set(names.values())) {
    const dir = dirOf(name);
    const side = !wide || sides[1].has(dir) ? 1 : sides[-1].has(dir) ? -1 : load[1] <= load[-1] ? 1 : -1;
    const list = sides[side].get(dir);
    if (list) list.push(name);
    else {
      sides[side].set(dir, [name]);
      load[side] += GAP;
    }
    load[side]++;
  }

  const body = Math.max(wide ? 300 : 240, Math.max(load[1], load[-1]) * ROW + PAD * 2);
  const [cx, cy] = [wide ? width / 2 : 34, body / 2];
  const folders: Folder[] = [];
  const spots: Spot[] = [];
  for (const side of [1, -1] as const) {
    // Few files spread out, many stand close.
    const row = Math.min(46, (body - PAD * 2) / Math.max(1, load[side]));
    let y = cy - ((load[side] - GAP) * row) / 2;
    // An arc, so the whole reads as one round shape.
    const reach = (at: number, near: number, far: number) => cx + side * width * (near + (far - near) * Math.sqrt(Math.max(0, 1 - ((at - cy) / (body / 2)) ** 2)));
    for (const [dir, list] of sides[side]) {
      const first = y + row / 2;
      for (const name of list) {
        const at = y + row / 2;
        spots.push({ name, folder: dir, side, x: wide ? reach(at, 0.2, 0.29) : width * 0.52, y: at });
        y += row;
      }
      const mid = (first + y - row / 2) / 2;
      if (dir !== '') folders.push({ name: dir, side, x: wide ? reach(mid, 0.12, 0.165) : width * 0.3, y: mid });
      y += GAP * row;
    }
  }
  const at = new Map(spots.map((s) => [s.name, s]));
  return {
    width, wide, height: body + TERMINAL, hub: { x: cx, y: cy }, terminal: { x: width / 2, y: body + TERMINAL - 30 }, folders, spots,
    spotOf: new Map(paths.map((p) => [p, at.get(names.get(within(p, root))!)!])),
  };
}

/** What happened at one spot so far. */
export interface Touched { reads: number; edits: number; added: number; removed: number; last: StepRow }
export function touchedUpTo(steps: StepRow[], count: number, spotOf: Map<string, Spot>): Map<string, Touched> {
  const out = new Map<string, Touched>();
  for (const s of steps.slice(0, count)) {
    for (const f of s.files) {
      const name = spotOf.get(f.path)?.name;
      if (name === undefined) continue;
      const t = out.get(name) ?? { reads: 0, edits: 0, added: 0, removed: 0, last: s };
      if (f.op === 'read') t.reads++;
      else {
        t.edits++;
        t.added += f.added ?? 0;
        t.removed += f.removed ?? 0;
      }
      t.last = s;
      out.set(name, t);
    }
  }
  return out;
}

/** The subagents at work when step `index` happened, each at its own latest step. */
export function helpersAt(steps: StepRow[], index: number): Array<{ key: string; step: StepRow }> {
  const latest = new Map<string, StepRow>();
  for (const s of steps.slice(0, index + 1)) if (s.agentKey !== '') latest.set(s.agentKey, s);
  return [...latest].filter(([key]) => steps.some((s, i) => s.agentKey === key && (i >= index || s.endMs === null))).map(([key, step]) => ({ key, step }));
}

/** What an agent is doing at a step, in the present tense. */
export function doing(s: StepRow): string {
  if (s.type === 'edit') return s.files.length > 0 && s.files.every((f) => f.op === 'create') ? 'Creating' : 'Editing';
  if (s.type === 'subagent') return 'Asking a subagent';
  if (s.type === 'read') return s.files.length > 0 ? 'Reading' : 'Searching';
  if (s.isCommit) return 'Committing';
  if (s.isTest) return 'Testing';
  return s.command ? 'Running' : `Using ${s.tool ?? 'a tool'}`;
}
