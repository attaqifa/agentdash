import type { Db } from '../db/db.js';
import type { Harness } from '../model/types.js';
import { claudeInput, claudeItems, claudeResult, claudeStep } from './claude.js';
import { codexItems, codexStep } from './codex.js';
import { LineReader, LogRemoved } from './lines.js';
import type { FileDiff, StepContent, TranscriptItem } from './types.js';

const PAGE_ITEMS = 150;
const READ_BYTES = 4 * 1024 * 1024;
const MAX_CHANGES = 40;

/** Why there is nothing to show: the harness deleted the log, or the log does not hold this. */
export type Missing = 'log_removed' | 'not_recorded';
export type Content<T> = ({ missing: null } & T) | { missing: Missing };

export interface TranscriptPage {
  items: TranscriptItem[];
  /** The last log line read. Asking again with `after` set to it returns only what is new. */
  lastLine: number;
  more: boolean;
}

const harnessOf = (id: string) => id.slice(0, id.indexOf(':')) as Harness;

async function orMissing<T>(read: () => Promise<Content<T>>): Promise<Content<T>> {
  try {
    return await read();
  } catch (e) {
    if (e instanceof LogRemoved) return { missing: 'log_removed' };
    throw e;
  }
}

/** One prompt with everything that followed it, or a whole subagent, in the order it happened. */
export function transcript(db: Db, reader: LineReader, id: string, at: { prompt: number } | { agent: string }, after = 0): Promise<Content<TranscriptPage>> {
  return orMissing<TranscriptPage>(async () => {
    const agent = 'agent' in at ? at.agent : '';
    let path: string;
    let from = 1;
    let to = Infinity;
    if ('prompt' in at) {
      const p = db.prepare('SELECT source_path AS path, source_line AS line FROM prompt WHERE session_id = ? AND seq = ?').get(id, at.prompt) as { path: string | null; line: number | null } | undefined;
      if (!p || p.path === null || p.line === null) return { missing: 'not_recorded' };
      const next = db.prepare('SELECT min(source_line) AS line FROM prompt WHERE session_id = ? AND source_path = ? AND source_line > ?').get(id, p.path, p.line) as { line: number | null };
      path = p.path;
      from = p.line;
      if (next.line !== null) to = next.line - 1;
    } else {
      const f = db.prepare("SELECT path FROM source_file WHERE session_id = ? AND agent_key = ? AND agent_key <> '' ORDER BY present DESC, path LIMIT 1").get(id, agent) as { path: string } | undefined;
      if (!f) return { missing: 'not_recorded' };
      path = f.path;
    }
    const first = from;
    const claude = harnessOf(id) === 'claude';
    const itemsOf = (raw: string, line: number) => {
      const asked = agent !== '' || line === first;
      return claude ? claudeItems(raw, line, asked) : codexItems(raw, line, asked, agent === '' ? '' : `${agent}:`);
    };
    from = Math.max(from, after + 1);
    const items: TranscriptItem[] = [];
    while (items.length < PAGE_ITEMS && from <= to) {
      const lines = await reader.read(path, from, to, READ_BYTES);
      if (lines.length === 0) return { missing: null, items, lastLine: from - 1, more: false };
      for (const raw of lines) {
        items.push(...itemsOf(raw, from));
        from++;
        if (items.length >= PAGE_ITEMS) break;
      }
    }
    return { missing: null, items, lastLine: from - 1, more: from <= Math.min(to, await reader.count(path)) };
  });
}

interface StepSource { key: string; path: string | null; line: number | null; end: number | null; agent: string | null }

async function readStep(reader: LineReader, harness: Harness, s: StepSource): Promise<StepContent | null> {
  if (s.path === null || s.line === null) return null;
  const [raw] = await reader.read(s.path, s.line, s.line);
  if (raw === undefined) return null;
  if (harness === 'codex') return codexStep(raw);
  const call = claudeInput(raw, s.key);
  let end = claudeResult(raw, s.key);
  // The result is on a later line, usually one of the next few. A step that still runs has none.
  for (let from = s.line + 1; end === null && s.end !== null;) {
    const lines = await reader.read(s.path, from, from + 499, READ_BYTES);
    if (lines.length === 0) break;
    for (const l of lines) if ((end = claudeResult(l, s.key)) !== null) break;
    from += lines.length;
  }
  return call === null && end === null ? null : claudeStep(call, end);
}

const SOURCE = 'key, source_path AS path, source_line AS line, end_ms AS end, agent_key AS agent';

/** What a step was asked and what came back, read from the log now and stored nowhere. */
export function stepContent(db: Db, reader: LineReader, id: string, key: string): Promise<Content<StepContent>> {
  return orMissing<StepContent>(async () => {
    const s = db.prepare(`SELECT ${SOURCE} FROM step WHERE session_id = ? AND key = ?`).get(id, key) as unknown as StepSource | undefined;
    const got = s ? await readStep(reader, harnessOf(id), s) : null;
    return got ? { missing: null, ...got } : { missing: 'not_recorded' };
  });
}

export interface FileChange { stepKey: string; promptSeq: number | null; atMs: number | null; diff: FileDiff }

/** Every change this session made to one file, oldest first. `more` counts the changes left out. */
export function fileChanges(db: Db, reader: LineReader, id: string, path: string): Promise<Content<{ changes: FileChange[]; more: number }>> {
  return orMissing<{ changes: FileChange[]; more: number }>(async () => {
    const steps = db.prepare(`SELECT s.key, s.source_path AS path, s.source_line AS line, s.end_ms AS end, s.agent_key AS agent, s.prompt_seq AS seq, s.start_ms AS at
        FROM step_file f JOIN step s ON s.session_id = f.session_id AND s.key = f.step_key
        WHERE f.session_id = ? AND f.path = ? AND f.op <> 'read' AND s.result <> 'failed' ORDER BY s.start_ms, s.key`).all(id, path) as unknown as Array<StepSource & { seq: number | null; at: number | null }>;
    const changes: FileChange[] = [];
    for (const s of steps.slice(0, MAX_CHANGES)) {
      const c = await readStep(reader, harnessOf(id), s);
      const diff = c?.diffs.find((d) => d.path === path || d.movedTo === path);
      if (diff) changes.push({ stepKey: s.key, promptSeq: s.seq, atMs: s.at, diff });
    }
    if (changes.length === 0) return { missing: 'not_recorded' };
    return { missing: null, changes, more: Math.max(0, steps.length - MAX_CHANGES) };
  });
}
