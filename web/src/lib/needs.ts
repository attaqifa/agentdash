import type { NeedsYou } from '../../../src/queries/now.js';
import type { SessionRow } from '../../../src/queries/session.js';
import { duration, moment } from './format.js';
import { harnessName } from './names.js';

/** How loud a need is: an agent that stands still, one that is done with its turn, or something worth knowing. */
export type Level = 'stop' | 'turn' | 'note';
export const levelOf = (n: NeedsYou): Level => (n.kind === 'permission' || n.kind === 'input' ? 'stop' : n.kind === 'your_turn' ? 'turn' : 'note');

export interface Sentence { text: string; code: string | null; after: string | null }

const windowName = (w: string | null) => (w === 'seven_day' ? 'weekly' : 'five-hour');

/** The need as one plain sentence. `hitsAt` is when a projected limit would be reached. */
export function sentence(n: NeedsYou, session: SessionRow | null, now: number, hitsAt: number | null = null): Sentence {
  const who = harnessName[n.harness];
  const waited = duration(Math.max(0, now - n.sinceMs));
  switch (n.kind) {
    case 'permission':
      return n.detail ? { text: `${who} wants to run`, code: n.detail, after: `Waiting for ${waited}` } : { text: `${who} needs your permission`, code: null, after: `Waiting for ${waited}` };
    case 'input': return { text: `${who} has a question for you`, code: null, after: `Waiting for ${waited}` };
    case 'your_turn': return { text: `${who} is done and it is your turn`, code: null, after: `Since ${moment(n.sinceMs, now)}` };
    case 'crashed': return { text: `${who} stopped unexpectedly`, code: null, after: `Last seen ${moment(n.sinceMs, now)}` };
    case 'repeated_failure': return { text: 'The same command failed three times in a row', code: n.detail, after: `Last at ${moment(n.sinceMs, now)}` };
    case 'context_high': return { text: `${who} has filled ${n.detail ?? 'most'} of its context`, code: null, after: session?.status?.kind === 'running' ? 'It will compact soon' : null };
    case 'quota_projected':
      return { text: `${who} is on course to reach its ${windowName(n.detail)} limit${hitsAt ? ` at ${moment(hitsAt, now)}` : ''}`, code: null, after: null };
  }
}

/** The tab icon: the same lamp as in the header. */
export function lamp(state: 'stop' | 'work' | 'clear'): string {
  const fill = state === 'stop' ? '%23f4b62c' : state === 'work' ? '%232d7f8c' : '%23dfe6dd';
  return `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' rx='3' fill='%2314252a'/%3E%3Ccircle cx='8' cy='8' r='4.6' fill='${fill}'/%3E%3C/svg%3E`;
}
