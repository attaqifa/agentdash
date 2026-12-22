import type { StepRow } from '../../../src/queries/session.js';
import { within } from '../lib/format.js';

export interface Link { agent: string; place: string; reads: number; edits: number; lines: number; last: StepRow }
export interface Place { name: string; /** More than one file folded into its folder. */ files: number; edits: number; lines: number }
export interface SessionMap { agents: Array<{ key: string; name: string; parent: string | null }>; places: Place[]; links: Link[] }

const MOST = 26;

/** Files by themselves, or by folder when there are too many. The deepest folders that still fit are used. */
function placeNames(paths: string[]): Map<string, string> {
  const own = new Map(paths.map((p) => [p, p]));
  if (own.size <= MOST) return own;
  const deepest = Math.max(...paths.map((p) => p.split('/').length - 1));
  for (let depth = deepest; depth >= 1; depth--) {
    const names = new Map(paths.map((p) => {
      const folders = p.split('/').slice(0, -1);
      return [p, folders.length === 0 ? p : `${folders.slice(0, depth).join('/')}/`];
    }));
    if (new Set(names.values()).size <= MOST || depth === 1) return names;
  }
  return own;
}

/** Which agent touched which file, up to time `until`. The places stay the same, so a replay does not move them. */
export function sessionMap(steps: StepRow[], root: string | null, until: number | null): SessionMap {
  const touched = steps.flatMap((s) => s.files.map((f) => ({ s, f, path: within(f.path, root) })));
  const names = placeNames([...new Set(touched.map((t) => t.path))]);
  const parentAgent = (s: StepRow) => steps.find((p) => p.key === s.parentStepKey)?.agentKey ?? '';
  const agents: SessionMap['agents'] = [{ key: '', name: 'Main agent', parent: null }];
  for (const s of steps) if (s.agentKey !== '' && !agents.some((a) => a.key === s.agentKey)) agents.push({ key: s.agentKey, name: `Subagent ${agents.length}`, parent: parentAgent(s) });

  const places = new Map<string, Place>();
  const inside = new Map<string, Set<string>>();
  const links = new Map<string, Link>();
  for (const { s, f, path } of touched) {
    const name = names.get(path)!;
    const p = places.get(name) ?? { name, files: 0, edits: 0, lines: 0 };
    places.set(name, p);
    const files = inside.get(name) ?? new Set();
    inside.set(name, files.add(path));
    p.files = files.size;
    const lines = (f.added ?? 0) + (f.removed ?? 0);
    if (f.op !== 'read') { p.edits++; p.lines += lines; }
    if (until !== null && (s.startMs === null || s.startMs > until)) continue;
    const key = `${s.agentKey}\n${name}`;
    const l = links.get(key) ?? { agent: s.agentKey, place: name, reads: 0, edits: 0, lines: 0, last: s };
    if (f.op === 'read') l.reads++; else { l.edits++; l.lines += lines; }
    l.last = s;
    links.set(key, l);
  }
  return { agents, places: [...places.values()].sort((a, b) => b.lines - a.lines || b.edits - a.edits || (a.name < b.name ? -1 : 1)), links: [...links.values()] };
}
