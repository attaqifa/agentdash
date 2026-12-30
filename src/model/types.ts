/** Normalized event model shared by every adapter. Keep in step with plan Task 4. */
export type Harness = 'claude' | 'codex' | 'opencode';
export type StepType = 'read' | 'edit' | 'command' | 'subagent' | 'other';
export type RunsIn = 'desktop' | 'terminal' | 'orca' | 'vscode' | 'sdk' | 't3code' | 'other';
export type QuotaWindow = 'five_hour' | 'seven_day';
export type QuotaSource = 'status_line' | 'usage_report' | 'limit_notice' | 'api_error' | 'usage_endpoint' | 'token_count';
export interface FileTouch { path: string; op: 'read' | 'edit' | 'create' | 'delete'; added?: number; removed?: number }
/** One log file. agentKey '' is the main agent; otherwise a Claude agentId, a Codex child thread id or an OpenCode child session id. */
export interface SourceFile { path: string; harness: Harness; sessionKey: string; agentKey: string }
interface EventBase { at?: number; line: number }   // at: epoch ms, absent when the line has no timestamp
export type AdapterEvent = EventBase & (
  | { kind: 'session_meta'; harnessVersion?: string; runsInRaw?: string; cwd?: string; branch?: string; model?: string; title?: string; forkedFrom?: string[]; titleSource?: 'custom' | 'ai' }
  | { kind: 'prompt'; key: string; text: string }
  | { kind: 'step_start'; key: string; type: StepType; tool: string; mcpServer?: string; command?: string; label?: string; files?: FileTouch[]; spawnedAgentKey?: string }
  | { kind: 'step_end'; key: string; ok: boolean; exitCode?: number; testsFailed?: true; files?: FileTouch[]; spawnedAgentKey?: string }
  | { kind: 'usage'; key: string; model: string; input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number; reasoning?: number; contextTokens?: number; contextWindow?: number }
  | { kind: 'quota'; window: QuotaWindow; usedPct: number | null; resetsAt: number | null; source: QuotaSource; status?: string }
  | { kind: 'compaction'; key: string; trigger?: string; preTokens?: number; postTokens?: number; durationMs?: number }
  | { kind: 'interrupt' }
  | { kind: 'turn_end' }
  | { kind: 'unknown'; reason: 'bad_json' | 'unknown_type' }
);
export interface LineParser { parse(raw: string, lineNo: number): AdapterEvent[]; state(): unknown; olderFormat?(): boolean }
export interface Adapter {
  harness: Harness;
  root: string;
  detect(): boolean;
  /** Brings logs that agentdash makes itself up to date, and returns those that changed. Called often, so it must cost little when nothing did. */
  refresh?(): Promise<SourceFile[]>;
  listFiles(): SourceFile[];
  createParser(file: SourceFile, saved: unknown | null): LineParser;
}
