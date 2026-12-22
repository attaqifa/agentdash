import fs from 'node:fs';
import path from 'node:path';
import { writeText } from './setup/json-file.js';

export interface LiveClaudeQuotaSettings {
  enabled: boolean;
  acceptedAt: number | null;
  /** Why agentdash turned it off by itself. */
  disabledReason: string | null;
}
export interface Settings {
  liveClaudeQuota: LiveClaudeQuotaSettings;
  /** Whether the dashboard may read prompts, replies, diffs and output from the logs. */
  showContent: boolean;
  /** The one-time hint about connecting Codex was closed. */
  setupHintClosed: boolean;
}

const fileOf = (dataDir: string) => path.join(dataDir, 'settings.json');

function readRaw(dataDir: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(fileOf(dataDir), 'utf8'));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The user's settings. Anything missing or unreadable has its default, and the live quota check is then off. */
export function readSettings(dataDir: string): Settings {
  const raw = readRaw(dataDir);
  const q = (raw.liveClaudeQuota ?? {}) as Partial<Record<keyof LiveClaudeQuotaSettings, unknown>>;
  const acceptedAt = typeof q.acceptedAt === 'number' ? q.acceptedAt : null;
  return {
    liveClaudeQuota: {
      enabled: q.enabled === true && acceptedAt !== null,
      acceptedAt,
      disabledReason: typeof q.disabledReason === 'string' ? q.disabledReason : null,
    },
    showContent: raw.showContent !== false,
    setupHintClosed: raw.setupHintClosed === true,
  };
}

/** Saves the given settings and keeps the rest of the file. */
export function writeSettings(dataDir: string, change: Partial<Settings>): void {
  fs.mkdirSync(dataDir, { recursive: true });
  writeText(fileOf(dataDir), JSON.stringify({ ...readRaw(dataDir), ...change }, null, 2) + '\n');
}
