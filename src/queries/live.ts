import type { Db } from '../db/db.js';
import type { Tables } from '../metrics/tables.js';
import type { Harness } from '../model/types.js';
import type { AlertLimits } from '../alerts.js';
import { nowView, type NeedsYou } from './now.js';
import type { SessionRow, StatusOf, StepRow } from './session.js';
import { lastAgentMessage, type Message } from './detail.js';
import { promptFlow, type Chapter, type FlowStep, type Plan } from './flow.js';
import { isHousekeeping } from './shape.js';
import { notCopied } from './forks.js';

const SHARED_MS = 12 * 3_600_000;
const PAUSE_MS = 300_000;

export interface LiveSession extends SessionRow {
  key: string;
  cwd: string | null;
  worktree: string | null;
  /** The newest prompt, with every step and chapter it led to. Null before the first prompt. */
  prompt: { seq: number; firstLine: string | null; startMs: number | null; steps: FlowStep[]; chapters: Chapter[]; plan: Plan | null } | null;
  lastMessage: Message | null;
}
/** Two or more open sessions that changed the same file, or work in the same folder at once. */
export interface Overlap { kind: 'file' | 'folder'; sessionIds: string[]; path: string }
export interface LiveView { now: number; needsYou: NeedsYou[]; sessions: LiveSession[]; ended: LiveSession[]; overlaps: Overlap[] }

export const workSteps = (steps: StepRow[]): StepRow[] => steps.filter((s) => !isHousekeeping(s.tool));

function detailed(db: Db, row: SessionRow): LiveSession {
  const s = db.prepare('SELECT key, cwd, worktree FROM session WHERE id = ?').get(row.id) as { key: string; cwd: string | null; worktree: string | null };
  const p = db.prepare('SELECT seq, first_line, start_ms FROM prompt WHERE session_id = ? ORDER BY seq DESC LIMIT 1').get(row.id) as
    { seq: number; first_line: string | null; start_ms: number | null } | undefined;
  return {
    ...row, ...s,
    prompt: p ? { seq: p.seq, firstLine: p.first_line, startMs: p.start_ms, ...promptFlow(db, row.id, p.seq, p.start_ms) } : null,
    lastMessage: lastAgentMessage(db, row.id),
  };
}

function overlapsOf(db: Db, open: LiveSession[], now: number): Overlap[] {
  const files = new Map<string, { path: string; ids: Set<string> }>();
  const touched = db.prepare(`SELECT DISTINCT f.path FROM step_file f JOIN step s ON s.session_id = f.session_id AND s.key = f.step_key
      WHERE f.session_id = ? AND f.op <> 'read' AND s.start_ms >= ? AND ${notCopied('step', 's')}`);
  for (const s of open) {
    for (const { path } of touched.all(s.id, now - SHARED_MS) as Array<{ path: string }>) {
      const k = path.replaceAll('\\', '/').toLowerCase();
      const f = files.get(k) ?? { path, ids: new Set<string>() };
      f.ids.add(s.id);
      files.set(k, f);
    }
  }
  const out: Overlap[] = [...files.values()].filter((f) => f.ids.size > 1).map((f) => ({ kind: 'file', sessionIds: [...f.ids], path: f.path }));
  const folders = new Map<string, string[]>();
  for (const s of open) {
    if (s.status?.kind !== 'running' || s.cwd === null) continue;
    folders.set(s.cwd, [...(folders.get(s.cwd) ?? []), s.id]);
  }
  for (const [path, sessionIds] of folders) if (sessionIds.length > 1) out.push({ kind: 'folder', sessionIds, path });
  return out;
}

/** Everything the main screen shows about every open terminal, in one answer. */
export function liveView(db: Db, now: number, tables: Tables, statusOf: StatusOf, limits?: AlertLimits): LiveView {
  const v = nowView(db, now, tables, statusOf, limits);
  const sessions = v.active.map((r) => detailed(db, r));
  // A terminal that was opened but never used is not waiting for an answer.
  const unused = new Set(sessions.filter((s) => s.prompts === 0 && s.steps === 0).map((s) => s.id));
  return {
    now, sessions,
    ended: v.recent.filter((r) => r.prompts > 0 || r.steps > 0).map((r) => detailed(db, r)),
    needsYou: v.needsYou.filter((n) => n.kind !== 'your_turn' || !unused.has(n.sessionId!)),
    overlaps: overlapsOf(db, sessions, now),
  };
}

export interface Lane {
  id: string;
  harness: Harness;
  title: string | null;
  project: string | null;
  /** Stretches in which the agent did something at least every five minutes, or ran a step. */
  work: Array<{ startMs: number; endMs: number }>;
  /** When test runs failed. */
  failures: number[];
  waits: Array<{ startMs: number; endMs: number }>;
}

/** Who worked when, in [from, to). Newest first. */
export function lanes(db: Db, from: number, to: number, now: number, statusOf: StatusOf): Lane[] {
  const did = db.prepare(`SELECT x.id, x.harness, x.title, x.project, e.s, e.e FROM (
        SELECT p.session_id, p.start_ms AS s, p.start_ms AS e FROM prompt p WHERE p.start_ms >= ?1 AND p.start_ms < ?2 AND ${notCopied('prompt', 'p')}
        UNION ALL SELECT p.session_id, p.start_ms, COALESCE(p.end_ms, p.start_ms) FROM step p WHERE COALESCE(p.end_ms, p.start_ms) >= ?1 AND p.start_ms < ?2 AND ${notCopied('step', 'p')}
        UNION ALL SELECT p.session_id, p.at_ms, p.at_ms FROM usage p WHERE p.at_ms >= ?1 AND p.at_ms < ?2 AND ${notCopied('usage', 'p')}) e
      JOIN session x ON x.id = e.session_id ORDER BY e.s`).all(from, to) as
    Array<{ id: string; s: number; e: number; harness: Harness; title: string | null; project: string | null }>;
  const by = new Map<string, Lane>();
  for (const r of did) {
    const lane = by.get(r.id) ?? { id: r.id, harness: r.harness, title: r.title, project: r.project, work: [], failures: [], waits: [] };
    by.set(r.id, lane);
    const last = lane.work.at(-1);
    if (last && r.s - last.endMs <= PAUSE_MS) last.endMs = Math.max(last.endMs, r.e);
    else lane.work.push({ startMs: r.s, endMs: r.e });
  }
  for (const lane of by.values()) if (statusOf(lane.id)?.kind === 'running') lane.work.at(-1)!.endMs = Math.max(lane.work.at(-1)!.endMs, now);
  const failed = db.prepare(`SELECT start_ms AS t FROM step x WHERE session_id = ? AND result = 'failed' AND is_test = 1 AND start_ms >= ? AND start_ms < ? AND ${notCopied('step', 'x')} ORDER BY start_ms`);
  const events = db.prepare('SELECT at_ms AS at, state FROM status_event WHERE session_id = ? AND at_ms < ? ORDER BY at_ms, id');
  for (const lane of by.values()) {
    lane.failures = (failed.all(lane.id, from, to) as Array<{ t: number }>).map((r) => r.t);
    const ev = events.all(lane.id, to) as Array<{ at: number; state: string }>;
    ev.forEach((e, i) => {
      if (e.state !== 'permission' && e.state !== 'input') return;
      const end = ev[i + 1]?.at ?? (statusOf(lane.id)?.kind === e.state ? now : e.at);
      if (end > from) lane.waits.push({ startMs: e.at, endMs: end });
    });
  }
  return [...by.values()].sort((a, b) => b.work.at(-1)!.endMs - a.work.at(-1)!.endMs);
}
