import http, { type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Db } from '../db/db.js';
import type { Engine } from '../engine.js';
import type { Config } from '../config.js';
import type { Tables } from '../metrics/tables.js';
import { authorized, hostAllowed, sameToken, tokenCookie } from './auth.js';
import { route, type RouteResult } from './routes.js';

export interface ServerOptions { db: Db; engine: Engine; config: Config; tables: Tables; port?: number; now?: () => number; dataDir?: string }

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function sendResult(res: ServerResponse, r: RouteResult): void {
  if ('html' in r) {
    res.writeHead(r.status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(r.html);
  } else send(res, r.status, r.body);
}

/** The token-protected JSON API, on 127.0.0.1 only. */
export function startServer(o: ServerOptions): Promise<{ url: string; port: number; close(): Promise<void> }> {
  const now = o.now ?? Date.now;
  const token = o.config.token;
  let port = 0;
  const server = http.createServer((req, res) => {
    try {
      if (!hostAllowed(req, port)) return send(res, 403, { error: 'Forbidden host.' });
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      if (req.method === 'GET' && url.pathname === '/' && url.searchParams.has('token') && sameToken(url.searchParams.get('token')!, token)) {
        res.writeHead(302, { location: '/', 'set-cookie': tokenCookie(token), 'cache-control': 'no-store' });
        return res.end();
      }
      if (!authorized(req, token)) return send(res, 401, { error: 'Open the link agentdash printed when it started.' });
      if (req.method !== 'GET') return send(res, 405, { error: 'Only GET is allowed.' }, { allow: 'GET' });
      sendResult(res, route({ db: o.db, engine: o.engine, tables: o.tables, now, dataDir: o.dataDir ?? '' }, url));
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
        close: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
      });
    });
  });
}
