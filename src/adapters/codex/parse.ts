import path from 'node:path';
import type { AdapterEvent, FileTouch, LineParser, QuotaWindow, SourceFile, StepType } from '../../model/types.js';
import { codexCommandText, reportsTestFailure } from '../../model/commands.js';

type Obj = Record<string, any>;

export interface CodexState {
  model?: string;
  cwd?: string;
  prev?: { input: number; cached: number; output: number; reasoning: number; cacheWrite?: number };
  /** agent_thread_id → the subagent step key that spawned it */
  open: Record<string, string>;
  sawItems: boolean;
}

const IGNORED_LINES = new Set(['response_item', 'world_state', 'token_usage_record']);
const SILENT_ITEMS = new Set(['AgentMessage', 'Reasoning', 'ImageView', 'ContextCompaction', 'CollabAgentToolCall']);
const READ_KINDS = new Set(['read', 'list_files', 'search']);
const INJECTED = /^<[a-z][a-z0-9_]*>/;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const ms = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function textOf(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content.filter((c) => isObj(c) && typeof c.text === 'string').map((c) => c.text as string);
}

function resolveAgainst(cwd: string | undefined, p: string): string {
  if (!cwd) return p;
  const lib = /^[A-Za-z]:\\/.test(cwd) ? path.win32 : path.posix;
  return lib.resolve(cwd, p);
}

function countLines(s: string): number {
  if (s === '') return 0;
  const parts = s.split('\n');
  if (parts[parts.length - 1] === '') parts.pop();
  return parts.length;
}

function diffCounts(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) added++;
    else if (l.startsWith('-')) removed++;
  }
  return { added, removed };
}

function windowOf(minutes: unknown): QuotaWindow | undefined {
  if (minutes === 300) return 'five_hour';
  if (minutes === 10080) return 'seven_day';
  return undefined;
}

/** A stateful parser for one Codex rollout file; its state survives restarts through state(). */
export function createCodexParser(file: SourceFile, saved: CodexState | null): LineParser {
  const st: CodexState = saved
    ? { ...saved, open: { ...(saved.open ?? {}) }, sawItems: !!saved.sawItems }
    : { open: {}, sawItems: false };
  const main = file.agentKey === '';
  const thread = file.agentKey || file.sessionKey;
  // A resumed thread goes on in a new file, `…<thread>_<part>.jsonl`, whose lines count from 1 again.
  const part = /_([0-9a-f-]{36})\.jsonl/.exec(file.path)?.[1];
  const lineKey = (line: number) => `${part ? `${part}:` : ''}L${line}`;
  const stepKey = (id: string) => (main ? id : `${file.agentKey}:${id}`);

  function item(p: Obj, line: number, at: number | undefined): AdapterEvent[] {
    st.sawItems = true;
    const it = isObj(p.item) ? p.item : {};
    const id = str(it.id) ?? lineKey(line);
    const startAt = ms(p.started_at_ms) ?? at;
    const endAt = ms(p.completed_at_ms) ?? at;
    switch (it.type) {
      case 'UserMessage': {
        if (!main) return [];
        const texts = textOf(it.content);
        if (texts.length === 0 || INJECTED.test(texts[0]!)) return [];
        return [{ kind: 'prompt', at: startAt, line, key: id, text: texts.join('\n') }];
      }
      case 'CommandExecution': {
        const parsed: Obj[] = Array.isArray(it.parsed_cmd) ? it.parsed_cmd.filter(isObj) : [];
        const type: StepType = parsed.length > 0 && parsed.every((c) => READ_KINDS.has(c.type)) ? 'read' : 'command';
        const cwd = str(it.cwd) ?? st.cwd;
        const files: FileTouch[] = parsed
          .filter((c) => c.type === 'read' && typeof c.path === 'string')
          .map((c) => ({ path: resolveAgainst(cwd, c.path), op: 'read' as const }));
        const command = Array.isArray(it.command) || typeof it.command === 'string' ? codexCommandText(it.command) : '';
        const start: Obj = { kind: 'step_start', at: startAt, line, key: stepKey(id), type, tool: 'shell', command };
        if (files.length) start.files = files;
        const exitCode = typeof it.exit_code === 'number' ? it.exit_code : undefined;
        const end: Obj = { kind: 'step_end', at: endAt, line, key: stepKey(id), ok: it.status === 'completed' && exitCode === 0 };
        if (it.status !== 'declined' && exitCode !== undefined) end.exitCode = exitCode;
        if (reportsTestFailure(str(it.aggregated_output) ?? '')) end.testsFailed = true;
        return [start as AdapterEvent, end as AdapterEvent];
      }
      case 'FileChange': {
        const files: FileTouch[] = [];
        for (const [p0, ch] of Object.entries(isObj(it.changes) ? it.changes : {})) {
          if (!isObj(ch)) continue;
          if (ch.type === 'update') {
            files.push({ path: str(ch.move_path) ?? p0, op: 'edit', ...diffCounts(str(ch.unified_diff) ?? '') });
          } else if (ch.type === 'add') {
            files.push({ path: p0, op: 'create', added: countLines(str(ch.content) ?? ''), removed: 0 });
          } else if (ch.type === 'delete') {
            files.push({ path: p0, op: 'delete', added: 0, removed: 0 });
          }
        }
        return [
          { kind: 'step_start', at: startAt, line, key: stepKey(id), type: 'edit', tool: 'apply_patch' },
          { kind: 'step_end', at: endAt, line, key: stepKey(id), ok: it.status === 'completed', files },
        ];
      }
      case 'McpToolCall': {
        const start: Obj = { kind: 'step_start', at: startAt, line, key: stepKey(id), type: 'other', tool: str(it.tool) ?? 'mcp' };
        if (str(it.server)) start.mcpServer = it.server;
        return [start as AdapterEvent, { kind: 'step_end', at: endAt, line, key: stepKey(id), ok: it.status === 'completed' }];
      }
      case 'Extension':
        return [
          { kind: 'step_start', at: startAt, line, key: stepKey(id), type: 'other', tool: str(it.kind) ?? 'extension', ...(str(it.query) ? { label: it.query } : {}) },
          { kind: 'step_end', at: endAt, line, key: stepKey(id), ok: true },
        ];
      case 'SubAgentActivity': {
        const child = str(it.agent_thread_id);
        if (!child) return [];
        if (it.kind === 'started') {
          st.open[child] = stepKey(id);
          return [{ kind: 'step_start', at: startAt, line, key: stepKey(id), type: 'subagent', tool: 'spawn_agent', spawnedAgentKey: child }];
        }
        if (it.kind === 'completed') {
          const key = st.open[child];
          if (!key) return [];
          delete st.open[child];
          return [{ kind: 'step_end', at: endAt, line, key, ok: true, spawnedAgentKey: child }];
        }
        return [];
      }
      default:
        if (SILENT_ITEMS.has(it.type)) return [];
        return [{ kind: 'unknown', reason: 'unknown_type', at, line }];
    }
  }

  function tokenCount(p: Obj, line: number, at: number | undefined): AdapterEvent[] {
    const out: AdapterEvent[] = [];
    const info = isObj(p.info) ? p.info : undefined;
    const total = info && isObj(info.total_token_usage) ? info.total_token_usage : undefined;
    if (total) {
      const read = (u: Obj) => ({
        input: num(u.input_tokens),
        cached: num(u.cached_input_tokens),
        output: num(u.output_tokens),
        reasoning: num(u.reasoning_output_tokens),
        cacheWrite: num(u.cache_write_input_tokens),
      });
      const cur = read(total);
      const last = isObj(info!.last_token_usage) ? info!.last_token_usage : undefined;
      const prev = st.prev ?? { input: 0, cached: 0, output: 0, reasoning: 0, cacheWrite: 0 };
      let d = {
        input: cur.input - prev.input,
        cached: cur.cached - prev.cached,
        output: cur.output - prev.output,
        reasoning: cur.reasoning - prev.reasoning,
        cacheWrite: cur.cacheWrite - (prev.cacheWrite ?? 0),
      };
      // The log of a resumed session starts at the total of the earlier logs, and a total can also
      // start over. Neither difference is new usage, so take the usage of the last request there.
      if (last && (!st.prev || d.input < 0 || d.output < 0)) d = read(last);
      st.prev = cur;
      const ev: Obj = {
        kind: 'usage',
        at,
        line,
        key: `${thread}:${lineKey(line)}`,
        model: st.model ?? 'unknown',
        input: d.input - d.cached,
        output: d.output,
        cacheRead: d.cached,
        cacheWrite5m: d.cacheWrite,
        cacheWrite1h: 0,
        reasoning: d.reasoning,
      };
      if (last && typeof last.total_tokens === 'number') ev.contextTokens = last.total_tokens;
      if (typeof info!.model_context_window === 'number') ev.contextWindow = info!.model_context_window;
      out.push(ev as AdapterEvent);
    }
    const rl = isObj(p.rate_limits) ? p.rate_limits : undefined;
    for (const k of ['primary', 'secondary']) {
      const r = rl && isObj(rl[k]) ? rl[k] : undefined;
      if (!r) continue;
      const window = windowOf(r.window_minutes);
      if (!window) continue;
      out.push({
        kind: 'quota',
        at,
        line,
        window,
        usedPct: typeof r.used_percent === 'number' ? r.used_percent : null,
        resetsAt: typeof r.resets_at === 'number' ? r.resets_at * 1000 : null,
        source: 'token_count',
      });
    }
    return out;
  }

  return {
    parse(raw: string, line: number): AdapterEvent[] {
      let o: unknown;
      try {
        o = JSON.parse(raw);
      } catch {
        return [{ kind: 'unknown', reason: 'bad_json', line }];
      }
      if (!isObj(o)) return [{ kind: 'unknown', reason: 'bad_json', line }];
      const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
      const at = Number.isFinite(t) ? t : undefined;
      const p = isObj(o.payload) ? o.payload : {};
      const type = str(o.type) ?? '';
      if (IGNORED_LINES.has(type)) return [];
      switch (type) {
        case 'session_meta': {
          if (str(p.cwd)) st.cwd = p.cwd;
          if (!main) return [];
          const ev: Obj = { kind: 'session_meta', at, line };
          if (str(p.cli_version)) ev.harnessVersion = p.cli_version;
          if (str(p.originator)) ev.runsInRaw = p.originator;
          if (str(p.cwd)) ev.cwd = p.cwd;
          if (isObj(p.git) && str(p.git.branch)) ev.branch = p.git.branch;
          return [ev as AdapterEvent];
        }
        case 'turn_context': {
          if (str(p.model)) st.model = p.model;
          if (str(p.cwd)) st.cwd = p.cwd;
          if (!main || !str(p.model)) return [];
          return [{ kind: 'session_meta', at, line, model: p.model }];
        }
        case 'compacted':
          return [{ kind: 'compaction', at, line, key: `${thread}:${lineKey(line)}` }];
        case 'event_msg':
          switch (p.type) {
            case 'item_completed':
              return item(p, line, at);
            case 'token_count':
              return tokenCount(p, line, at);
            case 'task_complete':
              return main ? [{ kind: 'turn_end', at, line }] : [];
            case 'turn_aborted':
              return main ? [{ kind: 'interrupt', at, line }] : [];
            default:
              return [];
          }
        default:
          return [{ kind: 'unknown', reason: 'unknown_type', at, line }];
      }
    },
    state: (): CodexState => JSON.parse(JSON.stringify(st)),
    olderFormat: () => !st.sawItems,
  };
}
