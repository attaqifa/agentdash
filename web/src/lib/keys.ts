/** True when a single-letter shortcut must stay out of the way: someone is typing, or a dialog is open. */
export function busyKeys(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return true;
  const t = e.target as HTMLElement | null;
  if (t && (t.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && (t as HTMLInputElement).type !== 'range') return true;
  return document.querySelector('dialog[open]') !== null;
}
