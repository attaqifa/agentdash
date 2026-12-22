import type { Harness, RunsIn } from '../../../src/model/types.js';
import type { SessionStatus } from '../../../src/live/types.js';
import type { StepRow } from '../../../src/queries/session.js';
import { within } from './format.js';

export const harnessName: Record<Harness, string> = { claude: 'Claude Code', codex: 'Codex' };

const RUNS_IN: Record<RunsIn, string> = { desktop: 'desktop app', terminal: 'terminal', orca: 'Orca', vscode: 'VS Code', sdk: 'SDK', t3code: 'T3 Code', other: 'another program' };
export const runsInName = (v: string | null) => (v === null ? null : RUNS_IN[v as RunsIn] ?? v);

/** "claude-opus-5-5" is "Opus 5.5"; "gpt-6.2-sol" is "GPT-6.2 Sol". Names of another shape stay as they are. */
export function modelName(id: string): string {
  const word = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
  const claude = /^claude-([a-z]+)-(\d+(?:-\d{1,2})*)(?:-\d{8})?$/.exec(id);
  if (claude) return `${word(claude[1]!)} ${claude[2]!.replaceAll('-', '.')}`;
  const gpt = /^gpt-([\d.]+)((?:-[a-z]+)*)$/.exec(id);
  if (gpt) return [`GPT-${gpt[1]}`, ...gpt[2]!.split('-').filter(Boolean).map(word)].join(' ');
  return id;
}

export type Tone = 'signal' | 'work' | 'turn' | 'bad' | 'quiet';

/** What a session is doing, in plain words. */
export function statusName(s: SessionStatus | null): { text: string; tone: Tone } {
  switch (s?.kind) {
    case 'running': return { text: 'Working', tone: 'work' };
    case 'permission': return { text: 'Needs permission', tone: 'signal' };
    case 'input': return { text: 'Has a question', tone: 'signal' };
    case 'your_turn': return { text: 'Your turn', tone: 'turn' };
    case 'idle': return { text: 'Open, idle', tone: 'quiet' };
    case 'crashed': return { text: 'Stopped unexpectedly', tone: 'bad' };
    case 'ended': return { text: s.endedAs === 'stopped' ? 'Interrupted' : s.endedAs === 'finished' ? 'Finished' : 'Ended', tone: 'quiet' };
    default: return { text: 'Ended', tone: 'quiet' };
  }
}

/** How the last turn of a session that nothing watches ended. */
export const lastTurnName = (v: string | null) => (v === 'interrupted' ? 'Interrupted' : v === 'open' ? 'Cut off' : 'Finished');

export type Track = 'read' | 'edit' | 'run' | 'other';
export const trackOf = (type: string): Track => (type === 'read' || type === 'edit' ? type : type === 'command' ? 'run' : 'other');

/** One line that says what a step did. `code` is true when the target is a command. */
export function stepLine(s: StepRow, root: string | null): { verb: string; target: string; code: boolean } {
  const files = s.files.map((f) => within(f.path, root));
  const target = files.length > 1 ? `${files[0]} and ${files.length - 1} more` : files[0] ?? '';
  if (s.type === 'edit' && target) {
    const ops = new Set(s.files.map((f) => f.op));
    return { verb: ops.size === 1 && ops.has('create') ? 'Created' : ops.size === 1 && ops.has('delete') ? 'Deleted' : 'Edited', target, code: false };
  }
  if (s.type === 'read' && target) return { verb: 'Read', target, code: false };
  if (s.command) return { verb: s.isCommit ? 'Committed' : s.isTest ? 'Tested' : s.type === 'read' ? 'Looked' : 'Ran', target: s.command, code: true };
  if (s.type === 'subagent') return { verb: 'Started', target: 'a subagent', code: false };
  if (s.type === 'read') return { verb: 'Searched', target: s.tool ? `with ${s.tool}` : 'the project', code: false };
  return { verb: 'Used', target: [s.mcpServer, s.tool].filter(Boolean).join(' · ') || 'a tool', code: false };
}

/** The command that continues a session in a terminal. */
export function resumeCommand(id: string): string {
  const key = id.slice(id.indexOf(':') + 1);
  return id.startsWith('claude:') ? `claude --resume ${key}` : `codex resume ${key}`;
}
export const sessionHref = (id: string) => `/sessions/${encodeURIComponent(id)}`;

/** Where a session runs, to follow a verb: "in the desktop app". Empty when that says nothing. */
export const placeName = (v: string | null) =>
  v === null || v === 'other' ? '' : v === 'desktop' || v === 'terminal' ? `in the ${runsInName(v)}` : `in ${runsInName(v)}`;

/** A first line as agentdash keeps it: at most 80 characters, so one of exactly 80 was cut. */
export const titleOf = (line: string | null, none = 'Untitled session') => (line === null ? none : Array.from(line).length === 80 ? `${line.trimEnd()}…` : line);
