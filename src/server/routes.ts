import type { Db } from '../db/db.js';
import type { Engine } from '../engine.js';
import type { Tables } from '../metrics/tables.js';
import { packageVersion } from '../config.js';
import { getSession, listSessions, sessionCommands, sessionFiles, sessionPrompts, sessionSteps, type SessionFilter, type StatusOf } from '../queries/session.js';
import { parseLimits } from '../alerts.js';
import { readSettings, writeSettings } from '../settings.js';
import { recap, type RecapRange } from '../queries/recap.js';
import { quotaStrip } from '../queries/quota.js';
import { nowView } from '../queries/now.js';
import { lanes, liveView, workSteps } from '../queries/live.js';
import { sessionShape } from '../queries/shape.js';
import { fileEdits, sessionMessages, stepDetail } from '../queries/detail.js';
import { sessionFlow } from '../queries/flow.js';
import { scriptChanges } from '../queries/changes.js';
import { usageView } from '../queries/usage.js';
import { analytics, yearView } from '../queries/analytics.js';
import { daysCsv, sessionsCsv } from '../queries/export.js';
import { configuration, configurationText, homesOf } from '../configuration.js';
import { tableFormat } from '../win.js';
import { autostartState } from '../setup/autostart.js';
import { webFile } from './web.js';
import { daySummary } from '../queries/today.js';
import { parseStatusLine, storeStatusLine } from '../quota/status-line.js';
import type { LiveClaudeQuota } from '../quota/live-claude.js';
import { applyHook, parseHookEvent } from '../live/hook-events.js';
import type { Notifier } from '../notify/notifier.js';
import type { Archiver } from '../archive.js';
import type { ExchangeRates } from '../currency.js';
import { overview, repoStates } from '../queries/overview.js';

export interface RouteContext { db: Db; engine: Engine; tables: Tables; now: () => number; dataDir: string; onSignal: (sessionIds: string[]) => void; onQuota: () => void; statusOf: StatusOf; liveQuota: LiveClaudeQuota | null; notifier: Notifier | null; archive: Archiver | null; currency: ExchangeRates | null; env: NodeJS.ProcessEnv | null }
export type RouteResult = { status: number; body: unknown } | { status: number; file: Buffer; type: string; /** Saves the file under this name instead of showing it. */ saveAs?: string };

function filterOf(q: URLSearchParams): SessionFilter {
  const f: SessionFilter = {};
  for (const k of ['harness', 'project', 'branch', 'model', 'lastTurn', 'q', 'sort'] as const) {
    const v = q.get(k);
    if (v !== null && v !== '') f[k] = v;
  }
  for (const k of ['from', 'to', 'limit', 'offset'] as const) {
    const v = q.get(k);
    if (v !== null && v !== '' && Number.isFinite(Number(v))) f[k] = Number(v);
  }
  if (q.get('hadFailures') === '1') f.hadFailures = true;
  if (q.get('hitCompaction') === '1') f.hitCompaction = true;
  if (q.get('hideEmpty') === '1') f.hideEmpty = true;
  return f;
}

const daysOf = (url: URL) => Math.min(90, Math.max(1, Math.round(Number(url.searchParams.get('days'))) || 14));

type PostHandler = (ctx: RouteContext, body: unknown) => RouteResult | Promise<RouteResult>;

const POST_ROUTES: Record<string, PostHandler> = {
  '/api/hook': (ctx, body) => {
    const event = parseHookEvent(body, ctx.now());
    if (!event) return { status: 400, body: { error: 'Not a hook event.' } };
    const id = applyHook(ctx.db, event);
    if (id !== null) ctx.onSignal([id]);
    return { status: 204, body: null };
  },
  '/api/statusline': (ctx, body) => {
    const event = parseStatusLine(body, ctx.now());
    if (!event) return { status: 400, body: { error: 'Not a status line reading.' } };
    if (storeStatusLine(ctx.db, event)) ctx.onQuota();
    return { status: 204, body: null };
  },
  '/api/settings/live-claude-quota': (ctx, body) => {
    if (!ctx.liveQuota) return notFound;
    const b = (body ?? {}) as { enabled?: unknown; accept?: unknown };
    if (typeof b.enabled !== 'boolean') return { status: 400, body: { error: 'Say enabled: true or false.' } };
    if (b.enabled && b.accept !== true) return { status: 400, body: { error: 'Accept the risk first: send accept: true.' } };
    ctx.liveQuota.setEnabled(b.enabled);
    return { status: 200, body: { liveClaudeQuota: ctx.liveQuota.state() } };
  },
  '/api/settings/notifications': (ctx, body) => {
    if (!ctx.notifier) return notFound;
    const b = (body ?? {}) as { enabled?: unknown };
    if (typeof b.enabled !== 'boolean') return { status: 400, body: { error: 'Say enabled: true or false.' } };
    ctx.notifier.setEnabled(b.enabled);
    return { status: 200, body: { notifications: ctx.notifier.state() } };
  },
  '/api/settings/archive': (ctx, body) => {
    if (!ctx.archive) return notFound;
    const b = (body ?? {}) as { enabled?: unknown };
    if (typeof b.enabled !== 'boolean') return { status: 400, body: { error: 'Say enabled: true or false.' } };
    ctx.archive.setEnabled(b.enabled);
    return { status: 200, body: { archive: ctx.archive.state() } };
  },
  '/api/settings/currency': async (ctx, body) => {
    if (!ctx.currency) return notFound;
    const { online, code } = (body ?? {}) as { online?: unknown; code?: unknown };
    if (typeof online === 'boolean' && code === undefined) await ctx.currency.setOnline(online);
    else if (typeof code !== 'string' || online !== undefined) return { status: 400, body: { error: 'Say online: true or false, or a currency code.' } };
    else if (!ctx.currency.setCode(code)) return { status: 400, body: { error: 'There is no exchange rate for that currency.' } };
    return { status: 200, body: { currency: ctx.currency.state() } };
  },
  '/api/settings/alerts': (ctx, body) => {
    const change = parseLimits(body);
    if (!change) return { status: 400, body: { error: 'That is not a limit agentdash can use.' } };
    const alerts = { ...readSettings(ctx.dataDir).alerts, ...change };
    writeSettings(ctx.dataDir, { alerts });
    return { status: 200, body: { alerts } };
  },
  '/api/notifications/test': (ctx) => (ctx.notifier ? ctx.notifier.test().then((notifications) => ({ status: 200, body: { notifications } })) : notFound),
  // The page asks this every few seconds, to learn whether to notify by itself.
  '/api/focus': (ctx, body) => {
    if ((body as { focused?: unknown } | null)?.focused === true) ctx.notifier?.focus();
    return { status: 200, body: { notifications: ctx.notifier?.state().enabled ?? false } };
  },
};

/** The handler for a POST path, or null when that path only answers GET. */
export function postRoute(pathname: string): PostHandler | null {
  return Object.hasOwn(POST_ROUTES, pathname) ? POST_ROUTES[pathname]! : null;
}

const notFound: RouteResult = { status: 404, body: { error: 'Not found.' } };

export function route(ctx: RouteContext, url: URL): RouteResult | Promise<RouteResult> {
  const { db, tables } = ctx;
  const parts = url.pathname.split('/').slice(1).map((p) => decodeURIComponent(p));
  if (parts[0] !== 'api') {
    const f = webFile(url.pathname);
    return f ? { status: 200, ...f } : notFound;
  }
  const [, what, id, tab, item, extra] = parts;
  if (extra !== undefined || (item !== undefined && tab !== 'steps')) return notFound;
  switch (what) {
    case 'health':
      return id === undefined ? { status: 200, body: { version: packageVersion(), dataDir: ctx.dataDir, adapters: ctx.engine.health(), liveClaudeQuota: ctx.liveQuota?.state() ?? null, notifications: ctx.notifier?.state() ?? null, archive: ctx.archive?.state() ?? null, currency: ctx.currency?.state() ?? null, alerts: readSettings(ctx.dataDir).alerts, autostart: ctx.env ? autostartState(ctx.env) : null } } : notFound;
    // The command line asks this to learn whether agentdash runs already.
    case 'running':
      return id === undefined ? { status: 200, body: { pid: process.pid } } : notFound;
    case 'quota':
      return id === undefined ? { status: 200, body: quotaStrip(db, ctx.now()) } : notFound;
    case 'currency':
      return id === undefined && ctx.currency ? { status: 200, body: ctx.currency.state() } : notFound;
    case 'settings':
      return id === undefined && ctx.liveQuota ? { status: 200, body: { liveClaudeQuota: ctx.liveQuota.state() } } : notFound;
    case 'now':
      if (id !== undefined) return notFound;
      void ctx.liveQuota?.check(); // the answer arrives as a quota event
      return { status: 200, body: nowView(db, ctx.now(), tables, ctx.statusOf, readSettings(ctx.dataDir).alerts) };
    case 'live':
      if (id !== undefined) return notFound;
      void ctx.liveQuota?.check(); // the answer arrives as a quota event
      return { status: 200, body: { ...liveView(db, ctx.now(), tables, ctx.statusOf, readSettings(ctx.dataDir).alerts), reading: ctx.engine.reading() } };
    case 'overview':
      return id === undefined ? { status: 200, body: overview(db, ctx.now(), tables, ctx.statusOf) } : notFound;
    case 'recap': {
      if (id !== undefined) return notFound;
      const range: RecapRange = url.searchParams.get('range') === 'week' ? 'week' : 'day';
      const back = Math.min(400, Math.max(0, Math.round(Number(url.searchParams.get('back'))) || 0));
      return { status: 200, body: recap(db, ctx.now(), range, back, tables, ctx.statusOf) };
    }
    case 'repos':
      return id === undefined ? repoStates(db, ctx.now()).then((body) => ({ status: 200, body })) : notFound;
    case 'lanes': {
      if (id !== undefined) return notFound;
      const to = ctx.now();
      const from = to - Math.min(168, Math.max(1, Number(url.searchParams.get('hours')) || 12)) * 3_600_000;
      return { status: 200, body: { from, to, lanes: lanes(db, from, to, to, ctx.statusOf) } };
    }
    case 'usage': {
      if (id !== undefined) return notFound;
      return { status: 200, body: usageView(db, ctx.now(), daysOf(url), tables) };
    }
    case 'analytics':
      return id === undefined ? { status: 200, body: analytics(db, ctx.now(), daysOf(url), tables) } : notFound;
    case 'year':
      return id === undefined ? { status: 200, body: yearView(db, ctx.now()) } : notFound;
    case 'export': {
      if (tab !== undefined) return notFound;
      const today = new Date(ctx.now()).toLocaleDateString('sv-SE');
      const type = 'text/csv; charset=utf-8';
      if (id === 'sessions.csv') return { status: 200, file: sessionsCsv(db, filterOf(url.searchParams), tables, tableFormat()), type, saveAs: `agentdash-sessions-${today}.csv` };
      if (id === 'days.csv') return { status: 200, file: daysCsv(db, ctx.now(), daysOf(url), tables, tableFormat()), type, saveAs: `agentdash-days-${today}.csv` };
      return notFound;
    }
    case 'configuration': {
      if (!ctx.env || tab !== undefined) return notFound;
      const homes = homesOf(ctx.env);
      const project = url.searchParams.get('project') || null;
      if (id === undefined) return { status: 200, body: configuration(db, homes, project, ctx.now()) };
      const found = id === 'text' ? configurationText(db, homes, project, url.searchParams.get('path') ?? '', ctx.now()) : null;
      return found ? { status: 200, body: found } : notFound;
    }
    case 'today': {
      if (id !== undefined) return notFound;
      const d = new Date(ctx.now());
      d.setHours(0, 0, 0, 0);
      const start = d.getTime();
      d.setDate(d.getDate() + 1);
      return { status: 200, body: daySummary(db, start, d.getTime(), tables) };
    }
    case 'sessions': {
      if (id === undefined) {
        const list = listSessions(db, filterOf(url.searchParams), tables, ctx.statusOf);
        if (url.searchParams.get('shape') !== '1') return { status: 200, body: list };
        return { status: 200, body: { ...list, sessions: list.sessions.map((s) => ({ ...s, shape: sessionShape(db, s.id) })) } };
      }
      const detail = getSession(db, id, tables, ctx.now(), ctx.statusOf);
      if (!detail) return notFound;
      switch (tab) {
        case undefined: return { status: 200, body: detail };
        case 'prompts': return { status: 200, body: sessionPrompts(db, id) };
        case 'steps': {
          if (item !== undefined) {
            const step = stepDetail(db, id, item);
            return step ? { status: 200, body: step } : notFound;
          }
          const steps = sessionSteps(db, id);
          return { status: 200, body: url.searchParams.get('work') === '1' ? workSteps(steps) : steps };
        }
        case 'flow': return { status: 200, body: sessionFlow(db, id) };
        case 'changes': return scriptChanges(db, id, ctx.now(), ctx.statusOf).then((body) => ({ status: 200, body }));
        case 'edits': return { status: 200, body: fileEdits(db, id, url.searchParams.get('path') ?? '') };
        case 'messages': return { status: 200, body: sessionMessages(db, id) };
        case 'files': return { status: 200, body: sessionFiles(db, id) };
        case 'commands': return { status: 200, body: sessionCommands(db, id) };
        default: return notFound;
      }
    }
    default:
      return notFound;
  }
}
