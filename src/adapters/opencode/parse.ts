import path from 'node:path';
import type { AdapterEvent, FileTouch, LineParser, SourceFile, StepType } from '../../model/types.js';
import { reportsTestFailure } from '../../model/commands.js';

type Obj = Record<string, any>;

export interface OpencodeState {
  cwd?: string;
  /** child session id → the step that started it */
  open: Record<string, string>;
}

const TYPES: Record<string, StepType> = {
  read: 'read', grep: 'read', glob: 'read', list: 'read', edit: 'edit', write: 'edit', patch: 'edit', apply_patch: 'edit', multiedit: 'edit',
  shell: 'command', bash: 'command', subagent: 'subagent', task: 'subagent',
};
/** Tools that agentdash treats in a special way, under the name it knows them by. */
const NAMES: Record<string, string> = { question: 'AskUserQuestion', todowrite: 'TodoWrite' };
const SILENT = new Set(['system', 'skill', 'agent-switched', 'model-switched', 'location-switched']);
/** What OpenCode calls a session until the model has found a title. */
const NO_TITLE = /^(?:New|Child) session\b/;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const ms = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** OpenCode writes a Windows folder with forward slashes, the other harnesses do not. */
const native = (dir: string): string => (/^[A-Za-z]:[\\/]/.test(dir) ? path.win32.normalize(dir) : dir);
function resolveAgainst(cwd: string | undefined, p: string): string {
  if (/^[A-Za-z]:[\\/]/.test(p)) return path.win32.normalize(p);
  if (!cwd) return p;
  return (/^[A-Za-z]:\\/.test(cwd) ? path.win32 : path.posix).resolve(cwd, p);
}
const countLines = (s: string): number => (s === '' ? 0 : s.split('\n').length - (s.endsWith('\n') ? 1 : 0));

/** The text a tool gave back, or why it failed. */
export function opencodeOutput(state: Obj): string {
  if (isObj(state.error)) return str(state.error.message) ?? '';
  return Array.isArray(state.content) ? state.content.map((c) => (isObj(c) ? str(c.text) ?? '' : '')).filter(Boolean).join('\n') : '';
}

/** The files that a finished edit changed. */
function changed(cwd: string | undefined, tool: string, state: Obj): FileTouch[] {
  const input: Obj = isObj(state.input) ? state.input : {};
  const target = str(input.path) ?? str(input.filePath);
  const files = Array.isArray(state.metadata?.files) ? state.metadata.files.filter(isObj) as Obj[] : [];
  if (files.length > 0) {
    return files.flatMap((f): FileTouch[] => {
      const p = files.length === 1 && target ? target : str(f.file);
      const op = f.status === 'added' ? 'create' : f.status === 'deleted' ? 'delete' : 'edit';
      return p ? [{ path: resolveAgainst(cwd, p), op, added: num(f.additions), removed: num(f.deletions) }] : [];
    });
  }
  if (!target) return [];
  if (tool !== 'write') return [{ path: resolveAgainst(cwd, target), op: 'edit' }];
  // For a file that existed, it is not recorded how many lines it had before.
  return [{ path: resolveAgainst(cwd, target), op: /^Created/.test(opencodeOutput(state)) ? 'create' : 'edit', added: countLines(String(input.content ?? '')), removed: 0 }];
}

/** A stateful parser for the copy of one OpenCode session; see mirror.ts for its lines. */
export function createOpencodeParser(file: SourceFile, saved: OpencodeState | null): LineParser {
  const st: OpencodeState = { ...(saved ?? {}), open: { ...(saved?.open ?? {}) } };
  const main = file.agentKey === '';
  const keyOf = (id: string): string => (main ? id : `${file.agentKey}:${id}`);

  function tool(d: Obj, id: string, line: number, at: number | undefined): AdapterEvent[] {
    const state: Obj = isObj(d.state) ? d.state : {};
    const input: Obj = isObj(state.input) ? state.input : {};
    const name = str(d.name) ?? 'tool';
    const type = TYPES[name] ?? 'other';
    const key = keyOf(id);
    const start: Obj = { kind: 'step_start', at, line, key, type, tool: NAMES[name] ?? name };
    if (type === 'command' && str(input.command)) start.command = input.command;
    const label = str(input.description) ?? str(input.query) ?? str(input.url) ?? str(input.pattern) ?? str(input.name);
    if (label) start.label = label;
    const target = str(input.path) ?? str(input.filePath);
    if (name === 'read' && target) start.files = [{ path: resolveAgainst(st.cwd, target), op: 'read' }];
    const child = type === 'subagent' ? str(state.metadata?.sessionID) ?? str(state.metadata?.sessionId) : undefined;
    if (child) start.spawnedAgentKey = child;
    const out = [start as AdapterEvent];
    if (state.status !== 'completed' && state.status !== 'error') return out;
    // This call only starts the subagent. A later message says that it is done.
    if (child && state.status === 'completed' && state.metadata.status === 'running') {
      st.open[child] = key;
      return out;
    }
    const exit = ms(state.metadata?.exit);
    const ok = state.status === 'completed' && (exit ?? 0) === 0 && !['timeout', 'killed'].includes(state.metadata?.status);
    const end: Obj = { kind: 'step_end', at: ms(d.time?.completed) ?? at, line, key, ok };
    if (exit !== undefined) end.exitCode = exit;
    if (type === 'command' && reportsTestFailure(opencodeOutput(state))) end.testsFailed = true;
    if (type === 'edit' && ok) end.files = changed(st.cwd, name, state);
    out.push(end as AdapterEvent);
    return out;
  }

  function usage(d: Obj, id: string, line: number, at: number | undefined, context: boolean): AdapterEvent[] {
    if (!isObj(d.tokens)) return [];
    const t = d.tokens;
    const input = num(t.input);
    const cacheRead = num(t.cache?.read);
    const cacheWrite = num(t.cache?.write);
    const reasoning = num(t.reasoning);
    const output = num(t.output) + reasoning; // counted apart by OpenCode, billed as output
    if (input + cacheRead + cacheWrite + output === 0) return [];
    return [{
      kind: 'usage', at: ms(d.time?.completed) ?? at, line, key: keyOf(id), model: str(d.model?.id) ?? 'unknown', input, output, cacheRead,
      cacheWrite5m: cacheWrite, cacheWrite1h: 0, reasoning, ...(context ? { contextTokens: input + cacheRead + cacheWrite } : {}),
    }];
  }

  function message(kind: string, d: Obj, id: string, line: number, at: number | undefined): AdapterEvent[] {
    switch (kind) {
      case 'user':
        return main ? [{ kind: 'prompt', at, line, key: id, text: typeof d.text === 'string' ? d.text : '' }] : [];
      case 'assistant': {
        const model = str(d.model?.id);
        return [...(main && model ? [{ kind: 'session_meta', at, line, model } as AdapterEvent] : []), ...usage(d, id, line, at, true)];
      }
      case 'shell': {
        // A command that the user typed with ! in front.
        const key = keyOf(id);
        const out: AdapterEvent[] = [{ kind: 'step_start', at, line, key, type: 'command', tool: 'shell', command: str(d.command) ?? '' }];
        if (d.status === 'running') return out;
        const exit = ms(d.exit);
        out.push({
          kind: 'step_end', at: ms(d.time?.completed) ?? at, line, key, ok: d.status === 'exited' && exit === 0, ...(exit === undefined ? {} : { exitCode: exit }),
          ...(reportsTestFailure(str(d.output?.output) ?? '') ? { testsFailed: true as const } : {}),
        });
        return out;
      }
      case 'compaction':
        return [
          ...(d.status === 'completed' ? [{ kind: 'compaction', at, line, key: keyOf(id), ...(str(d.reason) ? { trigger: d.reason } : {}) } as AdapterEvent] : []),
          ...usage(d, id, line, at, false),
        ];
      case 'idle':
        return main ? [{ kind: d.outcome === 'interrupted' ? 'interrupt' : 'turn_end', at, line }] : [];
      case 'synthetic': {
        const child = str(d.metadata?.childID);
        const key = child && st.open[child];
        if (!key || d.metadata.state === 'running') return [];
        delete st.open[child];
        return [{ kind: 'step_end', at, line, key, ok: d.metadata.state === undefined || d.metadata.state === 'completed', spawnedAgentKey: child }];
      }
      default:
        return SILENT.has(kind) ? [] : [{ kind: 'unknown', reason: 'unknown_type', at, line }];
    }
  }

  return {
    parse(raw: string, line: number): AdapterEvent[] {
      let o: unknown;
      try { o = JSON.parse(raw); } catch { o = null; }
      if (!isObj(o)) return [{ kind: 'unknown', reason: 'bad_json', line }];
      const t = Date.parse(str(o.timestamp) ?? '');
      const at = Number.isFinite(t) ? t : undefined;
      const d: Obj = isObj(o.data) ? o.data : {};
      const id = str(o.id) ?? `L${line}`;
      if (o.type === 'session') {
        if (str(d.directory)) st.cwd = native(d.directory);
        if (!main) return [];
        const ev: Obj = { kind: 'session_meta', at, line };
        if (str(d.version)) ev.harnessVersion = d.version;
        if (st.cwd) ev.cwd = st.cwd;
        if (str(d.model)) ev.model = d.model;
        if (str(d.fork)) ev.forkedFrom = [d.fork];
        if (str(d.title) && !NO_TITLE.test(d.title)) { ev.title = d.title; ev.titleSource = 'ai'; }
        return [ev as AdapterEvent];
      }
      if (o.type === 'message') return message(str(o.kind) ?? '', d, id, line, at);
      if (o.type === 'part' && o.kind === 'tool') return tool(d, id, line, at);
      if (o.type === 'part' && o.kind === 'text') return [];
      return [{ kind: 'unknown', reason: 'unknown_type', at, line }];
    },
    state: (): OpencodeState => JSON.parse(JSON.stringify(st)) as OpencodeState,
  };
}
