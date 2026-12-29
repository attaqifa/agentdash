import type { NeedsYou } from '../queries/now.js';
import type { Harness } from '../model/types.js';
import type { SessionStatus, StatusKind } from '../live/types.js';

/** A wait has to last this long, so a permission approved at once stays quiet. */
const WAIT_MS = 10_000;
/** A finished turn has to stay finished this long. */
const DONE_MS = 5000;
/** Shorter turns are not worth a notification: you are most likely still watching. */
const LONG_TURN_MS = 60_000;
/** A dashboard that said it is in front counts as watched for this long. */
const FOCUS_MS = 15_000;

/** An alert that was gone for this long is news when it comes back. */
const FORGET_MS = 30 * 60_000;

export type AlertKind = 'stuck' | 'repeated_failure' | 'context_high' | 'quota';
export type NoticeKind = 'permission' | 'input' | 'your_turn' | AlertKind;
/** A quota belongs to an agent, so its notice has no session. */
export interface Notice { sessionId: string; kind: NoticeKind; harness?: Harness }
export interface NotifierState { enabled: boolean; supported: boolean; problem: string | null }

export interface NotifierOptions {
  statusOf: (id: string) => SessionStatus | null;
  send: (notice: Notice) => Promise<void>;
  isEnabled: () => boolean;
  saveEnabled: (on: boolean) => void;
  supported: boolean;
  now?: () => number;
}

const BUSY: StatusKind[] = ['running', 'permission', 'input', 'idle'];
/** What tells one alert from another, or null when it is told in another way. */
function alertOf(n: NeedsYou): { key: string; notice: Notice } | null {
  if (n.kind === 'quota_high' || n.kind === 'quota_projected') return { key: `quota ${n.harness} ${n.detail}`, notice: { sessionId: '', kind: 'quota', harness: n.harness } };
  if (n.kind !== 'stuck' && n.kind !== 'repeated_failure' && n.kind !== 'context_high') return null;
  const which = n.kind === 'stuck' ? n.sinceMs : n.kind === 'repeated_failure' ? n.detail : '';
  return { key: `${n.kind} ${n.sessionId} ${which}`, notice: { sessionId: n.sessionId!, kind: n.kind } };
}
const isWait = (k: StatusKind): k is 'permission' | 'input' => k === 'permission' || k === 'input';

/** Decides which session changes deserve a desktop notification, and sends them. */
export class Notifier {
  private readonly o: NotifierOptions;
  private readonly now: () => number;
  private readonly startedAt: number;
  /** When the current turn of a session was first seen at work. */
  private readonly turns = new Map<string, number>();
  private readonly pending = new Map<string, { kind: 'permission' | 'input' | 'your_turn'; sinceMs: number; due: number }>();
  /** The last wait or finished turn dealt with, by session, so it is never sent twice. */
  private readonly handled = new Map<string, string>();
  /** The alerts known so far, and when each was last there. Null before the first look. */
  private alerts: Map<string, number> | null = null;
  private focusedUntil = 0;
  private problem: string | null = null;

  constructor(o: NotifierOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
    this.startedAt = this.now();
  }

  /** Takes in the sessions whose status changed. */
  changed(ids: string[]): void {
    for (const id of ids) {
      const s = this.o.statusOf(id);
      if (!s) continue;
      const turn = this.turns.get(id);
      if (BUSY.includes(s.kind)) {
        if (turn === undefined) this.turns.set(id, s.sinceMs);
      } else this.turns.delete(id);
      const cur = this.pending.get(id);
      if (cur && cur.kind === s.kind && cur.sinceMs === s.sinceMs) continue;
      this.pending.delete(id);
      if (this.handled.get(id) === `${s.kind} ${s.sinceMs}`) continue;
      // What was already so when agentdash started is not news.
      if (s.sinceMs < this.startedAt) continue;
      if (isWait(s.kind)) this.pending.set(id, { kind: s.kind, sinceMs: s.sinceMs, due: s.sinceMs + WAIT_MS });
      else if (s.kind === 'your_turn' && turn !== undefined && s.sinceMs - turn >= LONG_TURN_MS) {
        this.pending.set(id, { kind: 'your_turn', sinceMs: s.sinceMs, due: this.now() + DONE_MS });
      }
    }
  }

  /** Sends what is due. Call about once a second. */
  async tick(): Promise<void> {
    const now = this.now();
    for (const [id, p] of [...this.pending]) {
      if (now < p.due) continue;
      const s = this.o.statusOf(id);
      const same = s?.kind === p.kind && s.sinceMs === p.sinceMs;
      const watched = now < this.focusedUntil;
      // A wait is kept while you look at the dashboard, in case you leave it unanswered.
      if (same && watched && isWait(p.kind)) continue;
      this.pending.delete(id);
      this.handled.set(id, `${p.kind} ${p.sinceMs}`);
      if (same && !watched && this.o.supported && this.o.isEnabled()) await this.deliver({ sessionId: id, kind: p.kind });
    }
  }

  /** Takes in everything that is worth an alert now, and sends what is new. What the first look finds is not news. */
  async needs(all: NeedsYou[]): Promise<void> {
    const now = this.now();
    const first = this.alerts === null;
    const known = this.alerts ??= new Map();
    const news: Notice[] = [];
    for (const n of all) {
      const a = alertOf(n);
      if (!a) continue;
      if (!known.has(a.key)) news.push(a.notice);
      known.set(a.key, now);
    }
    for (const [key, at] of known) if (now - at > FORGET_MS) known.delete(key);
    if (first || now < this.focusedUntil || !this.o.supported || !this.o.isEnabled()) return;
    for (const n of news) await this.deliver(n);
  }

  /** The dashboard is visible and focused. */
  focus(): void {
    this.focusedUntil = this.now() + FOCUS_MS;
  }

  state(): NotifierState {
    return { enabled: this.o.isEnabled(), supported: this.o.supported, problem: this.problem };
  }

  setEnabled(on: boolean): void {
    this.o.saveEnabled(on);
    this.problem = null;
    // What came up while they were off is not news either.
    this.alerts = null;
  }

  /** Sends a sample, whether notifications are on or not. */
  async test(): Promise<NotifierState> {
    await this.deliver({ sessionId: '', kind: 'your_turn' });
    return this.state();
  }

  private async deliver(n: Notice): Promise<void> {
    try {
      await this.o.send(n);
      this.problem = null;
    } catch (e) {
      this.problem = e instanceof Error ? e.message : String(e);
    }
  }
}
