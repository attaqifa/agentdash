import type { Db } from '../db/db.js';
import type { Engine } from '../engine.js';
import type { Tables } from '../metrics/tables.js';
import { packageVersion } from '../config.js';
import { getSession, listSessions, sessionCommands, sessionFiles, sessionPrompts, sessionSteps, type SessionFilter, type StatusOf } from '../queries/session.js';
import { quotaStrip } from '../queries/quota.js';
import { nowView } from '../queries/now.js';
import { daySummary } from '../queries/today.js';
import { parseStatusLine, storeStatusLine } from '../quota/status-line.js';
import type { LiveClaudeQuota } from '../quota/live-claude.js';
import { applyHook, parseHookEvent } from '../live/hook-events.js';

export interface RouteContext { db: Db; engine: Engine; tables: Tables; now: () => number; dataDir: string; onSignal: (sessionIds: string[]) => void; onQuota: () => void; statusOf: StatusOf; liveQuota: LiveClaudeQuota | null }
export type RouteResult = { status: number; body: unknown } | { status: number; html: string };

export const HOME_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>agentdash</title></head>
<body><p>agentdash is running. The dashboard arrives in a later version. The API is at /api/health.</p></body></html>`;

function filterOf(q: URLSearchParams): SessionFilter {
  const f: SessionFilter = {};
  for (const k of ['harness', 'project', 'branch', 'model', 'lastTurn', 'q'] as const) {
    const v = q.get(k);
    if (v !== null && v !== '') f[k] = v;
  }
  for (const k of ['from', 'to', 'limit', 'offset'] as const) {
    const v = q.get(k);
    if (v !== null && v !== '' && Number.isFinite(Number(v))) f[k] = Number(v);
  }
  if (q.get('hadFailures') === '1') f.hadFailures = true;
  if (q.get('hitCompaction') === '1') f.hitCompaction = true;
  return f;
}

type PostHandler = (ctx: RouteContext, body: unknown) => RouteResult;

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
};

/** The handler for a POST path, or null when that path only answers GET. */
export function postRoute(pathname: string): PostHandler | null {
  return Object.hasOwn(POST_ROUTES, pathname) ? POST_ROUTES[pathname]! : null;
}

const notFound: RouteResult = { status: 404, body: { error: 'Not found.' } };

export function route(ctx: RouteContext, url: URL): RouteResult {
  const { db, tables } = ctx;
  if (url.pathname === '/') return { status: 200, html: HOME_HTML };
  const parts = url.pathname.split('/').slice(1).map((p) => decodeURIComponent(p));
  if (parts[0] !== 'api') return notFound;
  const [, what, id, tab, extra] = parts;
  if (extra !== undefined) return notFound;
  switch (what) {
    case 'health':
      return id === undefined ? { status: 200, body: { version: packageVersion(), dataDir: ctx.dataDir, adapters: ctx.engine.health(), liveClaudeQuota: ctx.liveQuota?.state() ?? null } } : notFound;
    case 'quota':
      return id === undefined ? { status: 200, body: quotaStrip(db, ctx.now()) } : notFound;
    case 'settings':
      return id === undefined && ctx.liveQuota ? { status: 200, body: { liveClaudeQuota: ctx.liveQuota.state() } } : notFound;
    case 'now':
      if (id !== undefined) return notFound;
      void ctx.liveQuota?.check(); // the answer arrives as a quota event
      return { status: 200, body: nowView(db, ctx.now(), tables, ctx.statusOf) };
    case 'today': {
      if (id !== undefined) return notFound;
      const d = new Date(ctx.now());
      d.setHours(0, 0, 0, 0);
      const start = d.getTime();
      d.setDate(d.getDate() + 1);
      return { status: 200, body: daySummary(db, start, d.getTime(), tables) };
    }
    case 'sessions': {
      if (id === undefined) return { status: 200, body: listSessions(db, filterOf(url.searchParams), tables, ctx.statusOf) };
      const detail = getSession(db, id, tables, ctx.now(), ctx.statusOf);
      if (!detail) return notFound;
      switch (tab) {
        case undefined: return { status: 200, body: detail };
        case 'prompts': return { status: 200, body: sessionPrompts(db, id) };
        case 'steps': return { status: 200, body: sessionSteps(db, id) };
        case 'files': return { status: 200, body: sessionFiles(db, id) };
        case 'commands': return { status: 200, body: sessionCommands(db, id) };
        default: return notFound;
      }
    }
    default:
      return notFound;
  }
}
