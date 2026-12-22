/** The address bar as state. */
export const router = $state({ path: location.pathname, query: location.search });

function read(): void {
  router.path = location.pathname;
  router.query = location.search;
}

export function go(href: string, how: { replace?: boolean } = {}): void {
  const samePage = new URL(href, location.href).pathname === location.pathname;
  history[how.replace ? 'replaceState' : 'pushState'](null, '', href);
  read();
  if (!samePage) scrollTo(0, 0);
}

/** Changes some query values and keeps the rest. An empty value removes the key. */
export function setQuery(change: Record<string, string | null>): void {
  const q = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(change)) if (v) q.set(k, v); else q.delete(k);
  const text = q.toString();
  go(location.pathname + (text ? `?${text}` : ''), { replace: true });
}

export function startRouter(): () => void {
  const click = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element).closest('a');
    if (!a || a.target || a.origin !== location.origin || a.hasAttribute('download')) return;
    e.preventDefault();
    if (a.href !== location.href) go(a.pathname + a.search);
  };
  addEventListener('popstate', read);
  document.addEventListener('click', click);
  return () => { removeEventListener('popstate', read); document.removeEventListener('click', click); };
}
