import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { Db } from '../db/db.js';
import type { QuotaWindow } from '../model/types.js';
import { MEASURED_SOURCES } from '../queries/quota.js';
import { readSettings, writeSettings } from '../settings.js';

/** The only address the token is ever sent to. */
const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const EVERY_MS = 5 * 60_000;
const MAX_WAIT_MS = 30 * 60_000;
const LOGIN_RETRY_MS = 60_000;
const TIMEOUT_MS = 10_000;
const MAX_REFUSALS = 3;
const FORMAT_CHANGED = 'usage endpoint format changed';

export interface LiveClaudeQuotaOptions {
  db: Db;
  dataDir: string;
  /** True while a Claude session is working or waiting. */
  isActive: () => boolean;
  /** The text of Claude Code's saved login. Read again for each request and never kept. */
  readCredentials: () => Promise<string>;
  onReading?: () => void;
  now?: () => number;
  fetch?: typeof fetch;
}

export interface LiveQuotaState { enabled: boolean; acceptedAt: number | null; disabledReason: string | null; problem: string | null }

interface Reading { window: QuotaWindow; usedPct: number; resetsAt: number }

/** Reads Claude Code's saved login: a file, or the Keychain on macOS. */
export function credentialsReader(claudeHome: string): () => Promise<string> {
  if (process.platform !== 'darwin') return () => fs.readFile(path.join(claudeHome, '.credentials.json'), 'utf8');
  return () => new Promise((resolve, reject) => {
    execFile('/usr/bin/security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'], { timeout: TIMEOUT_MS },
      (err, stdout) => (err ? reject(new Error('no saved login')) : resolve(stdout)));
  });
}

function parseLogin(text: string): { token: string; expiresAt: number | null } | null {
  try {
    const o = (JSON.parse(text) as { claudeAiOauth?: { accessToken?: unknown; expiresAt?: unknown } } | null)?.claudeAiOauth;
    if (typeof o?.accessToken !== 'string' || !/^[\x21-\x7e]+$/.test(o.accessToken)) return null;
    return { token: o.accessToken, expiresAt: typeof o.expiresAt === 'number' ? o.expiresAt : null };
  } catch {
    return null;
  }
}

/** The windows in a reply, or null when it does not look like one. A window that has not started has no reset time. */
function parseUsage(body: unknown): Reading[] | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const out: Reading[] = [];
  let known = false;
  for (const window of ['five_hour', 'seven_day'] as const) {
    const w = (body as Record<string, unknown>)[window];
    if (w === null || w === undefined) continue;
    const { utilization, resets_at: resets } = w as { utilization?: unknown; resets_at?: unknown };
    if (typeof utilization !== 'number' || !Number.isFinite(utilization)) return null;
    known = true;
    if (resets === null) continue;
    const resetsAt = typeof resets === 'string' ? Date.parse(resets) : NaN;
    if (!Number.isFinite(resetsAt)) return null;
    out.push({ window, usedPct: utilization, resetsAt });
  }
  return known ? out : null;
}

/** Asks Anthropic how much of the Claude quota is used. Off until the user accepts it in Settings. */
export class LiveClaudeQuota {
  private readonly now: () => number;
  private readonly fetch: typeof fetch;
  private nextAt = 0;
  private waitMs = EVERY_MS;
  private refusals = 0;
  private problem: string | null = null;
  private asking: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(private readonly o: LiveClaudeQuotaOptions) {
    this.now = o.now ?? Date.now;
    this.fetch = o.fetch ?? fetch;
  }

  state(): LiveQuotaState {
    return { ...readSettings(this.o.dataDir).liveClaudeQuota, problem: this.problem };
  }

  /** The caller must have the user's explicit acceptance before turning it on. */
  setEnabled(on: boolean): void {
    const old = readSettings(this.o.dataDir).liveClaudeQuota;
    writeSettings(this.o.dataDir, { liveClaudeQuota: { enabled: on, acceptedAt: on ? this.now() : old.acceptedAt, disabledReason: null } });
    this.nextAt = 0;
    this.waitMs = EVERY_MS;
    this.refusals = 0;
    this.problem = null;
  }

  start(): void {
    this.timer = setInterval(() => { void this.tick(); }, LOGIN_RETRY_MS);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** The regular check: only while a Claude session is active. */
  async tick(): Promise<void> {
    if (this.enabled() && this.o.isActive()) await this.check();
  }

  /** Asks now, unless the last reading is recent or an earlier failure says to wait. Never throws. */
  check(): Promise<void> {
    if (this.asking) return this.asking;
    if (!this.enabled() || this.now() < this.nextAt || this.hasRecentReading()) return Promise.resolve();
    this.asking = this.ask().catch(() => {}).finally(() => { this.asking = null; });
    return this.asking;
  }

  private enabled(): boolean {
    return !this.stopped && readSettings(this.o.dataDir).liveClaudeQuota.enabled;
  }

  private hasRecentReading(): boolean {
    const marks = MEASURED_SOURCES.map(() => '?').join(', ');
    const r = this.o.db.prepare(`SELECT max(observed_ms) AS at FROM quota_snapshot WHERE harness = 'claude' AND used_pct IS NOT NULL AND source IN (${marks})`)
      .get(...MEASURED_SOURCES) as { at: number | null };
    return r.at !== null && this.now() - r.at < EVERY_MS;
  }

  private async ask(): Promise<void> {
    const login = parseLogin(await this.o.readCredentials().catch(() => ''));
    if (!login || (login.expiresAt !== null && login.expiresAt <= this.now())) {
      this.problem = login ? 'Claude login expired; waiting for Claude Code to refresh it' : 'no saved Claude login found';
      this.nextAt = this.now() + LOGIN_RETRY_MS;
      return;
    }
    let status: number;
    let body: unknown;
    try {
      const res = await this.fetch(USAGE_URL, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${login.token}`, 'anthropic-beta': 'oauth-2025-04-20', accept: 'application/json' },
      });
      status = res.status;
      const text = await res.text();
      try { body = JSON.parse(text); } catch { body = undefined; }
    } catch {
      // The error text could hold the request, so only the fact is kept.
      return this.backOff('usage endpoint not reachable');
    }
    if (!this.enabled()) return;
    if (status === 401 || status === 403) return this.refused(status);
    this.refusals = 0;
    if (status !== 200) return this.backOff(`usage endpoint answered ${status}`);
    this.waitMs = EVERY_MS;
    this.nextAt = this.now() + EVERY_MS;
    const readings = parseUsage(body);
    this.problem = readings ? null : FORMAT_CHANGED;
    if (!readings || readings.length === 0) return;
    const put = this.o.db.prepare(`INSERT OR IGNORE INTO quota_snapshot (harness, window, used_pct, resets_at_ms, observed_ms, source)
        VALUES ('claude', ?, ?, ?, ?, 'usage_endpoint')`);
    for (const r of readings) put.run(r.window, r.usedPct, r.resetsAt, this.now());
    this.o.onReading?.();
  }

  private backOff(problem: string): void {
    this.problem = problem;
    this.waitMs = Math.min(this.waitMs * 2, MAX_WAIT_MS);
    this.nextAt = this.now() + this.waitMs;
  }

  private refused(status: number): void {
    this.refusals++;
    this.problem = `usage endpoint refused the login (${status})`;
    this.nextAt = this.now() + EVERY_MS;
    if (this.refusals < MAX_REFUSALS) return;
    const { acceptedAt } = readSettings(this.o.dataDir).liveClaudeQuota;
    writeSettings(this.o.dataDir, { liveClaudeQuota: { enabled: false, acceptedAt,
      disabledReason: `Anthropic refused the request ${MAX_REFUSALS} times in a row (${status}).` } });
  }
}
