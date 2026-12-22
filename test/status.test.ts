import { it, expect } from 'vitest';
import { deriveStatus } from '../src/live/status.js';
import type { SignalState, StatusInput } from '../src/live/types.js';

const MIN = 60_000;
const T0 = 1_000_000;
const base = { lastTurn: 'open', lastEventMs: T0, openCommand: null, signal: null, process: 'unknown', now: T0 } as const;
const sig = (state: SignalState, detail: string | null = null) => ({ state, sinceMs: 999_000, detail, pid: 1, source: 'registry' as const });
const build = { text: 'npm run build', startMs: T0 };

it.each([
  ['ended signal', { signal: sig('ended') }, 'ended'],
  ['permission signal', { signal: sig('permission'), process: 'alive' }, 'permission'],
  ['question to the user', { signal: sig('input'), process: 'alive' }, 'input'],
  ['killed while waiting', { signal: sig('permission'), process: 'dead' }, 'crashed'],
  ['killed while busy', { signal: sig('busy'), process: 'dead' }, 'crashed'],
  ['log only, killed mid-turn', { process: 'dead' }, 'crashed'],
  ['log only, dead after its turn', { lastTurn: 'ended', process: 'dead' }, 'ended'],
  ['closed after its turn', { lastTurn: 'ended', signal: sig('idle'), process: 'dead' }, 'ended'],
  ['busy', { signal: sig('busy'), process: 'alive' }, 'running'],
  ['busy, silent 11 min', { signal: sig('busy'), process: 'alive', now: T0 + 11 * MIN }, 'idle'],
  ['busy, silent 11 min, build open', { signal: sig('busy'), process: 'alive', now: T0 + 11 * MIN, openCommand: build }, 'running'],
  ['busy signal newer than a quiet log', { lastEventMs: 0, signal: sig('busy'), process: 'alive', now: T0 }, 'running'],
  ['idle signal', { signal: sig('idle'), process: 'alive', now: T0 + 90 * MIN }, 'your_turn'],
  ['idle signal, process unknown, old', { lastTurn: 'ended', signal: sig('idle'), now: T0 + 31 * MIN }, 'ended'],
  ['permission, process unknown, 31 min', { signal: sig('permission'), now: T0 + 31 * MIN }, 'permission'],
  ['permission, process unknown, 13 h', { signal: sig('permission'), now: T0 + 13 * 60 * MIN }, 'ended'],
  ['log only, turn ended', { lastTurn: 'ended', now: T0 + 29 * MIN }, 'your_turn'],
  ['log only, turn ended long ago', { lastTurn: 'ended', now: T0 + 31 * MIN }, 'ended'],
  ['log only, turn ended long ago, alive', { lastTurn: 'ended', now: T0 + 31 * MIN, process: 'alive' }, 'your_turn'],
  ['log only, no turn seen', { lastTurn: null, now: T0 + 1 * MIN }, 'your_turn'],
  ['log only, never guesses permission', { openCommand: { text: 'npm i', startMs: T0 }, now: 1_110_000 }, 'running'],
  ['log only, command open 5 min, alive', { openCommand: build, now: T0 + 5 * MIN, process: 'alive' }, 'running'],
  ['log only, quiet 5 min', { now: T0 + 5 * MIN }, 'idle'],
  ['log only, quiet 40 min, alive', { now: T0 + 40 * MIN, process: 'alive' }, 'idle'],
  ['log only, old', { now: T0 + 31 * MIN }, 'ended'],
])('%s', (_n, patch, kind) => expect(deriveStatus({ ...base, ...patch } as StatusInput).kind).toBe(kind));

it('keeps the detail and start of a wait', () => {
  expect(deriveStatus({ ...base, signal: sig('permission', 'npm i'), process: 'alive' }))
    .toEqual({ kind: 'permission', sinceMs: 999_000, detail: 'npm i', basis: 'registry' });
});
it('says how a session ended', () => {
  const ended = (patch: Partial<StatusInput>) => deriveStatus({ ...base, ...patch }).endedAs;
  expect(ended({ lastTurn: 'interrupted', signal: sig('ended') })).toBe('stopped');
  expect(ended({ lastTurn: 'ended', signal: sig('ended') })).toBe('finished');
  expect(ended({ now: T0 + 31 * MIN })).toBe('unknown');
});
it('shows the open command while running', () => {
  expect(deriveStatus({ ...base, signal: sig('busy'), process: 'alive', openCommand: build }).detail).toBe('npm run build');
  expect(deriveStatus({ ...base })).toEqual({ kind: 'running', sinceMs: T0, detail: null, basis: 'log' });
});
