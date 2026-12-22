/** What a harness says a session is doing right now. `input` is a wait for something other than a permission. */
export type SignalState = 'busy' | 'permission' | 'input' | 'idle' | 'ended';

export interface LiveSignal {
  state: SignalState;
  sinceMs: number;
  detail: string | null;
  pid: number | null;
  source: 'registry' | 'hook';
}

export type StatusKind = 'running' | 'permission' | 'input' | 'your_turn' | 'idle' | 'ended' | 'crashed';

export interface SessionStatus {
  kind: StatusKind;
  sinceMs: number;
  detail: string | null;
  endedAs?: 'finished' | 'stopped' | 'unknown';
  /** Where the status comes from: the harness's own session file, a hook, or the log alone. */
  basis: 'registry' | 'hook' | 'log';
}

export interface StatusInput {
  lastTurn: 'open' | 'ended' | 'interrupted' | null;
  lastEventMs: number;
  openCommand: { text: string; startMs: number } | null;
  signal: LiveSignal | null;
  process: 'alive' | 'dead' | 'unknown';
  now: number;
}
