/** A piece of text for the screen. `cut` is how many characters were left out at the end. */
export interface Text { text: string; cut: number }

export type TranscriptItem = { line: number; atMs: number | null } & (
  | { kind: 'prompt'; body: Text; images: number }
  /** What the agent wrote. `final` is its closing answer, where the harness says so. */
  | { kind: 'reply'; body: Text; final: boolean }
  | { kind: 'thinking'; body: Text }
  /** A tool call; the rest of it is in the session's steps. */
  | { kind: 'step'; stepKey: string }
  | { kind: 'notice'; what: 'compacted' | 'interrupted' }
);

export interface Hunk { oldStart: number; newStart: number; lines: string[] }
export interface FileDiff { path: string; movedTo: string | null; op: 'edit' | 'create' | 'delete'; hunks: Hunk[]; cut: number }

export interface StepContent {
  /** What went in: a command, or the arguments of another tool. */
  input: Text | null;
  output: Text | null;
  diffs: FileDiff[];
}
