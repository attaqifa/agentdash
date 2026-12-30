import path from 'node:path';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dataDir, loadOrCreateConfig, portIsFree } from './config.js';
import { openDb } from './db/db.js';
import { Engine } from './engine.js';
import { Archiver } from './archive.js';
import { bundledTables } from './metrics/tables.js';
import os from 'node:os';
import { createClaudeAdapter } from './adapters/claude/adapter.js';
import { createCodexAdapter } from './adapters/codex/adapter.js';
import { createOpencodeAdapter } from './adapters/opencode/adapter.js';
import { startServer } from './server/server.js';
import { system32 } from './win.js';
import { refreshRunners } from './setup/runners.js';
import { credentialsReader, LiveClaudeQuota } from './quota/live-claude.js';
import { ExchangeRates } from './currency.js';
import { LiveMonitor } from './live/monitor.js';
import { Notifier, type Notice } from './notify/notifier.js';
import { showToast } from './notify/toast.js';
import { readSettings, writeSettings } from './settings.js';
import { firstLine } from './model/mask.js';
import { nowView } from './queries/now.js';

const claudeHome = (env: NodeJS.ProcessEnv) => env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

/** The harness adapters, rooted at CLAUDE_CONFIG_DIR, CODEX_HOME and XDG_DATA_HOME (or their defaults). */
export function harnessAdapters(env: NodeJS.ProcessEnv) {
  return [
    createClaudeAdapter(claudeHome(env)),
    createCodexAdapter(env.CODEX_HOME || path.join(os.homedir(), '.codex')),
    createOpencodeAdapter(path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'opencode'), path.join(dataDir(env), 'opencode')),
  ];
}

const AGENTS: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };
const SAYS: Record<Notice['kind'], string> = {
  permission: 'needs your OK', input: 'asks you something', your_turn: 'is done and waits for you',
  stuck: 'gives no sign of life', repeated_failure: 'keeps failing at the same command', context_high: 'has almost filled its context', quota: 'is running out of quota',
};
const ALERTS_MS = 30_000;

/** Starts the server first, then backfills (ready) and follows the logs. */
export async function startApp(o: { env: NodeJS.ProcessEnv; port?: number }): Promise<{ url: string; ready: Promise<void>; stop(): Promise<void> }> {
  const dir = dataDir(o.env);
  mkdirSync(dir, { recursive: true });
  const config = await loadOrCreateConfig(dir, portIsFree);
  const db = openDb(path.join(dir, 'index.db'));
  const tables = bundledTables(dir);
  const engine = new Engine({ db, adapters: harnessAdapters(o.env), tables });
  const archive = new Archiver({
    db, isEnabled: () => readSettings(dir).archive.enabled, saveEnabled: (enabled) => writeSettings(dir, { archive: { enabled } }),
  });
  const currency = new ExchangeRates({ dataDir: dir });
  const monitor = new LiveMonitor({ db, claudeHome: claudeHome(o.env), spoolDir: path.join(dir, 'spool') });
  const wake = () => { void monitor.tick().catch(() => {}); };
  const claudeActive = () => (db.prepare("SELECT session_id AS id FROM live_signal WHERE session_id LIKE 'claude:%' AND state <> 'ended'").all() as Array<{ id: string }>)
    .some((s) => ['running', 'permission', 'input', 'your_turn'].includes(monitor.statusOf(s.id)?.kind ?? ''));
  const liveQuota = new LiveClaudeQuota({
    db, dataDir: dir, isActive: claudeActive, readCredentials: credentialsReader(claudeHome(o.env)), onReading: () => server.notifyQuota(),
  });
  const notifier = new Notifier({
    statusOf: (id) => monitor.statusOf(id),
    // The body is the session's title only: a toast can show on a locked screen.
    send: ({ sessionId, kind, harness }) => {
      if (kind === 'quota') return showToast({ title: `${AGENTS[harness!]} ${SAYS[kind]}`, body: 'See how much is left and which sessions used it.', url: `http://127.0.0.1:${server.port}/#/overview` });
      if (sessionId === '') return showToast({ title: 'agentdash', body: 'Notifications work.', url: `http://127.0.0.1:${server.port}/#/settings` });
      const row = db.prepare('SELECT title FROM session WHERE id = ?').get(sessionId) as { title: string | null } | undefined;
      return showToast({
        title: `${AGENTS[sessionId.slice(0, sessionId.indexOf(':'))] ?? 'An agent'} ${SAYS[kind]}`,
        body: firstLine(row?.title ?? '') || 'Untitled session',
        url: `http://127.0.0.1:${server.port}/#/s/${encodeURIComponent(sessionId)}`,
      });
    },
    isEnabled: () => readSettings(dir).notifications.enabled,
    saveEnabled: (enabled) => writeSettings(dir, { notifications: { enabled } }),
    supported: process.platform === 'win32',
  });
  const server = await startServer({
    db, engine, config, tables, port: o.port ?? config.port, dataDir: dir, onSignal: wake, statusOf: (id) => monitor.statusOf(id), liveQuota, notifier, archive, currency, env: o.env,
  });
  const lastReading = () => (db.prepare('SELECT max(rowid) AS id FROM quota_snapshot').get() as { id: number | null }).id;
  let reading = lastReading();
  engine.onChange((ids) => {
    wake();
    server.notify(ids);
    const latest = lastReading();
    if (latest !== reading) server.notifyQuota();
    reading = latest;
  });
  monitor.onChange((ids) => {
    server.notify(ids);
    notifier.changed(ids);
  });
  const notifying = setInterval(() => { void notifier.tick().catch(() => {}); }, 1000);
  notifying.unref();
  let read = false;
  const alerting = setInterval(() => {
    // Off, or still reading old logs: nothing to compare with yet.
    if (!read || !readSettings(dir).notifications.enabled) return;
    try { void notifier.needs(nowView(db, Date.now(), tables, (id) => monitor.statusOf(id), readSettings(dir).alerts).needsYou); } catch { /* the next look tries again */ }
  }, ALERTS_MS);
  alerting.unref();
  // Hooks read the running port from here, because --port and a busy port can change it.
  const runFile = path.join(dir, 'run.json');
  writeFileSync(runFile, JSON.stringify({ port: server.port, pid: process.pid }));
  refreshRunners(dir);
  monitor.start();
  liveQuota.start();
  currency.start();
  const ready = engine.syncAll().then(() => { read = true; engine.start(); archive.start(); });
  return {
    url: server.url,
    ready,
    async stop() {
      try {
        // Another agentdash may have started since and written its own port.
        if ((JSON.parse(readFileSync(runFile, 'utf8')) as { pid?: number }).pid === process.pid) rmSync(runFile);
      } catch { /* already gone */ }
      clearInterval(notifying);
      clearInterval(alerting);
      monitor.stop();
      liveQuota.stop();
      currency.stop();
      engine.stop();
      await ready.catch(() => {});
      engine.stop();
      await archive.stop();
      await server.close();
      db.close();
    },
  };
}

/** Opens url in the default browser. Never throws. */
export function openBrowser(url: string, spawnFn: typeof spawn = spawn): void {
  try {
    const [cmd, args] =
      process.platform === 'win32' ? [system32('cmd.exe'), ['/c', 'start', '""', url]] :
      process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    const child = spawnFn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    /* the URL is printed anyway */
  }
}
