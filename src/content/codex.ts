import type { FileDiff, StepContent, TranscriptItem } from './types.js';
import { codexCommandText } from '../model/commands.js';
import { argsText, createdHunks, fileDiff, isObj, parseUnified, str, textFor, textParts } from './text.js';

function itemOf(raw: string): { item: Record<string, any>; atMs: number | null } | null {
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!isObj(o) || !isObj(o.payload) || o.payload.type !== 'item_completed' || !isObj(o.payload.item)) return null;
  const t = typeof o.payload.started_at_ms === 'number' ? o.payload.started_at_ms : Date.parse(o.timestamp);
  return { item: o.payload.item, atMs: Number.isFinite(t) ? t : null };
}

const STEPS = new Set(['CommandExecution', 'FileChange', 'McpToolCall', 'Extension']);

/** What one Codex rollout line shows in a transcript. `keyPrefix` is what the index puts before a subagent's step ids. */
export function codexItems(raw: string, line: number, isPrompt: boolean, keyPrefix: string): TranscriptItem[] {
  if (raw.includes('"turn_aborted"') || raw.includes('"compacted"')) {
    try {
      const o = JSON.parse(raw) as { type?: string; timestamp?: string; payload?: { type?: string } };
      const at = { line, atMs: Date.parse(o.timestamp ?? '') || null };
      if (o.type === 'compacted') return [{ ...at, kind: 'notice', what: 'compacted' }];
      if (o.type === 'event_msg' && o.payload?.type === 'turn_aborted') return [{ ...at, kind: 'notice', what: 'interrupted' }];
    } catch { return []; }
  }
  const got = itemOf(raw);
  if (!got) return [];
  const { item, atMs } = got;
  const at = { line, atMs };
  const id = str(item.id) ?? `L${line}`;
  if (STEPS.has(item.type) || (item.type === 'SubAgentActivity' && item.kind === 'started')) return [{ ...at, kind: 'step', stepKey: keyPrefix + id }];
  if (item.type === 'UserMessage') {
    if (!isPrompt) return [];
    const images = Array.isArray(item.content) ? item.content.filter((c: unknown) => isObj(c) && /image/i.test(String(c.type))).length : 0;
    return [{ ...at, kind: 'prompt', body: textFor(textParts(item.content).join('\n')), images }];
  }
  if (item.type === 'AgentMessage') {
    const text = textParts(item.content).join('\n');
    return text.trim() ? [{ ...at, kind: 'reply', body: textFor(text), final: item.phase === 'final_answer' }] : [];
  }
  if (item.type === 'Reasoning') {
    const text = (Array.isArray(item.summary_text) ? item.summary_text : [item.summary_text]).filter((s: unknown) => typeof s === 'string').join('\n');
    return text.trim() ? [{ ...at, kind: 'thinking', body: textFor(text) }] : [];
  }
  return [];
}

function diffsOf(changes: unknown): FileDiff[] {
  if (!isObj(changes)) return [];
  return Object.entries(changes).flatMap(([path, c]): FileDiff[] => {
    if (!isObj(c)) return [];
    if (c.type === 'update') return [fileDiff(path, 'edit', parseUnified(str(c.unified_diff) ?? ''), str(c.move_path))];
    if (c.type === 'add') return [fileDiff(path, 'create', createdHunks(str(c.content) ?? ''))];
    if (c.type === 'delete') return [fileDiff(path, 'delete', createdHunks(str(c.content) ?? '').map((h) => ({ ...h, oldStart: 1, newStart: 0, lines: h.lines.map((l) => '-' + l.slice(1)) })))];
    return [];
  });
}

/** The text of an MCP result: its text parts, or the JSON when it has none. */
function resultText(v: unknown): string {
  const r = isObj(v) && isObj(v.Ok) ? v.Ok : v;
  if (r === null || r === undefined) return '';
  if (typeof r === 'string') return r;
  const parts = isObj(r) ? textParts(r.content) : [];
  return parts.length > 0 ? parts.join('\n') : JSON.stringify(r, null, 2);
}

/** Everything about a Codex step is on the one line that completed it. */
export function codexStep(raw: string): StepContent | null {
  const item = itemOf(raw)?.item;
  if (!item) return null;
  const text = (s: string | null) => (s === null || s === '' ? null : textFor(s));
  switch (item.type) {
    case 'CommandExecution':
      return { input: text(codexCommandText(item.command ?? '')), output: text(str(item.aggregated_output)), diffs: [] };
    case 'FileChange':
      return { input: null, output: text([str(item.stdout), str(item.stderr)].filter(Boolean).join('\n')), diffs: diffsOf(item.changes) };
    case 'McpToolCall':
      return { input: text(argsText(item.arguments ?? {})), output: text(isObj(item.error) ? str(item.error.message) ?? argsText(item.error) : resultText(item.result)), diffs: [] };
    case 'Extension':
      return { input: text(argsText(item.query ?? item.arguments ?? '')), output: text(resultText(item.results ?? item.result)), diffs: [] };
    case 'SubAgentActivity':
      return { input: text(str(item.prompt) ?? str(item.message)), output: null, diffs: [] };
    default:
      return null;
  }
}
