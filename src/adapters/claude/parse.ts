import type { AdapterEvent, FileTouch, QuotaWindow, StepType } from '../../model/types.js';
import { reportsTestFailure } from '../../model/commands.js';

type Obj = Record<string, any>;

const SILENT = new Set([
  'summary', 'agent-name', 'last-prompt', 'cost-state', 'mode', 'permission-mode', 'pr-link', 'queue-operation',
  'tools-used', 'attachment', 'file-history-snapshot', 'file-history-delta', 'atis-latch', 'bridge-session',
  'call-started', 'denial-counts', 'relocated', 'session-owner', 'artifact-autoreact-ledger',
]);

const INJECTED = /^<(system-reminder|local-command-caveat|local-command-stdout|local-command-stderr|task-notification|command-name|command-message|command-args|bash-input|bash-stdout|bash-stderr)>/;

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'NotebookRead']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const COMMAND_TOOLS = new Set(['Bash', 'PowerShell']);
const SUBAGENT_TOOLS = new Set(['Agent', 'Task']);

export function claudeStepType(tool: string): StepType {
  if (READ_TOOLS.has(tool)) return 'read';
  if (EDIT_TOOLS.has(tool)) return 'edit';
  if (COMMAND_TOOLS.has(tool)) return 'command';
  if (SUBAGENT_TOOLS.has(tool)) return 'subagent';
  return 'other';
}

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

function timeOf(o: Obj): number | undefined {
  const t = typeof o.timestamp === 'string' ? Date.parse(o.timestamp) : NaN;
  return Number.isFinite(t) ? t : undefined;
}

function textItems(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  return content.filter((c) => isObj(c) && c.type === 'text' && typeof c.text === 'string').map((c) => c.text as string);
}

function resultText(content: unknown): string {
  return textItems(content).join('\n');
}

function countLines(content: string): number {
  if (content === '') return 0;
  const parts = content.split('\n');
  if (parts[parts.length - 1] === '') parts.pop();
  return parts.length;
}

function sessionMeta(o: Obj, at: number | undefined, line: number, withModel: boolean): AdapterEvent[] {
  const ev: Obj = { kind: 'session_meta', at, line };
  if (str(o.version)) ev.harnessVersion = o.version;
  if (str(o.entrypoint)) ev.runsInRaw = o.entrypoint;
  if (str(o.cwd)) ev.cwd = o.cwd;
  if (str(o.gitBranch)) ev.branch = o.gitBranch;
  const model = str(o.message?.model);
  if (withModel && model && model !== '<synthetic>') ev.model = model;
  // Copied history names the session that made the request.
  if (str(o.requestSessionId) && str(o.sessionId) && o.requestSessionId !== o.sessionId) ev.forkedFrom = [o.requestSessionId];
  return Object.keys(ev).length > 3 ? [ev as AdapterEvent] : [];
}

function quotaWindow(t: unknown): QuotaWindow | undefined {
  return t === 'five_hour' || t === 'seven_day' ? t : undefined;
}

function quotaEvents(o: Obj, at: number | undefined, line: number): AdapterEvent[] {
  const q = o.quotaLimits;
  if (!isObj(q)) return [];
  const window = quotaWindow(q.rateLimitType);
  if (!window) return [];
  const resetsAt = typeof q.resetsAt === 'number' ? q.resetsAt * 1000 : null;
  const status = str(q.status);
  if (o.isApiErrorMessage && o.error === 'rate_limit') {
    return [{ kind: 'quota', at, line, window, usedPct: 100, resetsAt, source: 'api_error', ...(status ? { status } : {}) }];
  }
  return [{ kind: 'quota', at, line, window, usedPct: null, resetsAt, source: 'limit_notice', ...(status ? { status } : {}) }];
}

function userLine(o: Obj, at: number | undefined, line: number, agentKey: string): AdapterEvent[] {
  const out: AdapterEvent[] = [];
  const content = o.message?.content;
  const texts = textItems(content);
  const items: Obj[] = Array.isArray(content) ? content.filter(isObj) : [];
  const results = items.filter((c) => c.type === 'tool_result');

  if (agentKey === '') {
    out.push(...sessionMeta(o, at, line, false));
    if (texts.some((t) => t.startsWith('[Request interrupted by user'))) {
      out.push({ kind: 'interrupt', at, line });
    } else {
      let isPrompt: boolean;
      if (o.isCompactSummary) {
        isPrompt = false; // Claude Code writes this summary itself, but marks it as human.
      } else if (o.turnOrigin !== undefined) {
        isPrompt = o.turnOrigin === 'human' || o.turnOrigin === 'sdk';
      } else {
        isPrompt = !(
          o.isMeta ||
          o.isSidechain ||
          results.length > 0 ||
          texts.every((t) => INJECTED.test(t))
        );
      }
      if (isPrompt && typeof o.uuid === 'string') out.push({ kind: 'prompt', at, line, key: o.uuid, text: texts.join('\n') });
    }
  }

  const tur = o.toolUseResult;
  for (const r of results) {
    if (typeof r.tool_use_id !== 'string') continue;
    const ok = !r.is_error;
    const ev: Obj = { kind: 'step_end', at, line, key: r.tool_use_id, ok };
    if (ok && isObj(tur) && 'stdout' in tur) ev.exitCode = 0;
    if (!ok) {
      const m = /^Exit code (\d+)/.exec(resultText(r.content));
      if (m) ev.exitCode = Number(m[1]);
    }
    if (reportsTestFailure(resultText(r.content))) ev.testsFailed = true;
    if (results.length === 1 && isObj(tur)) {
      const filePath = str(tur.filePath);
      if (filePath && tur.type === 'create' && typeof tur.content === 'string') {
        ev.files = [{ path: filePath, op: 'create', added: countLines(tur.content), removed: 0 } satisfies FileTouch];
      } else if (filePath && Array.isArray(tur.structuredPatch)) {
        let added = 0;
        let removed = 0;
        for (const h of tur.structuredPatch) {
          for (const l of Array.isArray(h?.lines) ? h.lines : []) {
            if (typeof l !== 'string') continue;
            if (l.startsWith('+')) added++;
            else if (l.startsWith('-')) removed++;
          }
        }
        ev.files = [{ path: filePath, op: 'edit', added, removed } satisfies FileTouch];
      }
      if (typeof tur.agentId === 'string') ev.spawnedAgentKey = tur.agentId;
    }
    out.push(ev as AdapterEvent);
  }
  return out;
}

function assistantLine(o: Obj, at: number | undefined, line: number, agentKey: string): AdapterEvent[] {
  const out: AdapterEvent[] = [];
  const msg = isObj(o.message) ? o.message : {};
  const model = str(msg.model);
  const synthetic = model === '<synthetic>';
  if (agentKey === '') out.push(...sessionMeta(o, at, line, true));

  for (const c of Array.isArray(msg.content) ? msg.content : []) {
    if (!isObj(c) || c.type !== 'tool_use' || typeof c.id !== 'string') continue;
    const tool = str(c.name) ?? 'unknown';
    const input = isObj(c.input) ? c.input : {};
    const ev: Obj = { kind: 'step_start', at, line, key: c.id, type: claudeStepType(tool), tool };
    const mcp = /^mcp__(.+?)__/.exec(tool);
    if (mcp) ev.mcpServer = mcp[1];
    const fp = str(input.file_path) ?? str(input.notebook_path);
    if ((tool === 'Read' || tool === 'NotebookRead') && fp) ev.files = [{ path: fp, op: 'read' }];
    if (EDIT_TOOLS.has(tool) && fp) ev.files = [{ path: fp, op: 'edit' }];
    if (COMMAND_TOOLS.has(tool) && typeof input.command === 'string') ev.command = input.command;
    const label = str(input.description) ?? str(input.query) ?? str(input.url) ?? str(input.pattern) ?? str(input.skill);
    if (label) ev.label = label;
    out.push(ev as AdapterEvent);
  }

  const u = msg.usage;
  if (!o.isApiErrorMessage && !synthetic && isObj(u)) {
    const input = num(u.input_tokens);
    const cacheRead = num(u.cache_read_input_tokens);
    const cc = u.cache_creation;
    const cacheWrite5m = isObj(cc) ? num(cc.ephemeral_5m_input_tokens) : num(u.cache_creation_input_tokens);
    const cacheWrite1h = isObj(cc) ? num(cc.ephemeral_1h_input_tokens) : 0;
    out.push({
      kind: 'usage',
      at,
      line,
      key: str(msg.id) ?? str(o.uuid) ?? `line-${line}`,
      model: model ?? 'unknown',
      input,
      output: num(u.output_tokens),
      cacheRead,
      cacheWrite5m,
      cacheWrite1h,
      contextTokens: input + cacheRead + cacheWrite5m + cacheWrite1h,
    });
  }

  if (agentKey === '' && msg.stop_reason === 'end_turn') out.push({ kind: 'turn_end', at, line });
  out.push(...quotaEvents(o, at, line));
  return out;
}

function systemLine(o: Obj, at: number | undefined, line: number, agentKey: string): AdapterEvent[] {
  const out: AdapterEvent[] = [];
  if (agentKey === '') out.push(...sessionMeta(o, at, line, false));
  if (o.subtype === 'compact_boundary' && typeof o.uuid === 'string') {
    const m = isObj(o.compactMetadata) ? o.compactMetadata : {};
    const ev: Obj = { kind: 'compaction', at, line, key: o.uuid };
    if (str(m.trigger)) ev.trigger = m.trigger;
    if (typeof m.preTokens === 'number') ev.preTokens = m.preTokens;
    if (typeof m.postTokens === 'number') ev.postTokens = m.postTokens;
    if (typeof m.durationMs === 'number') ev.durationMs = m.durationMs;
    out.push(ev as AdapterEvent);
  }
  if (o.subtype === 'local_command') {
    const limits = o.usageReport?.rate_limits?.limits;
    for (const l of Array.isArray(limits) ? limits : []) {
      if (!isObj(l)) continue;
      const window: QuotaWindow | undefined = l.kind === 'session' ? 'five_hour' : l.kind === 'weekly_all' ? 'seven_day' : undefined;
      if (!window) continue;
      const r = typeof l.resets_at === 'string' ? Date.parse(l.resets_at) : NaN;
      out.push({
        kind: 'quota',
        at,
        line,
        window,
        usedPct: typeof l.percent === 'number' ? l.percent : null,
        resetsAt: Number.isFinite(r) ? r : null,
        source: 'usage_report',
      });
    }
  }
  out.push(...quotaEvents(o, at, line));
  return out;
}

/** Turns one Claude Code log line into normalized events. agentKey '' is the main agent. */
export function parseClaudeLine(raw: string, lineNo: number, agentKey: string): AdapterEvent[] {
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return [{ kind: 'unknown', reason: 'bad_json', line: lineNo }];
  }
  if (!isObj(o)) return [{ kind: 'unknown', reason: 'bad_json', line: lineNo }];
  const type = str(o.type) ?? '';
  const at = timeOf(o);
  if (SILENT.has(type) || type.startsWith('api-request') || type.startsWith('data-flow-')) return [];
  switch (type) {
    case 'user':
      return userLine(o, at, lineNo, agentKey);
    case 'assistant':
      return assistantLine(o, at, lineNo, agentKey);
    case 'system':
      return systemLine(o, at, lineNo, agentKey);
    case 'derived-from': {
      const parents = (Array.isArray(o.sessions) ? o.sessions : [])
        .filter((s) => isObj(s) && s.via === 'fork' && typeof s.id === 'string' && s.id !== o.sessionId).map((s) => s.id as string);
      return agentKey === '' && parents.length > 0 ? [{ kind: 'session_meta', at, line: lineNo, forkedFrom: parents }] : [];
    }
    case 'ai-title':
    case 'custom-title': {
      if (agentKey !== '') return [];
      const title = str(type === 'ai-title' ? o.aiTitle : o.customTitle);
      if (!title) return [];
      return [{ kind: 'session_meta', at, line: lineNo, title, titleSource: type === 'ai-title' ? 'ai' : 'custom' }];
    }
    default:
      return [{ kind: 'unknown', reason: 'unknown_type', at, line: lineNo }];
  }
}
