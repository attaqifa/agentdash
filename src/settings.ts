import fs from 'node:fs';
import path from 'node:path';
import { readLimits, type AlertLimits } from './alerts.js';
import { writeText } from './setup/json-file.js';

export interface LiveClaudeQuotaSettings {
  enabled: boolean;
  acceptedAt: number | null;
  /** Why agentdash turned it off by itself. */
  disabledReason: string | null;
}
/** The currency values are shown in, and whether new exchange rates are fetched from the internet. */
export interface CurrencySettings { code: string; online: boolean }
export interface Settings { currency: CurrencySettings; liveClaudeQuota: LiveClaudeQuotaSettings; notifications: { enabled: boolean }; archive: { enabled: boolean }; alerts: AlertLimits }

const fileOf = (dataDir: string) => path.join(dataDir, 'settings.json');

function readRaw(dataDir: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(fileOf(dataDir), 'utf8'));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The user's settings. Anything missing or unreadable is off, except the archive and the alerts: they are on until they are turned off. */
export function readSettings(dataDir: string): Settings {
  const raw = readRaw(dataDir);
  const notifications = (raw.notifications ?? {}) as { enabled?: unknown };
  const archive = (raw.archive ?? {}) as { enabled?: unknown };
  const currency = (raw.currency ?? {}) as Partial<Record<keyof CurrencySettings, unknown>>;
  const q = (raw.liveClaudeQuota ?? {}) as Partial<Record<keyof LiveClaudeQuotaSettings, unknown>>;
  const acceptedAt = typeof q.acceptedAt === 'number' ? q.acceptedAt : null;
  return {
    notifications: { enabled: notifications.enabled === true },
    archive: { enabled: archive.enabled !== false },
    alerts: readLimits(raw.alerts),
    currency: { code: typeof currency.code === 'string' ? currency.code : 'USD', online: currency.online === true },
    liveClaudeQuota: {
      enabled: q.enabled === true && acceptedAt !== null,
      acceptedAt,
      disabledReason: typeof q.disabledReason === 'string' ? q.disabledReason : null,
    },
  };
}

/** Saves the given settings and keeps the rest of the file. */
export function writeSettings(dataDir: string, change: Partial<Settings>): void {
  fs.mkdirSync(dataDir, { recursive: true });
  writeText(fileOf(dataDir), JSON.stringify({ ...readRaw(dataDir), ...change }, null, 2) + '\n');
}
