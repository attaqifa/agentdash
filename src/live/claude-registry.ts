import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SignalState } from './types.js';
import { belongsTo, isAlive, type ProcInfo } from './process.js';

export interface RegistryEntry {
  pid: number;
  sessionId: string;
  state: SignalState;
  sinceMs: number;
  detail: string | null;
  alive: boolean;
}

export interface RegistryDeps {
  isAlive(pid: number): boolean;
  /** When the computer started. A file last written before that belongs to a process that is gone. */
  bootMs: number;
  /** What the process list said about these pids, to notice one that now belongs to something else. */
  procs: Map<number, ProcInfo>;
}

/** The files beside these (`*.key`) hold a peer token and are never opened. */
const SESSION_FILE = /^\d+\.json$/;

function stateOf(status: unknown, waitingFor: string | null): { state: SignalState; detail: string | null } | null {
  switch (status) {
    case 'busy': return { state: 'busy', detail: null };
    case 'idle': return { state: 'idle', detail: null };
    case 'waiting': return waitingFor === 'permission prompt' ? { state: 'permission', detail: null } : { state: 'input', detail: waitingFor };
    default: return null;
  }
}

function sessionFiles(claudeHome: string): string[] {
  try {
    const dir = path.join(claudeHome, 'sessions');
    return fs.readdirSync(dir).filter((n) => SESSION_FILE.test(n)).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

const defaults = (): RegistryDeps => ({ isAlive, bootMs: Date.now() - os.uptime() * 1000, procs: new Map() });

/** What every Claude Code process says about its session, from ~/.claude/sessions/<pid>.json. */
export function readRegistry(claudeHome: string, d: RegistryDeps = defaults()): RegistryEntry[] {
  const out: RegistryEntry[] = [];
  for (const file of sessionFiles(claudeHome)) {
    let j: Record<string, unknown> | null;
    try {
      j = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    } catch {
      continue; // half-written or just deleted: the next change brings it back
    }
    if (typeof j !== 'object' || j === null || j.spare === true || typeof j.sessionId !== 'string') continue;
    const mapped = stateOf(j.status, typeof j.waitingFor === 'string' ? j.waitingFor : null);
    if (!mapped) continue;
    const pid = parseInt(path.basename(file), 10);
    const updated = typeof j.updatedAt === 'number' ? j.updatedAt : null;
    const since = typeof j.statusUpdatedAt === 'number' ? j.statusUpdatedAt : updated;
    if (since === null) continue;
    const alive = d.isAlive(pid) && (updated ?? since) >= d.bootMs && belongsTo(d.procs.get(pid), 'claude', updated ?? since);
    out.push({ pid, sessionId: j.sessionId, ...mapped, sinceMs: since, alive });
  }
  return out;
}

/** Calls onChange when a session file appears, changes or goes away. Returns a function that stops watching. */
export function watchRegistry(claudeHome: string, onChange: () => void, pollMs = 1000): () => void {
  let watcher: fs.FSWatcher | null = null;
  let last = '';
  const stamp = () => sessionFiles(claudeHome).map((f) => {
    try { const s = fs.statSync(f); return `${f}:${s.mtimeMs}:${s.size}`; } catch { return ''; }
  }).join('|');
  const check = () => {
    const s = stamp();
    if (s === last) return;
    last = s;
    onChange();
  };
  const attach = () => {
    if (watcher) return;
    try {
      const w = fs.watch(path.join(claudeHome, 'sessions'), check);
      w.on('error', () => { w.close(); if (watcher === w) watcher = null; });
      watcher = w;
    } catch {
      /* no folder yet: polling covers it, and tries again */
    }
  };
  last = stamp();
  attach();
  const timer = setInterval(() => { attach(); check(); }, pollMs);
  timer.unref();
  return () => { clearInterval(timer); watcher?.close(); watcher = null; };
}
