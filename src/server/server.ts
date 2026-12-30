import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Db } from '../db/db.js';
import type { Engine } from '../engine.js';
import type { Config } from '../config.js';
import type { StatusOf } from '../queries/session.js';
import type { Tables } from '../metrics/tables.js';
import { authorized, hostAllowed, sameToken, tokenCookie } from './auth.js';
import type { LiveClaudeQuota } from '../quota/live-claude.js';
import type { Notifier } from '../notify/notifier.js';
import type { Archiver } from '../archive.js';
import type { ExchangeRates } from '../currency.js';
import { EventHub } from './sse.js';
import { postRoute, route, type RouteResult } from './routes.js';

export interface ServerOptions { db: Db; engine: Engine; config: Config; tables: Tables; port?: number; now?: () => number; dataDir?: string; onSignal?: (sessionIds: string[]) => void; statusOf?: StatusOf; liveQuota?: LiveClaudeQuota; notifier?: Notifier; archive?: Archiver; currency?: ExchangeRates; /** Tells where the settings of Claude Code and Codex are. Without it they are not shown. */ env?: NodeJS.ProcessEnv }

const MAX_BODY = 64 * 1024;
/** Log text reaches the page, so nothing but our own files may run or load there. */
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function sendResult(res: ServerResponse, r: RouteResult): void {
  if ('file' in r) {
    res.writeHead(r.status, {
      'content-type': r.type, 'cache-control': 'no-store', 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      ...(r.saveAs ? { 'content-disposition': `attachment; filename="${r.saveAs}"` } : {}),
    });
    res.end(r.file);
  } else if (r.status === 204) res.writeHead(204, { 'cache-control': 'no-store' }).end();
  else send(res, r.status, r.body);
}

/** The request body, or null when it is over the limit. */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
      else resolve(null);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** The token-protected JSON API, on 127.0.0.1 only. */
export function startServer(o: ServerOptions): Promise<{ url: string; port: number; close(): Promise<void>; notify(sessionIds: string[]): void; notifyQuota(): void }> {
  const now = o.now ?? Date.now;
  const token = o.config.token;
  let port = 0;
  const hub = new EventHub();
  const server = http.createServer((req, res) => {
    try {
      if (!hostAllowed(req, port)) return send(res, 403, { error: 'Forbidden host.' });
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      if (req.method === 'GET' && url.pathname === '/' && url.searchParams.has('token') && sameToken(url.searchParams.get('token')!, token)) {
        res.writeHead(302, { location: '/', 'set-cookie': tokenCookie(token), 'cache-control': 'no-store' });
        return res.end();
      }
      if (!authorized(req, token)) return send(res, 401, { error: 'Open the link agentdash printed when it started.' });
      const ctx = { db: o.db, engine: o.engine, tables: o.tables, now, dataDir: o.dataDir ?? '', onSignal: o.onSignal ?? (() => {}),
        onQuota: () => hub.quotaChanged(), statusOf: o.statusOf ?? (() => null), liveQuota: o.liveQuota ?? null, notifier: o.notifier ?? null, archive: o.archive ?? null, currency: o.currency ?? null, env: o.env ?? null };
      if (req.method === 'GET' && url.pathname === '/api/events') {
        if (!hub.add(res)) send(res, 503, { error: 'Too many open dashboards.' });
        return;
      }
      if (req.method === 'GET') {
        const r = route(ctx, url);
        if (!(r instanceof Promise)) return sendResult(res, r);
        r.then((x) => sendResult(res, x)).catch(() => { if (!res.headersSent) send(res, 500, { error: 'Internal error.' }); });
        return;
      }
      const handler = req.method === 'POST' ? postRoute(url.pathname) : null;
      if (!handler) return send(res, 405, { error: 'Only GET is allowed here.' }, { allow: 'GET' });
      // A page on another local port could send a form with our cookie, but not JSON without a CORS preflight.
      if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return send(res, 415, { error: 'Send application/json.' });
      readBody(req).then(async (text) => {
        if (text === null) return send(res, 413, { error: 'Too large.' }, { connection: 'close' });
        let body: unknown;
        try { body = JSON.parse(text); } catch { return send(res, 400, { error: 'Not valid JSON.' }); }
        sendResult(res, await handler(ctx, body));
      }).catch(() => { if (!res.headersSent) send(res, 500, { error: 'Internal error.' }); });
    } catch {
      send(res, 500, { error: 'Internal error.' });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port ?? o.config.port, '127.0.0.1', () => {
      port = (server.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}/?token=${token}`,
        port,
        notify: (ids) => hub.sessions(ids),
        notifyQuota: () => hub.quotaChanged(),
        close: () => new Promise<void>((ok) => { hub.close(); server.closeAllConnections(); server.close(() => ok()); }),
      });
    });
  });
}
