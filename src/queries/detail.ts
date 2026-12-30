import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../db/db.js';
import { archivedSize, readLog } from '../archive.js';
import { isCompressed } from '../adapters/compressed.js';
import type { Harness } from '../model/types.js';
import { opencodeOutput } from '../adapters/opencode/parse.js';
import { maskBlocks, maskSecrets, ownWords } from '../model/mask.js';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

export const harnessOf = (sessionId: string): Harness => sessionId.slice(0, sessionId.indexOf(':')) as Harness;

const MAX_TEXT = 40_000;
const TAIL_BYTES = 768 * 1024;

export interface Clip { text: string; cut: boolean }
export interface FileDiff { path: string; lines: string[]; cut: boolean }
export interface StepDetail { key: string; input: Clip | null; output: Clip | null; diffs: FileDiff[]; sourceMissing: boolean }
export interface Message { at: number | null; role: 'user' | 'agent'; text: string }

/** Masked, and cut in the middle: the start says what ran, the end how it went. */
function clip(s: string | null): Clip | null {
  if (s === null || s === '') return null;
  const t = maskSecrets(s);
  if (t.length <= MAX_TEXT) return { text: t, cut: false };
  return { text: `${t.slice(0, MAX_TEXT / 2)}\n…\n${t.slice(-MAX_TEXT / 2)}`, cut: true };
}

const parse = (l: string | undefined): Obj | null => {
  try { const v: unknown = JSON.parse(l ?? ''); return isObj(v) ? v : null; } catch { return null; }
};

interface Log { path: string; present: number }
/** Every log of an agent that can still be read, from its file or from the archive, oldest first. */
function readable(db: Db, sessionId: string, agentKey: string): Log[] {
  return db.prepare(`SELECT path, present FROM source_file s WHERE session_id = ? AND COALESCE(agent_key, '') = ?
      AND (present = 1 OR EXISTS (SELECT 1 FROM archive.log a WHERE a.path = s.path)) ORDER BY mtime_ms, path`).all(sessionId, agentKey) as unknown as Log[];
}

/** Every log of an agent, oldest first: a resumed Codex session goes on in a new file. */
export function logsOf(db: Db, sessionId: string, agentKey: string): string[] {
  const all = readable(db, sessionId, agentKey);
  // Codex moves and compresses a finished log. The copy of the earlier file says the same once more.
  const name = (l: Log): string => path.basename(l.path).replace(/\.zst$/, '');
  return all.filter((l, i) => l.present === 1 || !all.some((o, k) => k !== i && name(o) === name(l) && (o.present === 1 || k > i))).map((l) => l.path);
}

/** The newest log of an agent. */
export function logOf(db: Db, sessionId: string, agentKey: string): string | null {
  return logsOf(db, sessionId, agentKey).at(-1) ?? null;
}

/** The log that holds a step. The index keeps the path masked, so it is looked up among the logs of its agent. */
function logOfStep(db: Db, sessionId: string, agentKey: string, source: string | null): string | null {
  return readable(db, sessionId, agentKey).find((l) => maskSecrets(l.path) === source)?.path ?? null;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((c) => (isObj(c) && typeof c.text === 'string' ? c.text : isObj(c) && c.type === 'image' ? '[image]' : '')).filter(Boolean).join('\n');
}

const MAX_DIFF = 600;
function diffOf(path: string, text: string[]): FileDiff {
  const safe = maskBlocks(text.join('\n')).split('\n');
  return { path: maskSecrets(path), lines: safe.slice(0, MAX_DIFF).map(maskSecrets), cut: safe.length > MAX_DIFF };
}

const linesOf = (s: string, sign: string): string[] => {
  const l = s.split('\n');
  if (l.at(-1) === '') l.pop();
  return l.map((x) => sign + x);
};

function claudeStep(key: string, lines: string[], from: number): Omit<StepDetail, 'sourceMissing'> {
  const calls = parse(lines[from - 1])?.message?.content;
  const use = Array.isArray(calls) ? calls.find((c) => isObj(c) && c.id === key) as Obj | undefined : undefined;
  const input: Obj = isObj(use?.input) ? use.input : {};
  const diffs: FileDiff[] = [];
  let output: string | null = null;
  for (let i = from; i < lines.length; i++) {
    if (!lines[i]!.includes(key)) continue;
    const o = parse(lines[i]);
    const content = o?.message?.content;
    const res = Array.isArray(content) ? content.find((c) => isObj(c) && c.type === 'tool_result' && c.tool_use_id === key) as Obj | undefined : undefined;
    if (!res) continue;
    output = textOf(res.content);
    const tur = o!.toolUseResult;
    if (isObj(tur) && typeof tur.filePath === 'string') {
      if (tur.type === 'create' && typeof tur.content === 'string') diffs.push(diffOf(tur.filePath, linesOf(tur.content, '+')));
      else if (Array.isArray(tur.structuredPatch)) {
        diffs.push(diffOf(tur.filePath, tur.structuredPatch.flatMap((h: Obj) =>
          [`@@ line ${h?.newStart ?? '?'}`, ...(Array.isArray(h?.lines) ? h.lines.filter((l: unknown) => typeof l === 'string') : [])])));
      }
    }
    break;
  }
  const shown = str(input.command) ?? (Object.keys(input).length ? JSON.stringify(input, null, 2) : null);
  return { key, input: clip(shown), output: diffs.length ? null : clip(output), diffs };
}

function codexStep(key: string, line: string | undefined, command: string | null): Omit<StepDetail, 'sourceMissing'> {
  const it: Obj = parse(line)?.payload?.item ?? {};
  const diffs: FileDiff[] = [];
  for (const [p, ch] of Object.entries(isObj(it.changes) ? it.changes : {})) {
    if (!isObj(ch)) continue;
    if (typeof ch.unified_diff === 'string') diffs.push(diffOf(str(ch.move_path) ?? p, linesOf(ch.unified_diff, '')));
    else if (typeof ch.content === 'string') diffs.push(diffOf(p, linesOf(ch.content, ch.type === 'delete' ? '-' : '+')));
  }
  const args = it.arguments ?? it.query ?? it.revisedPrompt;
  const input = command ?? (args === undefined ? null : typeof args === 'string' ? args : JSON.stringify(args, null, 2));
  const results = Array.isArray(it.results)
    ? it.results.filter(isObj).map((r) => [r.title, r.url].filter((x) => typeof x === 'string').join('\n')).join('\n\n') : null;
  const output = str(it.aggregated_output) ?? (isObj(it.result) ? textOf(it.result.content) : results);
  return { key, input: clip(input), output: diffs.length ? null : clip(output), diffs };
}

function opencodeStep(key: string, line: string | undefined, command: string | null): Omit<StepDetail, 'sourceMissing'> {
  const d: Obj = parse(line)?.data ?? {};
  // A command that the user typed is a message of its own, without a tool around it.
  if (!isObj(d.state)) return { key, input: clip(command), output: clip(str(d.output?.output)), diffs: [] };
  const input: Obj = isObj(d.state.input) ? d.state.input : {};
  const target = str(input.path) ?? str(input.filePath) ?? '';
  const diffs: FileDiff[] = [];
  if (d.state.status === 'completed') {
    const files = Array.isArray(d.state.metadata?.files) ? d.state.metadata.files.filter((f: unknown) => isObj(f) && typeof f.patch === 'string') as Obj[] : [];
    for (const f of files) {
      const lines = linesOf(f.patch, '');
      const first = lines.findIndex((l) => l.startsWith('@@')); // above it stand only the names
      diffs.push(diffOf(files.length === 1 && target ? target : str(f.file) ?? target, first < 0 ? lines : lines.slice(first)));
    }
    if (files.length === 0 && d.name === 'write' && typeof input.content === 'string') diffs.push(diffOf(target, linesOf(input.content, '+')));
  }
  const shown = command ?? (Object.keys(input).length ? JSON.stringify(input, null, 2) : null);
  return { key, input: clip(shown), output: diffs.length ? null : clip(opencodeOutput(d.state)), diffs };
}

function stepIn(sessionId: string, key: string, lines: string[], line: number, command: string | null): Omit<StepDetail, 'sourceMissing'> {
  switch (harnessOf(sessionId)) {
    case 'claude': return claudeStep(key, lines, line);
    case 'opencode': return opencodeStep(key, lines[line - 1], command);
    default: return codexStep(key, lines[line - 1], command);
  }
}

/** What a step was given, what it returned and what it changed, read from the harness's own log or its archived copy. Null for an unknown step. */
export function stepDetail(db: Db, sessionId: string, key: string): StepDetail | null {
  const r = db.prepare('SELECT agent_key, command, source_path, source_line FROM step WHERE session_id = ? AND key = ?').get(sessionId, key) as
    { agent_key: string | null; command: string | null; source_path: string | null; source_line: number } | undefined;
  if (!r) return null;
  const file = logOfStep(db, sessionId, r.agent_key ?? '', r.source_path);
  const missing: StepDetail = { key, input: clip(r.command), output: null, diffs: [], sourceMissing: true };
  if (file === null) return missing;
  try {
    const lines = readLog(db, file).split('\n');
    const d = stepIn(sessionId, key, lines, r.source_line, r.command);
    return { ...d, sourceMissing: false };
  } catch {
    return missing;
  }
}

export interface FileEdit { key: string; at: number | null; diff: FileDiff }

/** Every change that edit tools made to one file in a session, oldest first. Only the newest `limit` are read. */
export function fileEdits(db: Db, sessionId: string, wanted: string, limit = 60): { total: number; edits: FileEdit[]; sourceMissing: boolean } {
  const steps = db.prepare(`SELECT s.key, COALESCE(s.agent_key, '') AS agent, s.command, s.source_path AS source, s.source_line AS line, s.start_ms AS at FROM step s
      WHERE s.session_id = ? AND COALESCE(s.result, '') <> 'failed' AND EXISTS (SELECT 1 FROM step_file f WHERE f.session_id = s.session_id AND f.step_key = s.key AND f.path = ? AND f.op <> 'read')
      ORDER BY s.start_ms, s.key`).all(sessionId, wanted) as Array<{ key: string; agent: string; command: string | null; source: string | null; line: number; at: number | null }>;
  const logs = new Map<string | null, string[] | null>();
  const edits: FileEdit[] = [];
  const same = (p: string): boolean => p.replaceAll('\\', '/').toLowerCase() === wanted.replaceAll('\\', '/').toLowerCase();
  for (const s of steps.slice(-limit)) {
    if (!logs.has(s.source)) {
      const file = logOfStep(db, sessionId, s.agent, s.source);
      let lines: string[] | null = null;
      try { lines = file === null ? null : readLog(db, file).split('\n'); } catch { /* gone since */ }
      logs.set(s.source, lines);
    }
    const lines = logs.get(s.source);
    if (!lines) continue;
    const d = stepIn(sessionId, s.key, lines, s.line, s.command);
    const diff = d.diffs.find((x) => same(x.path)) ?? (d.diffs.length === 1 ? d.diffs[0] : undefined);
    if (diff) edits.push({ key: s.key, at: s.at, diff });
  }
  return { total: steps.length, edits, sourceMissing: steps.length > 0 && [...logs.values()].every((l) => l === null) };
}

const MESSAGE_SIGNS: Record<Harness, string[]> = { claude: ['"text"', '"type":"user"'], codex: ['AgentMessage', 'UserMessage'], opencode: ['"kind":"text"', '"kind":"user"'] };
/** The message on one log line, or null. */
export function messageOf(harness: Harness, line: string): Message | null {
  // Most lines are tool traffic; skip them without parsing.
  if (!MESSAGE_SIGNS[harness].some((s) => line.includes(s))) return null;
  const o = parse(line);
  if (!o) return null;
  const t = Date.parse(str(o.timestamp) ?? '');
  const at = Number.isFinite(t) ? t : null;
  if (harness === 'opencode') {
    const user = o.type === 'message' && o.kind === 'user';
    if (!user && !(o.type === 'part' && o.kind === 'text')) return null;
    const text = (str(o.data?.text) ?? '').trim();
    return text === '' ? null : { at, role: user ? 'user' : 'agent', text };
  }
  if (harness === 'codex') {
    const it = o.payload?.item;
    if (o.payload?.type !== 'item_completed' || !isObj(it) || (it.type !== 'AgentMessage' && it.type !== 'UserMessage')) return null;
    const text = textOf(it.content).trim();
    return text === '' || (it.type === 'UserMessage' && /^<[a-z][a-z0-9_]*>/.test(text)) ? null : { at, role: it.type === 'AgentMessage' ? 'agent' : 'user', text };
  }
  if (o.isSidechain || o.isMeta || o.isCompactSummary) return null;
  const c = o.message?.content;
  if (o.type === 'assistant') {
    if (!Array.isArray(c) || o.message.model === '<synthetic>') return null;
    const text = textOf(c.filter((x) => isObj(x) && x.type === 'text')).trim();
    return text === '' ? null : { at, role: 'agent', text };
  }
  if (o.type !== 'user' || (o.turnOrigin !== undefined && o.turnOrigin !== 'human' && o.turnOrigin !== 'sdk')) return null;
  if (Array.isArray(c) && c.some((x) => isObj(x) && x.type === 'tool_result')) return null;
  const text = ownWords(textOf(c)).trim();
  return text === '' || text.startsWith('<') || text.startsWith('[Request interrupted') ? null : { at, role: 'user', text };
}

/** The conversation without tool traffic, oldest first; at most `limit` of the newest messages. */
export function sessionMessages(db: Db, sessionId: string, limit = 300): { total: number; messages: Message[]; sourceMissing: boolean } {
  const harness = harnessOf(sessionId);
  const all: Message[] = [];
  let read = 0;
  for (const file of logsOf(db, sessionId, '')) {
    try {
      for (const l of readLog(db, file).split('\n')) { const m = messageOf(harness, l); if (m) all.push(m); }
      read++;
    } catch { /* gone since */ }
  }
  return { total: all.length, messages: all.slice(-limit).map((m) => ({ ...m, text: clip(m.text)!.text })), sourceMissing: read === 0 };
}

const tails = new Map<string, { size: number; message: Message | null }>();

function remember(file: string, size: number, message: Message | null): Message | null {
  if (tails.size > 200) tails.clear();
  tails.set(file, { size, message });
  return message;
}
function lastIn(sessionId: string, lines: string[]): Message | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = messageOf(harnessOf(sessionId), lines[i]!);
    if (m?.role === 'agent') return { ...m, text: maskSecrets(m.text).slice(0, 4000) };
  }
  return null;
}
function lastArchived(db: Db, sessionId: string, file: string): Message | null {
  const size = archivedSize(db, file);
  if (size === null) return null;
  const known = tails.get(file);
  return known?.size === size ? known.message : remember(file, size, lastIn(sessionId, readLog(db, file).split('\n')));
}

/** The last thing the agent said, from the end of its log. Remembered until the log grows. */
export function lastAgentMessage(db: Db, sessionId: string): Message | null {
  const file = logOf(db, sessionId, '');
  if (file === null || isCompressed(file)) return null;
  let fd: number;
  try { fd = openSync(file, 'r'); } catch { return lastArchived(db, sessionId, file); }
  try {
    const { size } = fstatSync(fd);
    const known = tails.get(file);
    if (known?.size === size) return known.message;
    const from = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(size - from);
    const n = readSync(fd, buf, 0, buf.length, from);
    const lines = buf.subarray(0, n).toString('utf8').split('\n');
    if (from > 0) lines.shift(); // starts mid-line
    return remember(file, size, lastIn(sessionId, lines) ?? known?.message ?? null);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
