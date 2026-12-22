export type LiveEvent = { kind: 'sessions'; ids: string[] } | { kind: 'quota' } | { kind: 'reconnected' };

const listeners = new Set<(e: LiveEvent) => void>();
let source: EventSource | null = null;
let opened = false;
let version: string | null = null;

/** Whether changes still arrive. Starts true, so a page that is loading does not claim to be offline. */
export const live = $state({ connected: true });

/** The time, once a second. Reading `clock.now` keeps a duration ticking. */
export const clock = $state({ now: Date.now() });

function send(e: LiveEvent): void {
  for (const f of listeners) f(e);
}

export function startLive(): () => void {
  const timer = setInterval(() => { clock.now = Date.now(); }, 1000);
  source = new EventSource('/api/events');
  source.addEventListener('hello', (e) => {
    const next = (JSON.parse(e.data as string) as { version: string }).version;
    if (version !== null && version !== next) location.reload(); // agentdash was updated under this page
    version = next;
    live.connected = true;
    if (opened) send({ kind: 'reconnected' });
    opened = true;
  });
  source.addEventListener('sessions', (e) => send({ kind: 'sessions', ids: (JSON.parse(e.data as string) as { ids: string[] }).ids }));
  source.addEventListener('quota', () => send({ kind: 'quota' }));
  source.addEventListener('error', () => {
    live.connected = false;
    // The browser retries by itself, except after an answer that was not a stream.
    if (source?.readyState === EventSource.CLOSED) setTimeout(() => { source?.close(); clearInterval(timer); startLive(); }, 5000);
  });
  return () => { clearInterval(timer); source?.close(); };
}

export function onLive(f: (e: LiveEvent) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}
