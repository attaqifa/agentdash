import type { FileDiff, Hunk, StepContent, TranscriptItem } from './types.js';
import { argsText, createdHunks, fileDiff, isObj, str, textFor, textParts } from './text.js';

/** The harness puts these in the user's message; the user did not write them. */
const INJECTED = /^\s*<(system-reminder|local-command-caveat|local-command-stdout|local-command-stderr|task-notification|command-name|command-message|command-args|bash-input|bash-stdout|bash-stderr)>/;

const timeOf = (o: Record<string, any>) => {
  const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** What one Claude Code log line shows in a transcript. `prompts` holds the lines that are prompts. */
export function claudeItems(raw: string, line: number, isPrompt: boolean): TranscriptItem[] {
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return []; }
  if (!isObj(o)) return [];
  const at = { line, atMs: timeOf(o) };
  const content = o.message?.content;
  if (o.type === 'user') {
    const texts = textParts(content);
    if (texts.some((t) => t.startsWith('[Request interrupted by user'))) return [{ ...at, kind: 'notice', what: 'interrupted' }];
    if (!isPrompt) return [];
    const images = Array.isArray(content) ? content.filter((c) => isObj(c) && c.type === 'image').length : 0;
    return [{ ...at, kind: 'prompt', body: textFor(texts.filter((t) => !INJECTED.test(t)).join('\n')), images }];
  }
  if (o.type === 'system') return o.subtype === 'compact_boundary' ? [{ ...at, kind: 'notice', what: 'compacted' }] : [];
  if (o.type !== 'assistant') return [];
  const out: TranscriptItem[] = [];
  for (const c of Array.isArray(content) ? content : []) {
    if (!isObj(c)) continue;
    if (c.type === 'text' && str(c.text)?.trim()) out.push({ ...at, kind: 'reply', body: textFor(c.text), final: o.message.stop_reason === 'end_turn' });
    else if (c.type === 'thinking' && str(c.thinking)?.trim()) out.push({ ...at, kind: 'thinking', body: textFor(c.thinking) });
    else if (c.type === 'tool_use' && typeof c.id === 'string') out.push({ ...at, kind: 'step', stepKey: c.id });
  }
  return out;
}

/** The tool call with this id, from the line that made it. */
export function claudeInput(raw: string, id: string): { tool: string; input: Record<string, any> } | null {
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return null; }
  const content = isObj(o) ? o.message?.content : null;
  for (const c of Array.isArray(content) ? content : []) {
    if (isObj(c) && c.type === 'tool_use' && c.id === id) return { tool: str(c.name) ?? '', input: isObj(c.input) ? c.input : {} };
  }
  return null;
}

/** The result of the tool call with this id when the line holds it. */
export function claudeResult(raw: string, id: string): { text: string; result: unknown } | null {
  if (!raw.includes(id) || !raw.includes('tool_result')) return null;
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return null; }
  const content = isObj(o) ? o.message?.content : null;
  const results = (Array.isArray(content) ? content : []).filter((c) => isObj(c) && c.type === 'tool_result');
  const r = results.find((c) => c.tool_use_id === id);
  if (!r) return null;
  return { text: textParts(r.content).join('\n'), result: results.length === 1 ? (o as Record<string, any>).toolUseResult : null };
}

function diffOf(result: unknown): FileDiff | null {
  if (!isObj(result) || !str(result.filePath)) return null;
  if (result.type === 'create' && typeof result.content === 'string') return fileDiff(result.filePath, 'create', createdHunks(result.content));
  if (!Array.isArray(result.structuredPatch)) return null;
  const hunks: Hunk[] = result.structuredPatch.filter((h) => isObj(h) && Array.isArray(h.lines))
    .map((h) => ({ oldStart: h.oldStart ?? 1, newStart: h.newStart ?? 1, lines: h.lines.filter((l: unknown) => typeof l === 'string') }));
  return fileDiff(result.filePath, 'edit', hunks);
}

export function claudeStep(call: ReturnType<typeof claudeInput>, end: ReturnType<typeof claudeResult>): StepContent {
  const diff = diffOf(end?.result);
  const command = str(call?.input.command);
  const r = isObj(end?.result) ? end.result : null;
  // stdout and stderr are kept apart in the log; the text joins them the way the agent saw them.
  const output = end === null ? null : end.text !== '' ? end.text : [str(r?.stdout), str(r?.stderr)].filter(Boolean).join('\n');
  return {
    input: call === null || diff ? null : textFor(command ?? argsText(call.input)),
    // After an edit the harness only repeats the file; the diff says it better.
    output: output === null || output === '' || diff ? null : textFor(output),
    diffs: diff ? [diff] : [],
  };
}
