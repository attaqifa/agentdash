/**
 * Motion that says something: a value goes from what it was to what it is, a row from its old place to its new one.
 * What the reader has turned off in the system stays off here.
 */
import { clamp, FMT } from './lib.js';

export const still = matchMedia('(prefers-reduced-motion:reduce)');
export const EASE = 'cubic-bezier(.2,.8,.2,1)';
/** Nobody sees it, or nobody wants it. */
export const calm = () => still.matches || document.hidden;

/** Counts from the value on screen to the new one. The element carries it as data-n and says how to write it in data-f. */
function count(el, from, to) {
  const write = FMT[el.dataset.f];
  const mine = (el._count = {});
  if (calm()) { el._at = null; el.textContent = write(to); return; }
  const start = performance.now();
  const step = (t) => {
    if (el._count !== mine) return;
    const k = clamp((t - start) / 500, 0, 1);
    el._at = k < 1 ? from + (to - from) * (1 - (1 - k) ** 3) : null;
    el.textContent = write(el._at ?? to);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function match(a, b) {
  const was = a.dataset?.n;
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && !(name === 'open' && a.localName === 'details')) a.removeAttribute(name);
  for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  if (was === undefined || b.dataset.n === undefined) { a._count = null; children(a, b); }
  else if (was !== b.dataset.n) count(a, a._at ?? Number(was), Number(b.dataset.n));
}
function children(a, b) {
  const keyed = new Map();
  const next = [...b.childNodes];
  const wanted = new Set(next.map((n) => n.dataset?.key).filter(Boolean));
  for (const c of [...a.children]) if (c.dataset.key) { if (wanted.has(c.dataset.key)) keyed.set(c.dataset.key, c); else c.remove(); }
  let at = a.firstChild;
  for (const n of next) {
    const key = n.dataset?.key;
    const old = key ? keyed.get(key) : at && !at.dataset?.key ? at : null;
    if (!old || old.nodeName !== n.nodeName) { a.insertBefore(n, at); continue; }
    if (key) keyed.delete(key);
    if (old === at) at = at.nextSibling; else a.insertBefore(old, at);
    if (n.nodeType === 1) match(old, n); else if (old.data !== n.data) old.data = n.data;
  }
  while (at) { const gone = at; at = at.nextSibling; gone.remove(); }
}

/** Like `put`, but keeps every element that is still there, so its size and colour move to the new value. Things that can change place have a data-key. */
export function morph(el, html) {
  if (el._html === html) return false;
  const t = document.createElement('template');
  t.innerHTML = html;
  el._html = html;
  children(el, t.content);
  return true;
}

/** How a mark with a data-in comes in the first time: a bar rises from its floor, a line of work is told from left to right. */
const IN = {
  up: [{ transform: 'scaleY(0)' }, { transform: 'none' }],
  right: [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }],
  fade: [{ opacity: 0 }, { opacity: 1 }],
};
function enter(el) {
  const groups = new Map();
  for (const m of el.querySelectorAll('[data-in]')) {
    if (m._in) continue;
    m._in = true;
    const g = m.closest('svg,tbody');
    groups.set(g, [...(groups.get(g) ?? []), m]);
  }
  if (calm()) return;
  for (const list of groups.values()) list.forEach((m, i) => m.animate(IN[m.dataset.in], { duration: 420, delay: (i / list.length) * 260, easing: EASE, fill: 'backwards' }));
}

/** `morph` for a page with tables and charts: rows with a data-key slide to their new place, and what is new comes in one after the other. */
export function redraw(el, html) {
  if (el._html === html) return false;
  const rows = () => [...el.querySelectorAll('tr[data-key]')];
  const top = (r) => r.getBoundingClientRect().top;
  const was = new Map(rows().map((r) => [r.dataset.key, top(r)]));
  morph(el, html);
  enter(el);
  if (calm()) return true;
  const list = rows();
  for (const r of list) r._move?.cancel();
  let i = 0;
  for (const [r, to] of list.map((x) => [x, top(x)])) {
    if (to > innerHeight || to < -80) continue;
    const from = was.get(r.dataset.key);
    if (from === undefined) r._move = r.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: Math.min(i++, 16) * 16, easing: EASE, fill: 'backwards' });
    else if (Math.abs(from - to) > 1) r._move = r.animate([{ transform: `translateY(${clamp(from - to, -260, 260)}px)` }, { transform: 'none' }], { duration: 340, easing: EASE });
  }
  return true;
}
