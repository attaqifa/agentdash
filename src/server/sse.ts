import type { ServerResponse } from 'node:http';
import { packageVersion } from '../config.js';

const MERGE_MS = 250;
const PING_MS = 25_000;
const MAX_CLIENTS = 20;
/** A client that stopped reading is dropped once this much waits for it. */
const MAX_WAITING = 1024 * 1024;

/** Sends changes to every open dashboard, merged so a burst becomes one event. */
export class EventHub {
  private readonly clients = new Set<ServerResponse>();
  private ids = new Set<string>();
  private quota = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly ping: NodeJS.Timeout;

  constructor() {
    this.ping = setInterval(() => this.write(': ping\n\n'), PING_MS);
    this.ping.unref();
  }

  /** Opens a stream on res. False when there are too many already; res is then untouched. */
  add(res: ServerResponse): boolean {
    if (this.clients.size >= MAX_CLIENTS) return false;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    res.on('close', () => this.clients.delete(res));
    res.on('error', () => this.clients.delete(res));
    this.clients.add(res);
    res.write(frame('hello', { version: packageVersion() }));
    return true;
  }

  sessions(ids: string[]): void {
    for (const id of ids) this.ids.add(id);
    if (ids.length > 0) this.schedule();
  }

  quotaChanged(): void {
    this.quota = true;
    this.schedule();
  }

  close(): void {
    clearInterval(this.ping);
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const c of this.clients) c.end();
    this.clients.clear();
  }

  private schedule(): void {
    this.timer ??= setTimeout(() => {
      this.timer = null;
      const ids = [...this.ids].sort();
      const quota = this.quota;
      this.ids = new Set();
      this.quota = false;
      if (ids.length > 0) this.write(frame('sessions', { ids }));
      if (quota) this.write(frame('quota', {}));
    }, MERGE_MS);
    this.timer.unref();
  }

  private write(text: string): void {
    for (const c of this.clients) {
      if (c.writableLength > MAX_WAITING) c.destroy();
      else c.write(text);
    }
  }
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
