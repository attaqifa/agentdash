import { ApiError, getText } from './api.js';
import { onLive, type LiveEvent } from './live.svelte.js';

const EVERY_MS = 1000;

export interface Resource<T> {
  readonly data: T | null;
  readonly error: ApiError | null;
  readonly loading: boolean;
  reload(): void;
}

/**
 * Keeps an API answer up to date: it loads again when the address changes and when `refresh` says an event matters,
 * at most once a second. The old answer stays on screen while a new one loads, unless it was about something else.
 */
export function resource<T>(url: () => string | null, refresh: (e: LiveEvent) => boolean = () => false): Resource<T> {
  let data = $state.raw<T | null>(null);
  let error = $state.raw<ApiError | null>(null);
  let loading = $state(true);
  let text: string | null = null;
  let current: string | null = null;
  let running: AbortController | null = null;
  let again = false;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function load(): Promise<void> {
    if (current === null) return;
    if (running) { again = true; return; }
    const mine = running = new AbortController();
    last = Date.now();
    loading = true;
    try {
      const got = await getText(current, mine.signal);
      if (running !== mine) return;
      if (got !== text) { text = got; data = JSON.parse(got) as T; }
      error = null;
    } catch (e) {
      if (running !== mine) return;
      error = e instanceof ApiError ? e : new ApiError(0, 'Could not read the answer.');
    }
    running = null;
    loading = false;
    if (again) { again = false; soon(); }
  }

  function soon(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void load(), Math.max(0, last + EVERY_MS - Date.now()));
  }

  // Derived first: an address built from the clock only counts when its text changes.
  const address = $derived(url());
  $effect(() => {
    const next = address;
    if (next?.split('?')[0] !== current?.split('?')[0]) { data = null; text = null; }
    current = next;
    error = null;
    running?.abort();
    running = null;
    again = false;
    if (next === null) loading = false;
    else void load();
    return () => { running?.abort(); running = null; clearTimeout(timer); };
  });
  $effect(() => onLive((e) => { if (e.kind === 'reconnected' || refresh(e)) soon(); }));

  return {
    get data() { return data; },
    get error() { return error; },
    get loading() { return loading; },
    reload: () => void load(),
  };
}

export const aboutSession = (id: () => string | null) => (e: LiveEvent) => e.kind === 'sessions' && e.ids.includes(id() ?? '');
export const anySession = (e: LiveEvent) => e.kind === 'sessions';
