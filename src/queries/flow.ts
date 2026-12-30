import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import type { Db } from '../db/db.js';
import type { FileTouch, Harness } from '../model/types.js';
import { archivedSize, readLog } from '../archive.js';
import { isCompressed, readDecompressedSync } from '../adapters/compressed.js';
import { maskSecrets } from '../model/mask.js';
import { checksOf, type CheckFamily } from '../model/commands.js';
import { harnessOf, logOf, logsOf, messageOf } from './detail.js';
import { addFacts, type StepInfo } from './facts.js';
import { isHousekeeping } from './shape.js';
import { sessionPrompts, sessionSteps, type StepRow } from './session.js';

export type StepKind = 'edit' | 'read' | 'command' | 'check' | 'browser' | 'web' | 'subagent' | 'tool';

/** One step, as the flow draws it. Its output is read on demand with stepDetail. */
export interface FlowStep {
  key: string;
  agentKey: string;
  parentStepKey: string | null;
  promptSeq: number | null;
  kind: StepKind;
  /** The check this step ran; the one that failed when it ran several. */
  family: CheckFamily | null;
  /** How each check went, when one command ran several and it is known. */
  checks: Array<[CheckFamily, string]> | null;
  tool: string | null;
  label: string | null;
  command: string | null;
  startMs: number;
  endMs: number | null;
  result: string | null;
  linesAdded: number;
  linesRemoved: number;
  files: FileTouch[];
  info: StepInfo | null;
}
/** The steps between two things the agent said. `title` is its own sentence, empty when it said nothing. */
export interface Chapter { seq: number; title: string; say: string; keys: string[] }
export interface FlowPrompt { seq: number; startMs: number; endMs: number | null; text: string; interrupted: boolean; answer: { at: number; text: string } | null }
/** The agent's own to-do list, as it last wrote it. */
export interface Plan { at: number; items: Array<{ text: string; status: 'pending' | 'in_progress' | 'completed' }> }
export interface Flow { prompts: FlowPrompt[]; steps: FlowStep[]; chapters: Chapter[]; plan: Plan | null; sourceMissing: boolean }

interface Note { at: number; title: string; text: string; plan: boolean }
type PlanItem = { content?: unknown; status?: unknown };
type Obj = Record<string, any>;

const MAX_SAY = 8000;
const MAX_COMMAND = 500;
/** The main screen only needs the current prompt, so it starts this far from the end of a log, or further when the prompt is longer. */
const TAIL = 4 * 1024 * 1024;

const plainText = (t: string): string => t
  .replace(/^\s*\|.*$/gm, ' ').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/^[#>\-*\s\d.]+(?=\S)/gm, '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim();

/** The first sentence, or the first few when that one is very short. */
export function titleOf(text: string): string {
  const parts = plainText(text).split(/(?<=[.!?:])\s+(?=\S)/);
  let out = parts.shift() ?? '';
  while (out.length < 28 && parts.length) out += ` ${parts.shift()}`;
  out = out.replace(/[:.]$/, '');
  return out.length > 150 ? `${out.slice(0, 147).replace(/\s\S*$/, '')}…` : out;
}

/* ---------- what the agent said and did, read from the log as it grows ---------- */

interface Scan { size: number; offset: number; notes: Note[]; facts: Map<string, StepInfo>; plan: PlanItem[]; planAt: number; doing: string }
const scans = new Map<string, Scan>();

function planNote(scan: Scan, line: string): void {
  let o: Obj;
  try { o = JSON.parse(line); } catch { return; }
  const at = Date.parse(o?.timestamp ?? '');
  const content = o?.message?.content;
  if (!Number.isFinite(at) || !Array.isArray(content) || o.isSidechain) return;
  for (const c of content) {
    if (c?.type !== 'tool_use' || typeof c.name !== 'string' || !/^TodoWrite$|__(?:update_plan|wrap_up)$/.test(c.name)) continue;
    const i: Obj = c.input ?? {};
    scan.planAt = at;
    // The app checks the list off when the agent wraps up.
    if (c.name.endsWith('wrap_up')) { for (const x of scan.plan) x.status = 'completed'; continue; }
    if (Array.isArray(i.todos)) i.items = i.todos;
    if (Array.isArray(i.items)) scan.plan = i.items.map((x: PlanItem) => ({ ...x }));
    else if (i.advance === true) {
      const cur = scan.plan.find((x) => x.status === 'in_progress');
      if (cur) cur.status = 'completed';
      const next = scan.plan.find((x) => x.status === 'pending');
      if (next) next.status = 'in_progress';
    } else {
      for (const n of Array.isArray(i.done) ? i.done : []) if (scan.plan[n - 1]) scan.plan[n - 1]!.status = 'completed';
      if (scan.plan[i.start - 1]) scan.plan[i.start - 1]!.status = 'in_progress';
    }
    const doing = scan.plan.find((x) => x.status === 'in_progress')?.content;
    if (typeof doing === 'string' && doing !== scan.doing) {
      scan.doing = doing;
      scan.notes.push({ at, title: titleOf(maskSecrets(doing)), text: '', plan: true });
    }
  }
}

function addLines(scan: Scan, harness: Harness, text: string): void {
  for (const line of text.split('\n')) {
    if (harness === 'claude' && /(?:update_plan|wrap_up|TodoWrite)"/.test(line)) planNote(scan, line);
    addFacts(scan.facts, harness, line);
    const m = messageOf(harness, line);
    if (m?.role !== 'agent' || m.at === null) continue;
    const said = maskSecrets(m.text);
    const title = titleOf(said);
    if (title !== '') scan.notes.push({ at: m.at, title, text: said.length > MAX_SAY ? `${said.slice(0, MAX_SAY)}…` : said, plan: false });
  }
}

/** Where to start reading so that everything after `since` is covered. Screenshots can make one prompt many megabytes long. */
function startOf(fd: number, end: number, since: number): number {
  const head = Buffer.alloc(256 * 1024);
  for (let back = TAIL; back < end; back *= 2) {
    // The first time in this stretch tells whether it reaches back far enough.
    for (let at = end - back; at < end; at += head.length) {
      const found = /"timestamp":"([^"]{20,32})"/.exec(head.toString('latin1', 0, readSync(fd, head, 0, head.length, at)));
      if (!found) continue;
      if (Date.parse(found[1]!) < since) return end - back;
      break;
    }
  }
  return 0;
}

/** Everything the agent said in one log, or at least since a moment, and facts about its steps. Later calls read only what was added. Null when the log cannot be read. */
function scanFile(db: Db, file: string, harness: Harness, since: number | null): Scan | null {
  const id = `${since === null ? 'all' : 'tail'}|${file}`;
  const fileSize = statSync(file, { throwIfNoEntry: false })?.size;
  const size = fileSize ?? archivedSize(db, file);
  if (size === null) { scans.delete(id); return null; }
  const whole = fileSize === undefined || isCompressed(file);
  try {
    let scan = scans.get(id);
    if (!scan || size < scan.size || (whole && size !== scan.size)) {
      scan = { size: -1, offset: 0, notes: [], facts: new Map(), plan: [], planAt: 0, doing: '' };
      if (scans.size > 200) scans.clear();
      scans.set(id, scan);
    }
    if (scan.size === size) return scan;
    if (fileSize === undefined) addLines(scan, harness, readLog(db, file));
    else if (whole) addLines(scan, harness, readDecompressedSync(file).toString('utf8'));
    else {
      const fd = openSync(file, 'r');
      try {
        const end = fstatSync(fd).size;
        const from = since !== null && scan.size < 0 ? startOf(fd, end, since) : scan.offset;
        const cut = scan.size < 0 && from > 0;
        const buf = Buffer.alloc(end - from);
        const read = buf.subarray(0, readSync(fd, buf, 0, buf.length, from));
        // Only whole lines: the last one may still be being written.
        const last = read.lastIndexOf(0x0a) + 1;
        const first = cut ? read.indexOf(0x0a) + 1 : 0;
        if (last > first) addLines(scan, harness, read.subarray(first, last).toString('utf8'));
        scan.offset = from + last;
      } finally {
        closeSync(fd);
      }
    }
    scan.size = size;
    return scan;
  } catch {
    scans.delete(id);
    return null;
  }
}

/** The same for a session. The whole of it can be in several logs; the newest one holds the current prompt. */
function scanOf(db: Db, sessionId: string, since: number | null): Scan | null {
  const newest = logOf(db, sessionId, '');
  const files = since === null ? logsOf(db, sessionId, '') : newest === null ? [] : [newest];
  const parts = files.map((f) => scanFile(db, f, harnessOf(sessionId), since)).filter((s) => s !== null);
  if (parts.length < 2) return parts[0] ?? null;
  const planned = parts.findLast((s) => s.plan.length > 0) ?? parts.at(-1)!;
  return { ...planned, notes: parts.flatMap((s) => s.notes), facts: new Map(parts.flatMap((s) => [...s.facts])) };
}

/** Facts about the type checks of subagents, from their own logs: `tsc | tail` exits 0 whatever tsc found. */
function withSubagents(db: Db, sessionId: string, rows: StepRow[], facts: Map<string, StepInfo> | undefined): Map<string, StepInfo> | undefined {
  const checks = rows.filter((s) => s.agentKey !== '' && s.result === 'ok' && kindOf(s).families.includes('types'));
  if (checks.length === 0) return facts;
  const harness = harnessOf(sessionId);
  const out = new Map(facts);
  for (const agent of new Set(checks.map((s) => s.agentKey))) {
    for (const file of logsOf(db, sessionId, agent)) {
      const own = scanFile(db, file, harness, null)?.facts;
      for (const s of checks) {
        // A step of a Codex or OpenCode child has the child in front of its key.
        const info = s.agentKey === agent ? own?.get(harness === 'claude' ? s.key : s.key.slice(agent.length + 1)) : undefined;
        if (info) out.set(s.key, info);
      }
    }
  }
  return out;
}

/** Messages, and the agent's plan steps where it changed step without saying so. */
const titled = (notes: Note[]): Note[] => {
  const said = notes.filter((n) => !n.plan);
  return notes.filter((n) => !n.plan || !said.some((m) => m.at >= n.at - 90_000 && m.at <= n.at + 3000)).sort((a, b) => a.at - b.at);
};

/* ---------- steps to chapters ---------- */

function kindOf(s: StepRow): { kind: StepKind; families: CheckFamily[] } {
  if (s.type === 'command' || s.isTest) {
    const families = s.command === null ? [] : checksOf(s.command);
    if (s.isTest && !families.includes('test')) families.unshift('test');
    return { kind: families.length ? 'check' : 'command', families };
  }
  if (s.type === 'edit' || s.type === 'read' || s.type === 'subagent') return { kind: s.type, families: [] };
  const tool = s.tool ?? '';
  if (/browser|chrome|navigate|screenshot/i.test(tool) || tool === 'js') return { kind: 'browser', families: [] };
  return { kind: /web[._]?search|WebFetch/i.test(tool) ? 'web' : 'tool', families: [] };
}

/** How each check of one command went. The command has one exit code, so the output decides; what it leaves open is left out. */
function verdicts(families: CheckFamily[], result: string | null, info: StepInfo | null): Array<[CheckFamily, string]> {
  // `tsc | tail` exits 0 whatever tsc found.
  const typesBroke = families.includes('types') && !!info?.broken;
  if (result !== 'ok' && result !== 'failed') return [];
  if (result === 'ok') return families.map((f) => [f, f === 'types' && typesBroke ? 'failed' : 'ok']);
  if (families.length === 1) return [[families[0]!, 'failed']];
  const out: Array<[CheckFamily, string]> = [];
  if (families.includes('test') && (info?.passed !== undefined || info?.failed !== undefined)) out.push(['test', info.failed ? 'failed' : 'ok']);
  if (typesBroke) out.push(['types', 'failed']);
  return out.some(([, r]) => r === 'failed') ? out : [...out.filter(([f]) => f !== families[0]), [families[0]!, 'failed']];
}

const flowSteps = (rows: StepRow[], facts: Map<string, StepInfo> | undefined): FlowStep[] => rows.filter((s) => s.startMs !== null && !isHousekeeping(s.tool)).map((s) => {
  const info = facts?.get(s.key) ?? null;
  // A check that only started in the background has not passed.
  const { kind, families } = info?.background ? { kind: 'command' as const, families: [] } : kindOf(s);
  const checks = verdicts(families, s.result, info);
  const broke = checks.find(([, r]) => r === 'failed');
  return {
    key: s.key, agentKey: s.agentKey, parentStepKey: s.parentStepKey, promptSeq: s.promptSeq, kind, family: broke?.[0] ?? families[0] ?? null, checks: families.length > 1 ? checks : null, tool: s.tool, label: s.label,
    command: s.command === null ? null : s.command.slice(0, MAX_COMMAND), startMs: s.startMs!, endMs: s.endMs,
    result: broke ? 'failed' : s.result,
    linesAdded: s.linesAdded, linesRemoved: s.linesRemoved, files: s.files, info,
  };
});

const stepsOf = (db: Db, id: string, rows: StepRow[], facts: Map<string, StepInfo> | undefined): FlowStep[] => flowSteps(rows, withSubagents(db, id, rows, facts));

/** Splits the main agent's steps of one prompt wherever the agent said something new. */
function chaptersOf(seq: number, promptStart: number, steps: FlowStep[], notes: Note[]): Chapter[] {
  const own = steps.filter((s) => s.agentKey === '' && s.promptSeq === seq);
  if (own.length === 0) return [];
  const said = notes.filter((n) => n.at >= promptStart - 1000 && n.at <= own.at(-1)!.startMs);
  const out: Chapter[] = [];
  let at = -1;
  for (const s of own) {
    let next = at;
    while (said[next + 1] && said[next + 1]!.at <= s.startMs) next++;
    if (out.length === 0 || next !== at) {
      at = next;
      const n = said[at];
      out.push({ seq, title: n?.title ?? '', say: n ? plainText(n.text).slice(0, 600) : '', keys: [] });
    }
    out.at(-1)!.keys.push(s.key);
  }
  return out;
}

const planOf = (scan: Scan | null): Plan | null => {
  const items = (scan?.plan ?? []).filter((x) => typeof x.content === 'string').map((x): Plan['items'][number] => ({
    text: maskSecrets(x.content as string).slice(0, 200),
    status: x.status === 'completed' || x.status === 'in_progress' ? x.status : 'pending',
  }));
  return items.length ? { at: scan!.planAt, items } : null;
};

/** A whole session as prompts, chapters and steps. */
export function sessionFlow(db: Db, id: string): Flow {
  const found = scanOf(db, id, null);
  const steps = stepsOf(db, id, sessionSteps(db, id), found?.facts).map((s) => (s.promptSeq === null ? { ...s, promptSeq: 0 } : s));
  const notes = titled(found?.notes ?? []);
  const rows = sessionPrompts(db, id).filter((p) => p.startMs !== null);
  const prompts = rows.map((p, i): FlowPrompt => {
    const last = steps.findLast((s) => s.agentKey === '' && s.promptSeq === p.seq)?.startMs ?? p.startMs!;
    const next = rows[i + 1]?.startMs ?? Infinity;
    const a = notes.findLast((n) => !n.plan && n.at >= last && n.at < next);
    return { seq: p.seq, startMs: p.startMs!, endMs: p.endMs, text: p.firstLine ?? '', interrupted: p.interrupted, answer: a ? { at: a.at, text: a.text } : null };
  });
  // A session can work before its first prompt: a hook or a script started it. Real prompts count from 1.
  const early = steps.filter((s) => s.promptSeq === 0);
  if (early.length > 0) {
    prompts.unshift({ seq: 0, startMs: early[0]!.startMs, endMs: Math.max(...early.map((s) => s.endMs ?? s.startMs)), text: 'Started without a prompt', interrupted: false, answer: null });
  }
  return { prompts, steps, chapters: prompts.flatMap((p) => chaptersOf(p.seq, p.startMs, steps, notes)), plan: planOf(found), sourceMissing: found === null };
}

/** The flow of one prompt of an open session, for the main screen. */
export function promptFlow(db: Db, id: string, seq: number, startMs: number | null): { steps: FlowStep[]; chapters: Chapter[]; plan: Plan | null } {
  const found = scanOf(db, id, startMs ?? 0);
  const steps = stepsOf(db, id, sessionSteps(db, id, seq), found?.facts);
  const plan = planOf(found);
  // A list from an earlier prompt says nothing about this one.
  return { steps, chapters: chaptersOf(seq, startMs ?? 0, steps, titled(found?.notes ?? [])), plan: plan && plan.at >= (startMs ?? 0) ? plan : null };
}
