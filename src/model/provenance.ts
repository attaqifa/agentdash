import type { Harness } from './types.js';

export type Mark = 'recorded' | 'computed' | 'not_recorded';

export interface Measured<T> {
  value: T | null;
  mark: Mark;
  origin: string;
  /** Models the bundled price or context table has no entry for, when that is why the value is missing. */
  missingModels?: string[];
}

export type Field =
  | 'prompts' | 'steps' | 'tokens' | 'contextFill' | 'apiValueUsd' | 'activeMs' | 'linesChanged'
  | 'filesChanged' | 'commandsFailed' | 'testsRun' | 'commits' | 'compactions' | 'quotaShare'
  | 'permissionWaitMs' | 'yourTurnWaitMs';

type Origin = { mark: 'recorded' | 'computed'; origin: string };

function both(mark: Origin['mark'], origin: string): Record<Harness, Origin> {
  return { claude: { mark, origin }, codex: { mark, origin }, opencode: { mark, origin } };
}

export const FIELDS: Record<Field, Record<Harness, Origin>> = {
  prompts: {
    claude: { mark: 'recorded', origin: 'human prompt lines (turnOrigin human or sdk)' },
    codex: { mark: 'recorded', origin: 'UserMessage items in the root thread' },
    opencode: { mark: 'recorded', origin: 'user messages of the main session' },
  },
  steps: {
    claude: { mark: 'recorded', origin: 'tool_use and tool_result pairs' },
    codex: { mark: 'recorded', origin: 'item_completed items' },
    opencode: { mark: 'recorded', origin: 'tool parts and user shell commands' },
  },
  tokens: {
    claude: { mark: 'recorded', origin: 'message.usage, once per message.id' },
    codex: { mark: 'recorded', origin: 'token_count total_token_usage, per thread' },
    opencode: { mark: 'recorded', origin: 'tokens of each assistant message; reasoning counts as output' },
  },
  contextFill: {
    claude: {
      mark: 'computed',
      origin: 'input + cache read + cache creation of the last assistant message ÷ context size from the bundled table',
    },
    codex: { mark: 'recorded', origin: 'last_token_usage.total_tokens ÷ info.model_context_window' },
    opencode: { mark: 'computed', origin: 'input + cache read + cache write of the last assistant message ÷ context size from the bundled table' },
  },
  apiValueUsd: both('computed', 'tokens by type × bundled price table (list prices at the base rate; long-prompt tiers are not applied; not what a subscription costs)'),
  activeMs: both('computed', 'sum of gaps of 5 minutes or less between events'),
  linesChanged: {
    claude: { mark: 'recorded', origin: 'toolUseResult.structuredPatch' },
    codex: { mark: 'recorded', origin: 'FileChange unified_diff and added content' },
    opencode: { mark: 'recorded', origin: 'additions and deletions of edited files, and written content' },
  },
  filesChanged: both('recorded', 'file paths of edit steps'),
  commandsFailed: {
    claude: { mark: 'recorded', origin: "is_error results; exit code from 'Exit code N'" },
    codex: { mark: 'recorded', origin: 'CommandExecution exit_code and status' },
    opencode: { mark: 'recorded', origin: 'exit code of the shell tool and failed calls' },
  },
  testsRun: both('computed', 'commands matching test patterns, by exit code'),
  commits: both('computed', "the session's own git commit commands"),
  compactions: {
    claude: { mark: 'recorded', origin: 'compact_boundary system lines' },
    codex: { mark: 'recorded', origin: 'compacted lines' },
    opencode: { mark: 'recorded', origin: 'compaction messages' },
  },
  quotaShare: {
    claude: {
      mark: 'computed',
      origin: 'change in used percent, split by token share; needs readings within 5 min of both ends',
    },
    codex: {
      mark: 'computed',
      origin: 'change in used percent from token_count rate_limits, split by token share; 1% resolution',
    },
    opencode: { mark: 'computed', origin: 'OpenCode records no quota' },
  },
  permissionWaitMs: {
    claude: { mark: 'computed', origin: "time in 'permission' in Claude's session file, seen while agentdash ran" },
    codex: { mark: 'computed', origin: 'from the PermissionRequest hook to the next sign of work' },
    opencode: { mark: 'computed', origin: 'OpenCode does not record when it waits for permission' },
  },
  yourTurnWaitMs: both('computed', 'sum of the gaps between the end of a turn and the next prompt'),
};

/** Wraps a value with its source mark. A null value is always not_recorded, never 0. */
export function measured<T>(field: Field, harness: Harness, value: T | null): Measured<T> {
  const f = FIELDS[field][harness];
  if (value === null || value === undefined) return { value: null, mark: 'not_recorded', origin: f.origin };
  return { value, mark: f.mark, origin: f.origin };
}
