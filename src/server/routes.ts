import type { Db } from '../db/db.js';
import type { Engine } from '../engine.js';
import type { Tables } from '../metrics/tables.js';
import { packageVersion } from '../config.js';
import { getSession, isSort, listSessions, markSeen, sessionCommands, sessionFacets, sessionFiles, sessionPrompts, sessionSteps, type SessionFilter, type StatusOf } from '../queries/session.js';
import { dayLanes } from '../queries/day.js';
import { sessionMarks } from '../queries/marks.js';
import { fileChanges, stepContent, transcript } from '../content/session.js';
import type { LineReader } from '../content/lines.js';
import { readSettings, writeSettings } from '../settings.js';
import { applySetup, isSetupItem, setupPlan, setupStates, type SetupContext } from '../setup/web.js';
import { quotaStrip } from '../queries/quota.js';
import { nowView } from '../queries/now.js';
import { daySummary } from '../queries/today.js';
import { parseStatusLine, storeStatusLine } from '../quota/status-line.js';
import type { LiveClaudeQuota } from '../quota/live-claude.js';
import { applyHook, parseHookEvent } from '../live/hook-events.js';

export interface RouteContext {
  db: Db; engine: Engine; tables: Tables; now: () => number; dataDir: string; reader: LineReader;
  onSignal: (sessionIds: string[]) => void; onSeen: (sessionIds: string[]) => void; onQuota: () => void;
  statusOf: StatusOf; liveQuota: LiveClaudeQuota | null; setup: SetupContext | null;
}
export interface RouteResult { status: number; body: unknown }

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
  if (f.limit !== undefined) f.limit = Math.min(200, Math.max(1, Math.trunc(f.limit)));
  if (f.offset !== undefined) f.offset = Math.max(0, Math.trunc(f.offset));
  const sort = q.get('sort');
  if (sort !== null && isSort(sort)) f.sort = sort;
  return f;
}

/** Local midnight before `at`, and the one after it. */
function dayOf(at: number): [number, number] {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  const start = d.getTime();
  d.setDate(d.getDate() + 1);
  return [start, d.getTime()];
}

type PostHandler = (ctx: RouteContext, body: unknown) => RouteResult;
const bad = (error: string): RouteResult => ({ status: 400, body: { error } });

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
  '/api/settings': (ctx, body) => {
    const b = (body ?? {}) as Record<string, unknown>;
    const change: { showContent?: boolean; setupHintClosed?: boolean } = {};
    for (const k of ['showContent', 'setupHintClosed'] as const) if (typeof b[k] === 'boolean') change[k] = b[k];
    if (Object.keys(change).length === 0) return bad('Nothing to save.');
    writeSettings(ctx.dataDir, change);
    return { status: 200, body: settingsOf(ctx) };
  },
  '/api/seen': (ctx, body) => {
    const id = (body as { sessionId?: unknown } | null)?.sessionId;
    if (typeof id !== 'string') return bad('Say which session.');
    if (!markSeen(ctx.db, id, ctx.now())) return notFound;
    ctx.onSeen([id]);
    return { status: 204, body: null };
  },
  '/api/setup': (ctx, body) => {
    if (!ctx.setup) return notFound;
    const b = (body ?? {}) as { item?: unknown; remove?: unknown; id?: unknown };
    if (!isSetupItem(b.item) || typeof b.id !== 'string') return bad('Send the item and the id of the change you looked at.');
    try {
      const done = applySetup(ctx.setup, b.item, b.remove === true, b.id);
      return done ? { status: 200, body: done } : { status: 409, body: { error: 'The file changed after this diff was made. Look at the new diff first.' } };
    } catch (e) {
      return { status: 409, body: { error: (e as Error).message } };
    }
  },
};

function settingsOf(ctx: RouteContext): unknown {
  const s = readSettings(ctx.dataDir);
  return { showContent: s.showContent, setupHintClosed: s.setupHintClosed, liveClaudeQuota: ctx.liveQuota?.state() ?? null };
}

/** The handler for a POST path, or null when that path only answers GET. */
export function postRoute(pathname: string): PostHandler | null {
  return Object.hasOwn(POST_ROUTES, pathname) ? POST_ROUTES[pathname]! : null;
}

const notFound: RouteResult = { status: 404, body: { error: 'Not found.' } };
const ok = (body: unknown): RouteResult => ({ status: 200, body });

/** Prompts, replies, diffs and output of one session, read from its log. Null when the address is not one of these. */
function contentRoute(ctx: RouteContext, id: string, tab: string | undefined, key: string | undefined, q: URLSearchParams): Promise<RouteResult> | RouteResult | null {
  const { db, reader } = ctx;
  let answer: Promise<unknown>;
  if (tab === 'steps' && key !== undefined) answer = stepContent(db, reader, id, key);
  else if (key !== undefined) return null;
  else if (tab === 'transcript') {
    const agent = q.get('agent');
    const prompt = Number(q.get('prompt'));
    if (!agent && !(Number.isInteger(prompt) && prompt > 0)) return bad('Say which prompt or agent.');
    answer = transcript(db, reader, id, agent ? { agent } : { prompt }, Math.max(0, Math.trunc(Number(q.get('after')) || 0)));
  } else if (tab === 'diff') {
    const path = q.get('path');
    if (!path) return bad('Say which file.');
    answer = fileChanges(db, reader, id, path);
  } else return null;
  if (!readSettings(ctx.dataDir).showContent) return { status: 403, body: { error: 'Reading transcripts is turned off in Settings.' } };
  return answer.then(ok);
}

export function route(ctx: RouteContext, url: URL): RouteResult | Promise<RouteResult> {
  const { db, tables } = ctx;
  let parts: string[];
  try {
    parts = url.pathname.split('/').slice(1).map((p) => decodeURIComponent(p));
  } catch {
    return bad('Not a valid address.');
  }
  if (parts[0] !== 'api') return notFound;
  const [, what, id, tab, key, extra] = parts;
  if (extra !== undefined || (key !== undefined && what !== 'sessions') || (tab !== undefined && what !== 'sessions')) return notFound;
  switch (what) {
    case 'health':
      return id === undefined ? ok({ version: packageVersion(), dataDir: ctx.dataDir, adapters: ctx.engine.health(), liveClaudeQuota: ctx.liveQuota?.state() ?? null }) : notFound;
    case 'quota':
      return id === undefined ? ok(quotaStrip(db, ctx.now())) : notFound;
    case 'settings':
      return id === undefined ? ok(settingsOf(ctx)) : notFound;
    case 'tables':
      return id === undefined ? ok({ prices: tables.prices, context: tables.context }) : notFound;
    case 'facets':
      return id === undefined ? ok(sessionFacets(db, url.searchParams.get('project') || undefined)) : notFound;
    case 'setup': {
      if (!ctx.setup) return notFound;
      if (id === undefined) return ok(setupStates(db, ctx.setup));
      if (!isSetupItem(id)) return notFound;
      try {
        return ok({ plan: setupPlan(ctx.setup, id, url.searchParams.get('remove') === '1') });
      } catch (e) {
        return { status: 409, body: { error: (e as Error).message } };
      }
    }
    case 'day': {
      if (id !== undefined) return notFound;
      const at = Number(url.searchParams.get('at') || ctx.now());
      if (!Number.isFinite(at) || Math.abs(at) > 8e15) return bad('Not a time.');
      const [start, end] = dayOf(at);
      return ok({ start, end, now: ctx.now(), lanes: dayLanes(db, start, end, ctx.now(), ctx.statusOf) });
    }
    case 'now':
      if (id !== undefined) return notFound;
      void ctx.liveQuota?.check(); // the answer arrives as a quota event
      return ok(nowView(db, ctx.now(), tables, ctx.statusOf));
    case 'today': {
      if (id !== undefined) return notFound;
      return ok(daySummary(db, ...dayOf(ctx.now()), tables));
    }
    case 'sessions': {
      if (id === undefined) return ok(listSessions(db, filterOf(url.searchParams), tables, ctx.statusOf));
      if (!db.prepare('SELECT 1 FROM session WHERE id = ?').get(id)) return notFound;
      const content = contentRoute(ctx, id, tab, key, url.searchParams);
      if (content) return content;
      if (key !== undefined) return notFound;
      switch (tab) {
        case undefined: return ok(getSession(db, id, tables, ctx.now(), ctx.statusOf));
        case 'prompts': return ok(sessionPrompts(db, id));
        case 'steps': return ok(sessionSteps(db, id));
        case 'files': return ok(sessionFiles(db, id));
        case 'commands': return ok(sessionCommands(db, id));
        case 'marks': return ok(sessionMarks(db, id, tables, ctx.now(), ctx.statusOf(id)));
        default: return notFound;
      }
    }
    default:
      return notFound;
  }
}
