/** Routes, live updates and everything the screens share. */
import { $, $$, api, clamp, dur, esc, fail, isResting, isSeen, loadMoney, NAME, plural, put, saved, titleOf, undo, well } from './lib.js';
import { find, now, reading, setView } from './live.js';
import { drawRail } from './rail.js';
import { openPalette } from './palette.js';
import { quotaHtml } from './quota.js';
import { overviewScreen } from './overview.js';
import { sessionsScreen } from './sessions.js';
import { sessionScreen } from './session.js';
import { recapScreen } from './recap.js';
import { usageScreen } from './usage.js';
import { configScreen } from './config.js';
import { settingsScreen } from './settings.js';

const SCREENS = { overview: overviewScreen, sessions: sessionsScreen, s: sessionScreen, recap: recapScreen, usage: usageScreen, config: configScreen, settings: settingsScreen };
const main = $('#main');
const PAGES = { overview: 'Overview', sessions: 'Sessions', s: 'Session', recap: 'Recap', usage: 'Usage', config: 'Config', settings: 'Settings' };
let screen = null;
/** Above every screen: the page could not be brought up to date. */
const trouble = document.createElement('p');
trouble.className = 'trouble';
trouble.id = 'trouble';
trouble.hidden = true;

/* ---------- theme ---------- */
const dark = matchMedia('(prefers-color-scheme:dark)');
export function applyTheme(t = saved.get('theme', 'auto')) {
  document.documentElement.dataset.theme = t === 'auto' ? (dark.matches ? 'dark' : 'light') : t;
}
dark.addEventListener('change', () => applyTheme());
applyTheme();

/* ---------- what the tab and a screen reader call the page ---------- */
let page = '';
let waiting = ''; // who waits for you, before the name of the page
const drawTitle = () => { document.title = `${waiting}${page}, agentdash`; };
export function namePage(name) { page = name; main.setAttribute('aria-label', name); drawTitle(); }

/* ---------- routes: #/overview, #/sessions?q=…, #/s/<session id> ---------- */
function parseHash() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, ...rest] = path.split('/');
  return { name: SCREENS[name] ? name : 'overview', arg: decodeURIComponent(rest.join('/')), query: new URLSearchParams(query) };
}
let first = true;
function go() {
  const r = parseHash();
  if (screen?.name === r.name && screen.arg === r.arg) { screen.query?.(r.query); return; }
  screen?.stop?.();
  untip();
  main.replaceChildren();
  const el = document.createElement('div');
  main.append(trouble, el);
  for (const a of $$('nav a')) {
    if (a.dataset.v === r.name || (r.name === 's' && a.dataset.v === 'sessions')) {
      a.setAttribute('aria-current', 'page');
      // On a narrow screen the names are one line that scrolls.
      const nav = a.parentElement;
      const [n, b] = [nav.getBoundingClientRect(), a.getBoundingClientRect()];
      nav.scrollLeft += b.left + b.width / 2 - n.left - n.width / 2;
    } else a.removeAttribute('aria-current');
  }
  scrollTo(0, 0);
  namePage(PAGES[r.name]);
  screen = { name: r.name, arg: r.arg, ...SCREENS[r.name](el, r) };
  drawRail(r.name === 's' ? r.arg : '');
  watchNeeds();
  // Without this the focus stays on the link in the sidebar, and a screen reader says nothing about the new page.
  if (!first && !el.contains(document.activeElement)) main.focus({ preventScroll: true });
  first = false;
}
// The address holds the screen, so the link must not change it.
$('.skip').onclick = (e) => { e.preventDefault(); main.focus(); };
addEventListener('hashchange', go);
history.scrollRestoration = 'manual';

/* ---------- live updates ---------- */
let pending = new Set();
let timer = null;
let wait = 0;
let linked = null; // the connection to the server, once it is known
/** Reads the open sessions again, then tells the screen which ones changed. */
async function refresh(ids) {
  try { setView(await api('/api/live')); } catch (e) {
    fail(trouble, 'Not up to date.', e, () => refresh(['*']));
    screen?.trouble?.();
    return;
  }
  if (!trouble.hidden) {
    well(trouble);
    // What the screen itself could not load is worth another try now too.
    $('#fail [data-retry]', main)?.click();
  }
  link();
  // The end of the first walk over the logs changes no session, so nothing else would tell.
  if (reading()) setTimeout(() => schedule([]), 3000);
  drawRail();
  watchNeeds();
  await screen?.changed?.(ids);
}
/** At most one refresh every 1.2 seconds, however fast the logs grow. */
function schedule(ids) {
  for (const id of ids) pending.add(id);
  if (timer) return;
  timer = setTimeout(async () => {
    const batch = pending;
    pending = new Set();
    const t = performance.now();
    await refresh(batch).catch(() => {});
    wait = clamp(1200 - (performance.now() - t), 200, 1200);
    timer = null;
    if (pending.size) schedule([]);
  }, wait);
}
function connect() {
  const es = new EventSource('/api/events');
  let was = false;
  es.addEventListener('hello', () => {
    linked = true;
    link();
    if (was) { schedule(['*']); void quota(); }
    was = true;
  });
  es.addEventListener('sessions', (e) => schedule(JSON.parse(e.data).ids));
  es.addEventListener('quota', quota);
  es.onerror = () => {
    linked = false;
    link();
    if (es.readyState === EventSource.CLOSED) setTimeout(connect, 5000);
  };
}
function link() {
  if (linked === null) return;
  const r = reading();
  $('#link').classList.toggle('on', linked);
  $('#link').classList.toggle('wait', linked && !!r);
  put($('#link'), !linked ? 'Not connected. Is agentdash still running?' : r ? `<span>Reading your logs<span aria-hidden="true">, ${r.done.toLocaleString('en-US')} of ${r.total.toLocaleString('en-US')} files</span></span>` : 'Live');
}
async function quota() { const q = await api('/api/quota').catch(() => null); if (q) put($('#quota'), quotaHtml(q)); }

/* ---------- who waits for you: tab title and notifications, on every screen ---------- */
const BLOCKS = { permission: 'needs your OK', input: 'asks you something', your_turn: 'is done and waits for you' };
let known = null;
let serverNotifies = false;
/** Says whether this page is being looked at, and learns who sends notifications. */
export async function reportFocus() {
  const focused = document.visibilityState === 'visible' && document.hasFocus();
  const r = await api('/api/focus', { focused }).catch(() => null);
  if (r) serverNotifies = r.notifications;
}
setInterval(reportFocus, 10_000);
addEventListener('focus', reportFocus);
void reportFocus();
/** On a narrow screen the open sessions are far below, so who waits for you is said right under the header. Overview says it itself. */
function needBar(needs) {
  const other = needs.filter((n) => !(screen?.name === 's' && screen.arg === n.sessionId));
  const blocked = other.filter((n) => n.kind !== 'your_turn');
  const list = blocked.length ? blocked : other;
  const [n] = list;
  const el = $('#need');
  el.hidden = !n || screen?.name === 'overview';
  if (!n) return;
  const s = find(n.sessionId);
  el.href = list.length === 1 ? `#/s/${encodeURIComponent(n.sessionId)}` : '#/overview';
  el.classList.toggle('blocked', blocked.length > 0);
  put(el, list.length > 1 ? `<b>${blocked.length ? `${list.length} agents need you` : `${plural(list.length, 'answer')} ready`}</b><span>See them on Overview</span>` : `<b>${blocked.length ? `${NAME[n.harness]} ${BLOCKS[n.kind]}` : 'Answer ready'}</b><span>${s ? esc(titleOf(s)) : ''}</span>`);
}
export function watchNeeds() {
  const v = now();
  if (!v) return;
  const needs = v.needsYou.filter((n) => BLOCKS[n.kind] && !isResting(n.sessionId, n.kind, n.sinceMs) && !(find(n.sessionId) && isSeen(find(n.sessionId))));
  const blocked = needs.filter((n) => n.kind !== 'your_turn').length;
  waiting = blocked ? `(${blocked}) needs you, ` : needs.length ? `(${needs.length}) ` : '';
  drawTitle();
  needBar(needs);
  const keys = new Map(needs.map((n) => [`${n.sessionId}|${n.kind}|${n.sinceMs}`, n]));
  // agentdash itself notifies when its setting is on; two notifications for one thing help nobody.
  if (known && !serverNotifies && saved.get('notify', '') === 'on' && 'Notification' in window && Notification.permission === 'granted') {
    for (const [k, n] of keys) {
      const s = find(n.sessionId);
      if (known.has(k) || !s || (document.visibilityState === 'visible' && document.hasFocus())) continue;
      const note = new Notification(`${NAME[n.harness]} ${BLOCKS[n.kind]}`, { body: [titleOf(s), n.detail].filter(Boolean).join('\n'), tag: n.sessionId });
      note.onclick = () => { window.focus(); location.hash = `#/s/${encodeURIComponent(n.sessionId)}`; note.close(); };
    }
  }
  known = new Set(keys.keys());
}

/* ---------- clocks and tooltips ---------- */
setInterval(() => {
  const now = Date.now();
  for (const t of $$('[data-since]')) {
    const text = dur(now - Number(t.dataset.since));
    if (t.textContent !== text) t.textContent = text;
  }
}, 1000);
const tip = $('#tip');
export function untip() { tip.style.opacity = 0; tip.style.left = '0'; }
function showTip(text, x, y) {
  tip.textContent = text.length > 700 ? `${text.slice(0, 700)}…` : text;
  tip.style.opacity = 1;
  tip.style.left = `${clamp(x + 14, 4, innerWidth - tip.offsetWidth - 4)}px`;
  tip.style.top = `${y + 18 + tip.offsetHeight > innerHeight ? Math.max(4, y - tip.offsetHeight - 10) : y + 18}px`;
}
document.addEventListener('pointermove', (e) => {
  const t = e.pointerType === 'mouse' && e.target.closest?.('[data-tip]');
  if (t && t.dataset.tip) showTip(t.dataset.tip, e.clientX, e.clientY);
  else if (tip.style.opacity !== '0') untip();
});
document.addEventListener('focusin', (e) => {
  const t = e.target.matches?.(':focus-visible') && e.target.closest('[data-tip]');
  if (!t) return;
  const r = t.getBoundingClientRect();
  showTip(t.dataset.tip, r.left, r.bottom - 10);
});
document.addEventListener('focusout', untip);

/* ---------- keys ---------- */
/** What the palette can do: first what belongs to the screen, then what works everywhere. */
const actions = () => {
  const theme = saved.get('theme', 'auto');
  const to = (t) => () => { saved.set('theme', t); applyTheme(); screen?.resize?.(); };
  return [...(screen?.actions?.() ?? []), ...[['light', 'Use the light theme'], ['dark', 'Use the dark theme'], ['auto', 'Use the theme of the system']].filter(([t]) => t !== theme).map(([t, label]) => ({ label, run: to(t) }))];
};
$('#find').onclick = () => openPalette(actions);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(actions); return; }
  if (e.target.closest?.('dialog')) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,select,textarea')) return;
  const to = { 1: 'overview', 2: 'sessions', 3: 'recap', 4: 'usage', 5: 'config', 6: 'settings' }[e.key];
  if (to) { location.hash = `#/${to}`; return; }
  if (e.key === 'z') { undo(); return; }
  if (e.key === '?') { if (location.hash === '#/settings?keys') go(); else location.hash = '#/settings?keys'; return; }
  if (e.key === '/' && screen?.name !== 'sessions') { e.preventDefault(); openPalette(actions); return; }
  screen?.key?.(e);
});
let rz;
addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => screen?.resize?.(), 120); });

// First, so that no value shows in one currency and then in another.
await loadMoney();
go();
connect();
schedule(['*']);
void quota();
// Clocks, resets and quiet sessions move on without a change in a log.
setInterval(async () => { void quota(); await loadMoney(); schedule(['*']); }, 60_000);
