import type { SessionStatus, StatusInput, StatusKind } from './types.js';

const MIN = 60_000;
const QUIET_MS = 10 * MIN;
const RECENT_MS = 30 * MIN;
const LOG_RUNNING_MS = 2 * MIN;
const STALE_WAIT_MS = 12 * 60 * MIN;

/** Combines the live signal, the log index and process liveness into one status. First match wins. */
export function deriveStatus(i: StatusInput): SessionStatus {
  const { signal, now } = i;
  const basis = signal?.source ?? 'log';
  const lastSeen = Math.max(i.lastEventMs, signal?.sinceMs ?? 0);
  const as = (kind: StatusKind, sinceMs: number, detail: string | null = null): SessionStatus => ({ kind, sinceMs, detail, basis });
  const ended = (sinceMs: number): SessionStatus => ({
    ...as('ended', sinceMs),
    endedAs: i.lastTurn === 'interrupted' ? 'stopped'
      : signal?.state === 'ended' || signal?.state === 'idle' || i.lastTurn === 'ended' ? 'finished' : 'unknown',
  });

  if (signal?.state === 'ended') return ended(signal.sinceMs);

  if (i.process === 'dead') {
    const midWork = signal ? signal.state !== 'idle' : i.lastTurn === 'open';
    return midWork ? as('crashed', lastSeen) : ended(lastSeen);
  }

  if (signal) {
    const waiting = signal.state === 'permission' || signal.state === 'input';
    // Nothing confirms the process still exists, so an old signal is not proof of anything.
    if (i.process === 'unknown' && now - lastSeen > (waiting ? STALE_WAIT_MS : RECENT_MS)) {
      return { ...as('ended', lastSeen), endedAs: signal.state === 'idle' ? ended(lastSeen).endedAs : 'unknown' };
    }
    if (signal.state === 'permission' || signal.state === 'input') return as(signal.state, signal.sinceMs, signal.detail);
    if (signal.state === 'idle') return as('your_turn', signal.sinceMs);
    if (now - lastSeen > QUIET_MS && !i.openCommand) return as('idle', lastSeen);
    return as('running', signal.sinceMs, i.openCommand?.text ?? null);
  }

  const quiet = now - i.lastEventMs;
  const alive = i.process === 'alive';
  if (i.lastTurn !== 'open') {
    return alive || quiet < RECENT_MS ? as('your_turn', i.lastEventMs) : ended(i.lastEventMs);
  }
  if (quiet <= LOG_RUNNING_MS || (i.openCommand && alive)) {
    return as('running', i.openCommand?.startMs ?? i.lastEventMs, i.openCommand?.text ?? null);
  }
  if (alive || quiet <= RECENT_MS) return as('idle', i.lastEventMs);
  return { ...as('ended', i.lastEventMs), endedAs: 'unknown' };
}
