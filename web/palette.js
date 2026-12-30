/** Ctrl+K: jump to a session or screen, or do something with the one on screen, without the mouse. */
import { $, api, day, esc, hhmm, mark, projectName, put, stateWord, titleOf } from './lib.js';
import { awake, quiet, words } from './live.js';

const box = $('#palette');
const PAGES = [['Overview', 'overview'], ['Sessions', 'sessions'], ['Recap', 'recap'], ['Usage', 'usage'], ['Config', 'config'], ['Settings', 'settings']];
let actions = () => [];
let items = [];
let at = 0;
let found = [];
let lost = null; // why the sessions could not be searched
let asked = 0;
let typing = 0;

box.innerHTML = '<input type="search" id="pq" placeholder="Session, prompt, file, command or action" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="pl" aria-label="Search sessions and actions"><div id="pl" role="listbox"></div><p class="keys1"><kbd>Up</kbd><kbd>Down</kbd> choose <kbd>Enter</kbd> open <kbd>Esc</kbd> close <a href="#/settings?keys">All keys</a></p>';
const input = $('#pq', box);
const list = $('#pl', box);

const go = (hash) => () => { location.hash = hash; };
const session = (s, hint) => ({ html: `${mark(s.harness)}<span>${esc(titleOf(s))}</span><small>${hint}</small>`, run: go(`#/s/${encodeURIComponent(s.id)}`) });

function draw() {
  const q = input.value.trim().toLowerCase();
  const has = (text) => q.split(/\s+/).every((w) => text.toLowerCase().includes(w));
  const open = [...awake(), ...quiet()].filter((s) => has(`${titleOf(s)} ${projectName(s.project)}`));
  const shown = new Set(open.map((s) => s.id));
  const groups = [
    ['Open now', open.slice(0, 6).map((s) => session(s, awake().includes(s) ? words(s) : stateWord(s)))],
    ['Do', actions().filter((a) => has(a.label)).map((a) => ({ html: `<span>${esc(a.label)}</span>${a.key ? `<kbd>${a.key}</kbd>` : ''}`, run: a.run }))],
    ['Go to', PAGES.filter((p) => has(p[0])).map((p, i) => ({ html: `<span>${p[0]}</span>`, run: go(`#/${p[1]}`) }))],
    [q ? 'Sessions with these words' : 'Latest sessions', found.filter((s) => !shown.has(s.id)).slice(0, 8).map((s) => session(s, `${esc(projectName(s.project))}, ${s.startMs ? `${day(s.startMs)} ${hhmm(s.startMs)}` : ''}`))],
    ['Sessions could not be searched', lost ? [{ html: `<span>Try again</span><small>${esc(lost.message)}</small>`, run: look, stay: true }] : []],
  ].filter((g) => g[1].length);
  items = groups.flatMap((g) => g[1]);
  at = Math.max(0, Math.min(at, items.length - 1));
  let n = 0;
  put(list, groups.map(([name, l]) => `<h3>${name}</h3>${l.map((it) => `<div role="option" id="po${n}" data-n="${n}" aria-selected="${n++ === at}">${it.html}</div>`).join('')}`).join('') || '<p class="empty">Nothing found.</p>');
  input.setAttribute('aria-activedescendant', items.length ? `po${at}` : '');
  $('[aria-selected=true]', list)?.scrollIntoView({ block: 'nearest' });
}
async function look() {
  const mine = ++asked;
  const q = input.value.trim();
  const r = await api(`/api/sessions?hideEmpty=1&limit=14${q ? `&q=${encodeURIComponent(q)}` : ''}`).catch((e) => { if (mine === asked) lost = e; return null; });
  if (mine !== asked || !box.open) return;
  if (r) { found = r.sessions; lost = null; }
  draw();
}
function pick(n) {
  const it = items[n];
  if (!it) return;
  if (!it.stay) box.close();
  void it.run();
}
export function openPalette(what) {
  if (box.open) { box.close(); return; }
  actions = what;
  input.value = '';
  found = [];
  lost = null;
  at = 0;
  box.showModal();
  draw();
  void look();
}
input.oninput = () => { at = 0; draw(); clearTimeout(typing); typing = setTimeout(look, 140); };
box.addEventListener('keydown', (e) => {
  // The browser would only empty the search field.
  if (e.key === 'Escape') { e.preventDefault(); box.close(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % (items.length || 1); draw(); } else if (e.key === 'Enter') { e.preventDefault(); pick(at); }
});
list.addEventListener('click', (e) => { const o = e.target.closest('[data-n]'); if (o) pick(Number(o.dataset.n)); });
list.addEventListener('pointermove', (e) => { const o = e.target.closest('[data-n]'); if (o && Number(o.dataset.n) !== at) { at = Number(o.dataset.n); draw(); } });
// Another screen, for example with the Back button, leaves it behind.
addEventListener('hashchange', () => box.close());
// A click beside the box closes it.
box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('.keys1 a')) box.close(); });
