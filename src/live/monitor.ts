import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Db } from '../db/db.js';
import { readRegistry, watchRegistry, type RegistryEntry } from './claude-registry.js';
import * as system from './process.js';
import type { Proc } from './process.js';
import { getSignal, putSignal, recordEvent } from './signals.js';
import { drainSpool } from './spool.js';
import { deriveStatus } from './status.js';
import type { LiveSignal, SessionStatus, StatusInput } from './types.js';

const TICK_MS = 1000;
const CHILD_CHECK_MS = 2000;
const SPOOL_MS = 10_000;
const NAMES_RETRY_MS = 60_000;
/** Other hooks for the same request start within this time; nobody approves that fast. */
const APPROVAL_MIN_MS = 1000;
/** Log lines written while a session closes, or just before a hook got to run, are not new activity. */
const LOG_SLACK_MS = 5000;
/** Older sessions with no signal are over; there is nothing left to watch. */
const LOG_WATCH_MS = 35 * 60_000;

export interface LiveMonitorOptions {
  db: Db;
  claudeHome: string;
  spoolDir: string;
  now?: () => number;
  isAlive?: (pid: number) => boolean;
  listProcesses?: () => Promise<Proc[]>;
}

interface LogState { last_turn: StatusInput['lastTurn']; last_event_ms: number | null; start_ms: number | null; prompt_ms: number | null }

const claudeId = (e: RegistryEntry) => `claude:${e.sessionId}`;

/** Knows what every session is doing, from session files, hooks, the log index and the process list. */
export class LiveMonitor {
  private readonly db: Db;
  private readonly claudeHome: string;
  private readonly spoolDir: string;
  private readonly now: () => number;
  private readonly isAlive: (pid: number) => boolean;
  private readonly listProcesses: () => Promise<Proc[]>;
  private readonly bootMs = Date.now() - os.uptime() * 1000;
  private readonly listeners: Array<(ids: string[]) => void> = [];
  /** The last status told to listeners, by session. */
  private readonly told = new Map<string, SessionStatus>();
  /** Claude sessions with a session file, and whether its process lives. */
  private registry = new Map<string, boolean>();
  /** Claude sessions whose process died without cleaning up. */
  private readonly crashed = new Set<string>();
  /** When a hook session's process was seen dead, so a reused pid cannot revive it. */
  private readonly deaths = new Map<string, { pid: number; at: number }>();
  private names = new Map<number, string>();
  private namesAt = -Infinity;
  private childrenAt = -Infinity;
  private spoolAt = -Infinity;
  private firstPass = true;
  private stopped = false;
  private running: Promise<void> | null = null;
  private again = false;
  private cleanup: Array<() => void> = [];

  constructor(o: LiveMonitorOptions) {
    this.db = o.db;
    this.claudeHome = o.claudeHome;
    this.spoolDir = o.spoolDir;
    this.now = o.now ?? Date.now;
    this.isAlive = o.isAlive ?? system.isAlive;
    this.listProcesses = o.listProcesses ?? system.listProcesses;
  }

  onChange(fn: (sessionIds: string[]) => void): void {
    this.listeners.push(fn);
  }

  start(): void {
    const kick = () => { void this.tick().catch(() => {}); };
    this.cleanup.push(watchRegistry(this.claudeHome, kick));
    const timer = setInterval(kick, TICK_MS);
    timer.unref();
    this.cleanup.push(() => clearInterval(timer));
    kick();
  }

  stop(): void {
    this.stopped = true;
    for (const fn of this.cleanup) fn();
    this.cleanup = [];
  }

  /** One pass over everything. Calls made during a pass share one more pass after it. */
  tick(): Promise<void> {
    if (this.running) {
      this.again = true;
      // The running pass may be waiting for the process list, which takes a second on Windows.
      try { this.quick(); } catch { /* the pass that follows tries again */ }
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.pass();
      } while (this.again && !this.stopped);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  /** The part that needs no process list: session files, and telling listeners. */
  private quick(): void {
    if (this.stopped) return;
    this.readClaude();
    this.tell();
  }

  private async pass(): Promise<void> {
    if (this.stopped) return;
    if (this.now() - this.spoolAt >= SPOOL_MS) {
      this.spoolAt = this.now();
      drainSpool(this.db, this.spoolDir, this.now());
    }
    this.quick();
    if (await this.learnNames()) this.readClaude();
    if (this.stopped) return;
    await this.checkApprovals();
    if (this.stopped) return;
    this.tell();
    this.firstPass = false;
  }

  /** Copies the state of Claude's session files into live signals. */
  private readClaude(): void {
    const entries = readRegistry(this.claudeHome, { isAlive: this.isAlive, bootMs: this.bootMs, names: this.names });
    const best = new Map<string, RegistryEntry>();
    for (const e of entries) {
      const cur = best.get(claudeId(e));
      if (!cur || (e.alive && !cur.alive) || (e.alive === cur.alive && e.sinceMs > cur.sinceMs)) best.set(claudeId(e), e);
    }
    this.registry = new Map();
    for (const [id, e] of best) {
      this.registry.set(id, e.alive);
      if (e.alive) this.crashed.delete(id);
      else this.crashed.add(id);
      const cur = getSignal(this.db, id);
      if (cur && cur.state === e.state && cur.sinceMs === e.sinceMs && cur.pid === e.pid) continue;
      putSignal(this.db, id, { state: e.state, sinceMs: e.sinceMs, detail: e.detail, pid: e.pid, source: 'registry' });
    }
    // A session with no file left was closed cleanly, unless its process was seen dead first.
    const open = this.db.prepare("SELECT session_id AS id, pid, since_ms AS since FROM live_signal WHERE source = 'registry' AND state <> 'ended'")
      .all() as Array<{ id: string; pid: number; since: number }>;
    for (const s of open) {
      if (best.has(s.id) || this.crashed.has(s.id)) continue;
      const movedOn = entries.some((e) => e.pid === s.pid);
      // The file is there but unreadable, for example half-written: wait for the next pass.
      if (!movedOn && fs.existsSync(path.join(this.claudeHome, 'sessions', `${s.pid}.json`))) continue;
      // Closed while agentdash was off: the time is the last thing known about it.
      const at = this.firstPass ? Math.max(s.since, this.logOf(s.id)?.last_event_ms ?? 0) : this.now();
      putSignal(this.db, s.id, { state: 'ended', sinceMs: at, detail: null, pid: null, source: 'registry' });
    }
  }

  /** Looks up process names when a watched pid is new, to notice pids reused by other programs. */
  private async learnNames(): Promise<boolean> {
    const pids = (this.db.prepare("SELECT DISTINCT pid FROM live_signal WHERE pid IS NOT NULL AND state <> 'ended'").all() as Array<{ pid: number }>)
      .map((r) => r.pid);
    let unknown = false;
    for (const pid of pids) {
      if (!this.isAlive(pid)) this.names.delete(pid);
      else if (!this.names.has(pid)) unknown = true;
    }
    if (!unknown || this.now() - this.namesAt < (this.names.size > 0 ? CHILD_CHECK_MS : NAMES_RETRY_MS)) return false;
    this.namesAt = this.now();
    const procs = await this.processes();
    return procs.length > 0;
  }

  private async processes(): Promise<Proc[]> {
    let procs: Proc[] = [];
    try { procs = await this.listProcesses(); } catch { /* same as an empty list */ }
    if (procs.length > 0) this.names = new Map(procs.map((p) => [p.pid, p.name]));
    return procs;
  }

  /**
   * Codex says when it asks for permission, never when the user approves. The approved command
   * shows up as a new child of the Codex process, so that ends the wait.
   */
  private async checkApprovals(): Promise<void> {
    const signals = this.db.prepare("SELECT session_id AS id, state, since_ms AS since, detail, pid FROM live_signal WHERE source = 'hook' AND state <> 'ended' AND pid IS NOT NULL")
      .all() as Array<{ id: string; state: string; since: number; detail: string | null; pid: number }>;
    const waiting = signals.filter((s) => s.state === 'permission' && this.processOf(s.id, s.pid, s.since) === 'alive'
      // The child could belong to another session of the same process.
      && !signals.some((o) => o.id !== s.id && o.pid === s.pid && (o.state !== 'idle' || o.since > s.since)));
    if (waiting.length === 0 || this.now() - this.childrenAt < CHILD_CHECK_MS) return;
    this.childrenAt = this.now();
    const procs = await this.processes();
    if (this.stopped) return;
    for (const s of waiting) {
      const child = procs.find((p) => p.ppid === s.pid && p.startMs > s.since + APPROVAL_MIN_MS
        && !p.cmd.includes('hook.mjs') && !/^(git|conhost)(\.exe)?$/i.test(p.name));
      // A hook may have reported something newer while the list was loading; then this signal is older and ignored.
      if (child) putSignal(this.db, s.id, { state: 'busy', sinceMs: child.startMs, detail: s.detail, pid: null, source: 'hook' });
    }
  }

  private processOf(id: string, pid: number | null, sinceMs: number): StatusInput['process'] {
    if (id.startsWith('claude:')) {
      const alive = this.registry.get(id);
      if (alive !== undefined) return alive ? 'alive' : 'dead';
      if (this.crashed.has(id)) return 'dead';
    }
    if (pid === null) return 'unknown';
    const death = this.deaths.get(id);
    if (death && death.pid === pid && sinceMs <= death.at) return 'dead';
    const name = this.names.get(pid);
    const harness = id.slice(0, id.indexOf(':'));
    if (this.isAlive(pid) && (name === undefined || name.toLowerCase().includes(harness) || /^node/i.test(name))) return 'alive';
    this.deaths.set(id, { pid, at: this.now() });
    return 'dead';
  }

  private logOf(id: string): LogState | undefined {
    return this.db.prepare(`SELECT last_turn, last_event_ms, start_ms,
        (SELECT start_ms FROM prompt WHERE session_id = session.id ORDER BY seq DESC LIMIT 1) AS prompt_ms
        FROM session WHERE id = ?`).get(id) as LogState | undefined;
  }

  /** The stored signal, unless the log shows it is out of date: a hook can be lost, and an ended session can be resumed. */
  private signalOf(id: string, log: LogState | undefined): LiveSignal | null {
    const s = getSignal(this.db, id);
    if (!s || !log) return s;
    const last = log.last_event_ms ?? 0;
    if (s.state === 'ended') return last > s.sinceMs + LOG_SLACK_MS ? null : s;
    if (s.source !== 'hook') return s;
    if (s.state === 'idle') {
      return log.last_turn === 'open' && (log.prompt_ms ?? 0) > s.sinceMs + LOG_SLACK_MS ? { ...s, state: 'busy', sinceMs: log.prompt_ms! } : s;
    }
    if (last <= s.sinceMs) return s;
    if (log.last_turn === 'ended' || log.last_turn === 'interrupted') return { ...s, state: 'idle', sinceMs: last, detail: null };
    const step = this.db.prepare('SELECT max(end_ms) AS at FROM step WHERE session_id = ? AND end_ms > ?').get(id, s.sinceMs) as { at: number | null };
    return step.at === null ? s : { ...s, state: 'busy', sinceMs: step.at, detail: null };
  }

  statusOf(sessionId: string): SessionStatus | null {
    const log = this.logOf(sessionId);
    const signal = this.signalOf(sessionId, log);
    if (!log && !signal) return null;
    const openSteps = this.db.prepare(`SELECT command, start_ms FROM step WHERE session_id = ? AND end_ms IS NULL AND start_ms IS NOT NULL
        AND start_ms >= ? ORDER BY start_ms DESC`).all(sessionId, log?.prompt_ms ?? 0) as Array<{ command: string | null; start_ms: number }>;
    const step = openSteps.find((s) => s.command !== null);
    let openCommand = step ? { text: step.command!, startMs: step.start_ms } : null;
    // An approved Codex command is not in the log until it ends; the signal keeps it meanwhile.
    if (!openCommand && signal?.source === 'hook' && signal.state === 'busy' && signal.detail !== null) {
      openCommand = { text: signal.detail, startMs: signal.sinceMs };
    }
    const status = deriveStatus({
      lastTurn: log?.last_turn ?? null,
      lastEventMs: log?.last_event_ms ?? log?.start_ms ?? signal?.sinceMs ?? 0,
      openCommand, signal,
      process: this.processOf(sessionId, signal?.pid ?? null, signal?.sinceMs ?? 0),
      now: this.now(),
    });
    if (status.kind === 'permission' && status.detail === null && openSteps.length === 1) status.detail = openSteps[0]!.command;
    return status;
  }

  /** Tells listeners which sessions changed since the last pass. */
  private tell(): void {
    const since = this.now() - LOG_WATCH_MS;
    const ids = new Set<string>((this.db.prepare(`SELECT session_id AS id FROM live_signal WHERE state <> 'ended'
        UNION SELECT id FROM session WHERE last_event_ms > ?`).all(since) as Array<{ id: string }>).map((r) => r.id));
    for (const id of this.told.keys()) ids.add(id);
    const changed: string[] = [];
    for (const id of ids) {
      const status = this.statusOf(id);
      if (!status) continue;
      const before = this.told.get(id);
      const over = status.kind === 'ended' || status.kind === 'crashed';
      if (before && before.kind === status.kind && before.detail === status.detail) {
        if (over && (status.sinceMs < since)) this.told.delete(id);
        continue;
      }
      // Seen for the first time and long over: nothing happened now.
      if (!before && over && status.sinceMs < since) continue;
      this.told.set(id, status);
      changed.push(id);
      // An unanswered permission request ends with its session.
      if (over && getSignal(this.db, id)?.state === 'permission') {
        recordEvent(this.db, id, 'ended', before ? this.now() : status.sinceMs, 'registry');
      }
    }
    if (changed.length === 0) return;
    changed.sort();
    for (const fn of this.listeners) {
      try { fn(changed); } catch { /* a listener's error never stops the monitor */ }
    }
  }
}
