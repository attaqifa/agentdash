import type { SessionMarks, Wait } from '../../../src/queries/marks.js';
import type { PromptRow, StepRow } from '../../../src/queries/session.js';
import { trackOf, type Track } from '../lib/names.js';
import { GAP_MS, stretches, type Interval } from './scale.js';

export interface SessionData { prompts: PromptRow[]; steps: StepRow[]; marks: SessionMarks }

export type Look = 'plain' | 'edit' | 'passed' | 'failed' | 'running';
export interface Mark { step: StepRow; from: number; to: number; track: Track; look: Look }

/** What a mark looks like. Only a result that means something gets a colour. */
function lookOf(s: StepRow): Look {
  if (s.result === 'failed') return 'failed';
  if (s.endMs === null && s.result === null) return 'running';
  if (s.isTest || s.isCommit) return 'passed';
  return s.type === 'edit' ? 'edit' : 'plain';
}

/** Steps with a place in time. A step without an end lasts until `now` while the session is live, else it is a point. */
export function marksOf(steps: StepRow[], now: number, live: boolean): Mark[] {
  return steps.filter((s) => s.startMs !== null).map((s) => {
    const look = lookOf(s);
    const open = look === 'running' && live;
    return { step: s, from: s.startMs!, to: s.endMs ?? (open ? now : s.startMs!), track: trackOf(s.type), look: look === 'running' && !live ? 'plain' : look };
  });
}

/** The times when something happened. A long wait inside a step is not work, so it can fold. */
export function busyTimes(d: SessionData, marks: Mark[], now: number): Interval[] {
  const out: Interval[] = [];
  const long = d.marks.waits.map((w): Interval => [w.from, w.to ?? now]).filter(([a, b]) => b - a > GAP_MS);
  for (const m of marks) {
    let from = m.from;
    for (const [a, b] of long) {
      if (a >= from && b <= m.to) { out.push([from, a]); from = b; }
    }
    out.push([from, m.to]);
  }
  for (const p of d.prompts) for (const t of [p.startMs, p.endMs]) if (t !== null) out.push([t, t]);
  for (const [t] of d.marks.totals) out.push([t, t]);
  for (const c of d.marks.compactions) out.push([c.atMs, c.atMs]);
  for (const w of d.marks.waits) out.push(...((w.to ?? now) - w.from > GAP_MS ? [[w.from, w.from], [w.to ?? now, w.to ?? now]] as Interval[] : [[w.from, w.to ?? now]] as Interval[]));
  return out;
}

export interface AgentLane { row: number; key: string; from: number; to: number; marks: Mark[] }

/** Subagents side by side: each one goes in the first row that is free. After `rows` rows they share the last. */
export function agentLanes(marks: Mark[], rows = 4): AgentLane[] {
  const by = new Map<string, Mark[]>();
  for (const m of marks) if (m.step.agentKey !== '') by.set(m.step.agentKey, [...(by.get(m.step.agentKey) ?? []), m]);
  const ends: number[] = [];
  return [...by].map(([key, list]) => ({ key, marks: list, from: Math.min(...list.map((m) => m.from)), to: Math.max(...list.map((m) => m.to)) }))
    .sort((a, b) => a.from - b.from)
    .map((a) => {
      let row = ends.findIndex((e) => e < a.from);
      if (row < 0) row = ends.length < rows ? ends.length : rows - 1;
      ends[row] = Math.max(ends[row] ?? 0, a.to);
      return { ...a, row };
    });
}

export interface Numbers {
  prompts: number; steps: number; failed: number; activeMs: number; tokens: number; usd: number | null; context: number | null;
  added: number; removed: number; testsRun: number; testsFailed: number; commits: number;
}

/** The session's numbers as they stood at time `t`. */
export function numbersAt(d: SessionData, t: number): Numbers {
  const n: Numbers = { prompts: 0, steps: 0, failed: 0, activeMs: 0, tokens: 0, usd: 0, context: null, added: 0, removed: 0, testsRun: 0, testsFailed: 0, commits: 0 };
  const events: Interval[] = [];
  const see = (at: number | null) => { if (at !== null && at <= t) events.push([at, at]); };
  for (const p of d.prompts) {
    if (p.startMs !== null && p.startMs <= t) n.prompts++;
    see(p.startMs);
    see(p.endMs);
  }
  for (const s of d.steps) {
    see(s.startMs);
    see(s.endMs);
    if (s.startMs === null || s.startMs > t) continue;
    n.steps++;
    if (s.isTest) n.testsRun++;
    if (s.endMs === null || s.endMs > t) continue;
    if (s.result === 'failed') { n.failed++; if (s.isTest) n.testsFailed++; }
    if (s.isCommit && s.result === 'ok') n.commits++;
    n.added += s.linesAdded;
    n.removed += s.linesRemoved;
  }
  for (const u of d.marks.totals) {
    if (u[0] > t) break;
    see(u[0]);
    [, n.tokens, n.usd] = u;
  }
  for (const c of d.marks.context) { if (c[0] > t) break; n.context = c[1]; }
  n.activeMs = stretches(events).reduce((sum, [a, b]) => sum + b - a, 0);
  return n;
}

export const waitName = (w: Wait) => (w.kind === 'permission' ? 'Waited for permission' : 'Waited for an answer');
