import type { Db } from '../db/db.js';
import type { FileTouch, Harness } from '../model/types.js';
import { measured, type Field, type Measured, type Mark } from '../model/provenance.js';
import type { Tables } from '../metrics/tables.js';
import { promptQuotaShares, quotaShare } from './quota.js';
import { permissionWaitMs } from '../live/signals.js';
import type { SessionStatus } from '../live/types.js';

/** What a session is doing now. Null when nothing watches it. */
export type StatusOf = (sessionId: string) => SessionStatus | null;
const unwatched: StatusOf = () => null;

export interface SessionFilter {
  harness?: string;
  project?: string;
  branch?: string;
  model?: string;
  from?: number;
  to?: number;
  lastTurn?: string;
  hadFailures?: boolean;
  hitCompaction?: boolean;
  q?: string;
  /** Leave out sessions where nothing happened. */
  hideEmpty?: boolean;
  sort?: string;
  limit?: number;
  offset?: number;
}

export interface SessionRow {
  id: string;
  harness: Harness;
  title: string | null;
  runsIn: string | null;
  project: string | null;
  branch: string | null;
  model: string | null;
  startMs: number | null;
  lastEventMs: number | null;
  activeMs: number;
  prompts: number;
  steps: number;
  stepsFailed: number;
  tokens: number;
  apiValueUsd: Measured<number>;
  linesAdded: number;
  linesRemoved: number;
  testsRun: number;
  testsFailed: number;
  /** How the newest test run that finished ended. */
  lastTest: 'ok' | 'failed' | null;
  /** The session this one was forked from. Its log, and so these totals, start with a copy of that session. */
  forkedFrom: string | null;
  lastTurn: string | null;
  compactions: number;
  /** Used share of the context window, 0 to 1. */
  contextFill: number | null;
  sourceExists: boolean;
  status: SessionStatus | null;
}

export interface SessionDetail extends SessionRow {
  harnessVersion: string | null;
  runsInRaw: string | null;
  cwd: string | null;
  repoRoot: string | null;
  worktree: string | null;
  numbers: Record<Field, Measured<unknown>>;
}

export interface PromptRow {
  seq: number;
  key: string;
  startMs: number | null;
  endMs: number | null;
  firstLine: string | null;
  interrupted: boolean;
  steps: number;
  tokens: number;
  testsRun: number;
  subagents: number;
  quota5h: Measured<number>;
}

export interface StepRow {
  key: string;
  agentKey: string;
  parentStepKey: string | null;
  promptSeq: number | null;
  type: string;
  tool: string | null;
  mcpServer: string | null;
  startMs: number | null;
  endMs: number | null;
  result: string | null;
  exitCode: number | null;
  isTest: boolean;
  command: string | null;
  /** The agent's own words for the step, when it gave any. */
  label: string | null;
  linesAdded: number;
  linesRemoved: number;
  files: FileTouch[];
}

export interface FileRow { path: string; reads: number; edits: number; added: number; removed: number; lastStepKey: string }

export interface CommandRow {
  stepKey: string;
  command: string;
  exitCode: number | null;
  result: string | null;
  isTest: boolean;
  startMs: number | null;
  endMs: number | null;
  durationMs: number | null;
}

type Raw = Record<string, any>;
const TOKENS = 'tok_input + tok_output + tok_cache_read + tok_cache_write_5m + tok_cache_write_1h';

/** A missing value names the models the bundled tables lack, so the reader knows why it is missing. */
function withMissing<T>(m: Measured<T>, models: string | null | undefined): Measured<T> {
  return m.value === null && models ? { ...m, missingModels: models.split(',') } : m;
}

const apiValue = (r: Raw) => withMissing(measured('apiValueUsd', r.harness, r.api_value_usd as number | null), r.unpriced_models);

function toRow(db: Db, r: Raw, statusOf: StatusOf): SessionRow {
  return {
    id: r.id, harness: r.harness, title: r.title, runsIn: r.runs_in, project: r.project, branch: r.branch, model: r.model,
    startMs: r.start_ms, lastEventMs: r.last_event_ms, activeMs: r.active_ms, prompts: r.prompts, steps: r.steps,
    stepsFailed: r.steps_failed, tokens: r.tokens, apiValueUsd: apiValue(r),
    linesAdded: r.lines_added, linesRemoved: r.lines_removed,
    forkedFrom: (db.prepare(`SELECT p.id FROM session_fork f JOIN session p ON p.id = f.parent_id WHERE f.session_id = ? ORDER BY p.steps DESC LIMIT 1`).get(r.id) as { id: string } | undefined)?.id ?? null,
    testsRun: r.tests_run, testsFailed: r.tests_failed,
    lastTest: r.tests_run === 0 ? null : (db.prepare(`SELECT result FROM step WHERE session_id = ? AND is_test = 1 AND result IN ('ok', 'failed') ORDER BY start_ms DESC LIMIT 1`).get(r.id) as { result: 'ok' | 'failed' } | undefined)?.result ?? null,
    lastTurn: r.last_turn, compactions: r.compactions,
    contextFill: r.context_tokens === null || !r.context_window ? null : r.context_tokens / r.context_window, sourceExists: r.source_exists === 1,
    status: statusOf(r.id),
  };
}

/** Every order of the session list, most first, or least first with "-asc" behind it; anything else means newest first. */
const COLUMNS = { start: 'start_ms', work: 'active_ms', tokens: 'tokens', value: 'api_value_usd', lines: 'lines_added + lines_removed' };
const SORTS: Record<string, string> = Object.fromEntries(Object.entries(COLUMNS).flatMap(([k, c]) => [[k, `${c} DESC`], [`${k}-asc`, `${c} ASC NULLS LAST`]]));

const esc = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);

export function listSessions(db: Db, f: SessionFilter, _tables: Tables, statusOf: StatusOf = unwatched): { total: number; sessions: SessionRow[] } {
  const where: string[] = [];
  const args: Array<string | number> = [];
  const eq = (col: string, v: string | undefined) => { if (v !== undefined) { where.push(`${col} = ?`); args.push(v); } };
  eq('harness', f.harness); eq('project', f.project); eq('branch', f.branch); eq('model', f.model); eq('last_turn', f.lastTurn);
  if (f.from !== undefined) { where.push('start_ms >= ?'); args.push(f.from); }
  if (f.to !== undefined) { where.push('start_ms < ?'); args.push(f.to); }
  if (f.hadFailures !== undefined) where.push(f.hadFailures ? 'steps_failed > 0' : 'steps_failed = 0');
  if (f.hitCompaction !== undefined) where.push(f.hitCompaction ? 'compactions > 0' : 'compactions = 0');
  if (f.hideEmpty) where.push('(prompts > 0 OR steps > 0)');
  if (f.q !== undefined && f.q !== '') {
    const like = `%${esc(f.q)}%`;
    where.push(`(title LIKE ? ESCAPE '\\'
      OR EXISTS (SELECT 1 FROM prompt WHERE prompt.session_id = session.id AND prompt.first_line LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM step WHERE step.session_id = session.id AND step.command LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM step_file WHERE step_file.session_id = session.id AND step_file.path LIKE ? ESCAPE '\\'))`);
    args.push(like, like, like, like);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (db.prepare(`SELECT count(*) AS n FROM session ${w}`).get(...args) as { n: number }).n;
  const rows = db.prepare(`SELECT *, ${TOKENS} AS tokens FROM session ${w} ORDER BY ${Object.hasOwn(SORTS, f.sort ?? '') ? `${SORTS[f.sort!]}, ` : ''}start_ms DESC, id LIMIT ? OFFSET ?`)
    .all(...args, f.limit ?? 50, f.offset ?? 0) as Raw[];
  return { total, sessions: rows.map((r) => toRow(db, r, statusOf)) };
}

/** The given sessions, in no particular order. */
export function sessionRows(db: Db, ids: string[], statusOf: StatusOf): SessionRow[] {
  const get = db.prepare(`SELECT *, ${TOKENS} AS tokens FROM session WHERE id = ?`);
  return ids.map((id) => get.get(id) as Raw | undefined).filter((r) => r !== undefined).map((r) => toRow(db, r, statusOf));
}

/** Time between the end of each turn and the next prompt. Null without prompts. */
function yourTurnWaitMs(db: Db, id: string): number | null {
  const r = db.prepare(`SELECT count(*) AS n, sum(max(0, next_ms - end_ms)) AS ms FROM (
      SELECT end_ms, lead(start_ms) OVER (ORDER BY seq) AS next_ms FROM prompt WHERE session_id = ?)`).get(id) as { n: number; ms: number | null };
  return r.n === 0 ? null : r.ms ?? 0;
}

function withMark<T>(field: Field, harness: Harness, value: T | null, mark?: Mark): Measured<T> {
  const m = measured(field, harness, value);
  return mark && m.value !== null ? { ...m, mark } : m;
}

export function getSession(db: Db, id: string, _tables: Tables, now: number, statusOf: StatusOf = unwatched): SessionDetail | null {
  const r = db.prepare(`SELECT *, ${TOKENS} AS tokens FROM session WHERE id = ?`).get(id) as Raw | undefined;
  if (!r) return null;
  const h: Harness = r.harness;
  const ctxMark: Mark | undefined = r.context_window_source === 'recorded' ? 'recorded' : r.context_window_source === 'table' ? 'computed' : undefined;
  const ctx = r.context_tokens === null || r.context_window === null ? null
    : { tokens: r.context_tokens as number, window: r.context_window as number, fill: r.context_tokens / r.context_window };
  const numbers: Record<Field, Measured<unknown>> = {
    prompts: measured('prompts', h, r.prompts),
    steps: measured('steps', h, r.steps),
    tokens: measured('tokens', h, {
      input: r.tok_input, output: r.tok_output, cacheRead: r.tok_cache_read, cacheWrite5m: r.tok_cache_write_5m,
      cacheWrite1h: r.tok_cache_write_1h, total: r.tokens }),
    contextFill: withMissing(withMark('contextFill', h, ctx, ctxMark), r.context_model),
    apiValueUsd: apiValue(r),
    activeMs: measured('activeMs', h, r.active_ms),
    linesChanged: measured('linesChanged', h, { added: r.lines_added, removed: r.lines_removed }),
    filesChanged: measured('filesChanged', h, r.files_changed),
    commandsFailed: measured('commandsFailed', h, r.commands_failed),
    testsRun: measured('testsRun', h, { run: r.tests_run, failed: r.tests_failed }),
    commits: measured('commits', h, r.commits),
    compactions: measured('compactions', h, r.compactions),
    quotaShare: measured('quotaShare', h, { fiveHour: quotaShare(db, id, 'five_hour'), sevenDay: quotaShare(db, id, 'seven_day') }),
    permissionWaitMs: measured('permissionWaitMs', h, permissionWaitMs(db, id, now)),
    yourTurnWaitMs: measured('yourTurnWaitMs', h, yourTurnWaitMs(db, id)),
  };
  return {
    ...toRow(db, r, statusOf), harnessVersion: r.harness_version, runsInRaw: r.runs_in_raw, cwd: r.cwd, repoRoot: r.repo_root,
    worktree: r.worktree, numbers,
  };
}

export function sessionPrompts(db: Db, id: string): PromptRow[] {
  const shares = promptQuotaShares(db, id, 'five_hour');
  const rows = db.prepare(`SELECT p.*,
      (SELECT count(*) FROM step s WHERE s.session_id = p.session_id AND s.prompt_seq = p.seq AND s.is_test = 1) AS tests_run,
      (SELECT count(*) FROM step s WHERE s.session_id = p.session_id AND s.prompt_seq = p.seq AND s.type = 'subagent') AS subagents
    FROM prompt p WHERE p.session_id = ? ORDER BY p.seq`).all(id) as Raw[];
  const harness = (db.prepare('SELECT harness FROM session WHERE id = ?').get(id) as Raw | undefined)?.harness ?? 'codex';
  return rows.map((p) => ({
    seq: p.seq, key: p.key, startMs: p.start_ms, endMs: p.end_ms, firstLine: p.first_line, interrupted: p.interrupted === 1,
    steps: p.steps, tokens: p.tokens, testsRun: p.tests_run, subagents: p.subagents,
    quota5h: shares.get(p.seq) ?? measured<number>('quotaShare', harness, null),
  }));
}

/** A session's steps in order; only those of one prompt when `promptSeq` is given. */
export function sessionSteps(db: Db, id: string, promptSeq: number | null = null): StepRow[] {
  const steps = db.prepare('SELECT * FROM step WHERE session_id = ?1 AND (?2 IS NULL OR prompt_seq = ?2) ORDER BY start_ms, key').all(id, promptSeq) as Raw[];
  const files = db.prepare(`SELECT step_key, path, op, lines_added, lines_removed FROM step_file WHERE session_id = ?1
      AND (?2 IS NULL OR step_key IN (SELECT key FROM step WHERE session_id = ?1 AND prompt_seq = ?2)) ORDER BY step_key, path`).all(id, promptSeq) as Raw[];
  const byStep = new Map<string, FileTouch[]>();
  for (const f of files) {
    const list = byStep.get(f.step_key) ?? [];
    list.push({ path: f.path, op: f.op, added: f.lines_added, removed: f.lines_removed });
    byStep.set(f.step_key, list);
  }
  // Each subagent's parent: the step that spawned it, else the one unlinked subagent step running when it began.
  const parentOf = new Map<string, string | null>();
  for (const agent of new Set(steps.filter((s) => s.agent_key && s.agent_key !== '').map((s) => s.agent_key as string))) {
    const spawner = steps.find((s) => s.spawned_agent_key === agent);
    if (spawner) { parentOf.set(agent, spawner.key); continue; }
    const first = Math.min(...steps.filter((s) => s.agent_key === agent && s.start_ms !== null).map((s) => s.start_ms as number));
    const running = steps.filter((s) => s.type === 'subagent' && !s.spawned_agent_key && s.start_ms !== null && s.start_ms <= first &&
      (s.end_ms === null || s.end_ms >= first));
    parentOf.set(agent, running.length === 1 ? running[0]!.key : null);
  }
  return steps.map((s) => ({
    key: s.key, agentKey: s.agent_key ?? '', parentStepKey: s.agent_key ? parentOf.get(s.agent_key) ?? null : null,
    promptSeq: s.prompt_seq, type: s.type, tool: s.tool, mcpServer: s.mcp_server, startMs: s.start_ms, endMs: s.end_ms,
    result: s.result, exitCode: s.exit_code, isTest: s.is_test === 1, command: s.command, label: s.label, linesAdded: s.lines_added,
    linesRemoved: s.lines_removed, files: byStep.get(s.key) ?? [],
  }));
}

export function sessionFiles(db: Db, id: string): FileRow[] {
  const rows = db.prepare(`SELECT f.path, f.op, f.lines_added, f.lines_removed, f.step_key, s.start_ms FROM step_file f
      LEFT JOIN step s ON s.session_id = f.session_id AND s.key = f.step_key WHERE f.session_id = ? ORDER BY s.start_ms, f.step_key`).all(id) as Raw[];
  const by = new Map<string, FileRow>();
  for (const r of rows) {
    const cur = by.get(r.path) ?? { path: r.path, reads: 0, edits: 0, added: 0, removed: 0, lastStepKey: r.step_key };
    if (r.op === 'read') cur.reads++; else cur.edits++;
    cur.added += r.lines_added;
    cur.removed += r.lines_removed;
    cur.lastStepKey = r.step_key;
    by.set(r.path, cur);
  }
  return [...by.values()].sort((a, b) => b.added + b.removed - (a.added + a.removed) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function sessionCommands(db: Db, id: string): CommandRow[] {
  const rows = db.prepare(`SELECT key, command, exit_code, result, is_test, start_ms, end_ms FROM step
      WHERE session_id = ? AND command IS NOT NULL ORDER BY (result = 'failed') DESC, start_ms, key`).all(id) as Raw[];
  return rows.map((r) => ({
    stepKey: r.key, command: r.command, exitCode: r.exit_code, result: r.result, isTest: r.is_test === 1, startMs: r.start_ms,
    endMs: r.end_ms, durationMs: r.start_ms !== null && r.end_ms !== null ? r.end_ms - r.start_ms : null,
  }));
}
