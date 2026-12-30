/** Every session there is a log of, with search, order and filters kept in the address. */
import { $, $$, api, day, esc, fail, hhmm, mark, num, plural, projectName, put, rateNote, shapeBar, stateWord, tests, titleOf, well, whereOf } from './lib.js';
import { icon, legend } from './chapters.js';
import { reading } from './live.js';
import { redraw } from './motion.js';

const PAGE = 50;
/** Column, the order it sorts by, whether it holds numbers, and what it means. */
const COLS = [['Session', null], ['How it went', null], ['Started', ''], ['Work', 'work', 1, 'How long the agent was at work, without the time it waited for you'], ['Lines', 'lines', 1, 'Lines added and removed'], ['Tokens', 'tokens', 1, 'Everything the model read and wrote'], ['API value', 'value', 1, 'What these tokens cost at list price. A subscription does not charge this.']];
/** Only what asks for a look is said in the list; an open terminal that rests is not news. */
const NEWS = ['Working', 'Needs your OK', 'Asks you something', 'Answer ready'];

export function sessionsScreen(el, { query }) {
  let list = [];
  let total = 0;
  let want = PAGE; // rows on screen; a live refresh asks for as many
  let alive = true;
  let run = 0;
  let q = query;
  const opened = new Set(); // groups of the same work that are open
  el.innerHTML = `<div class="pagehead"><h1>Sessions</h1><p class="meta" id="count" role="status"></p><a class="btn" id="csv" download data-tip="Every session that matches, also the ones not shown yet">Export as CSV</a></div>
    <p class="trouble" id="fail" hidden></p>
    <div class="filters"><input type="search" id="q" placeholder="Title, prompt, file or command" aria-label="Search sessions">
    <div class="seg" id="hf" role="group" aria-label="Harness"><button data-h="">All</button><button data-h="claude">Claude</button><button data-h="codex">Codex</button><button data-h="opencode">OpenCode</button></div>
    <select id="pf" aria-label="Project"><option value="">All projects</option></select>
    <label class="chk"><input type="checkbox" id="ff">Had failures</label><button class="btn" id="clear" hidden>Clear</button></div>
    <div class="wkey claude"><b>How it went, from start to end:</b>${legend()}</div>
    <div class="scroll"><table class="rows list1"><thead><tr>${COLS.map(([name, sort, num, tip]) => `<th class="${num ? 'num' : ''}" ${tip ? `data-tip="${tip}${sort === 'value' ? rateNote() : ''}"` : ''}>${sort === null ? name : `<button data-sort="${sort}">${name}</button>`}</th>`).join('')}</tr></thead><tbody id="tb"></tbody></table></div>
    <div class="more"></div>`;
  const input = $('#q', el);

  const same = (s) => `${s.harness}|${s.project}|${titleOf(s)}`;
  const row = (s, extra = '', cls = '') => `<tr class="${cls} ${s.harness} ${s.status?.kind === 'running' ? 'busy' : ''}" data-key="${esc(s.id)}"><td class="w"><a class="linkb" href="#/s/${encodeURIComponent(s.id)}">${mark(s.harness)}${esc(titleOf(s))}</a><small>${NEWS.includes(stateWord(s)) ? `<b class="now1">${stateWord(s)}</b>, ` : ''}${esc(projectName(s.project))}${s.branch && s.branch !== 'HEAD' ? ` on ${esc(s.branch)}` : ''}, ${esc(whereOf(s))}, ${plural(s.prompts, 'prompt')}${s.forkedFrom ? ', forked' : ''}</small>${extra}</td><td>${shapeBar(s.shape, s.harness)}<small>${tests(s)}</small></td><td>${s.startMs ? `${q.get('sort') ? `${day(s.startMs)}<small>${hhmm(s.startMs)}</small>` : hhmm(s.startMs)}` : ''}</td><td class="num">${num(s.activeMs, 'dur')}</td><td class="num">${s.linesAdded || s.linesRemoved ? `${num(s.linesAdded, 'add')}${s.linesRemoved ? num(s.linesRemoved, 'less', 'small') : ''}` : '<span class="muted">None</span>'}</td><td class="num">${num(s.tokens, 'big')}</td><td class="num">${s.apiValueUsd.value === null ? '<span class="muted">No price</span>' : num(s.apiValueUsd.value, 'usd')}</td></tr>`;

  /** Newest first, the list has a heading for every day, and versions of the same work stand as one row. */
  function rows() {
    if (q.get('sort')) return list.map((s) => row(s)).join('');
    const out = [];
    const groups = new Map();
    let was = '';
    for (const s of list) {
      const d = s.startMs ? day(s.startMs) : 'No date';
      const k = `${d}|${same(s)}`;
      const g = groups.get(k);
      if (g) { g.push(s); continue; }
      groups.set(k, [s]);
      if (d !== was) { was = d; out.push({ head: d }); }
      out.push({ k });
    }
    return out.map(({ head, k }) => {
      if (head) return `<tr class="dayrow" data-key="day ${head}"><th colspan="${COLS.length}">${head}</th></tr>`;
      const [first, ...rest] = groups.get(k);
      if (!rest.length) return row(first);
      const open = opened.has(k);
      return row(first, `<button class="lnk" data-group="${esc(k)}" data-k="g${esc(k)}" aria-expanded="${open}">${open ? 'Hide' : 'Show'} ${plural(rest.length, 'other version')}</button>`) + (open ? rest.map((s) => row(s, '', 'child')).join('') : '');
    }).join('');
  }
  function draw() {
    redraw($('#tb', el), rows() || `<tr><td colspan="${COLS.length}" class="empty">${$('#clear', el).hidden ? 'No sessions yet. Start Claude Code, Codex or OpenCode anywhere on this computer and they show up here.' : 'No session matches. Clear the search or the filters.'}</td></tr>`);
    put($('#count', el), `${plural(total, 'session')}${list.length < total ? `, ${list.length} shown` : ''}${reading() ? '. Still reading your logs, so more will come.' : ''}`);
    put($('.more', el), list.length < total ? `<button class="btn" id="more">Show ${Math.min(PAGE, total - list.length)} more</button>` : '');
  }
  const asked = (more) => {
    const p = new URLSearchParams(more);
    for (const k of ['q', 'harness', 'project', 'hadFailures', 'sort']) if (q.get(k)) p.set(k, q.get(k));
    return p;
  };
  let named = false; // the filter knows the projects
  /** Without the projects only that filter is short, so the next load tries again and nothing is said. */
  async function names() {
    named = true;
    const u = await api('/api/usage?days=90').catch(() => null);
    if (!u) { named = false; return; }
    if (!alive) return;
    const all = u.projects.map((p) => p.project).filter(Boolean).sort((a, b) => projectName(a).localeCompare(projectName(b)));
    $('#pf', el).insertAdjacentHTML('beforeend', all.map((p) => `<option value="${esc(p)}">${esc(projectName(p))}</option>`).join(''));
    controls();
  }
  async function load() {
    const mine = ++run;
    const p = asked({ shape: '1', hideEmpty: '1', limit: String(want) });
    try {
      const r = await api(`/api/sessions?${p}`);
      if (!alive || mine !== run) return;
      total = r.total;
      list = r.sessions;
      draw();
      well($('#fail', el));
    } catch (e) { if (alive && mine === run) fail($('#fail', el), list.length ? 'This list is not up to date.' : 'The sessions could not be loaded.', e, load); }
    if (!named) void names();
  }
  /** The column the list is sorted by, and whether the least comes first. */
  const order = () => { const s = q.get('sort') ?? ''; const by = s.replace(/-asc$/, ''); return [by === 'start' ? '' : by, s.endsWith('-asc')]; };
  function controls() {
    $('#csv', el).href = `/api/export/sessions.csv?${asked({ hideEmpty: '1' })}`;
    if (document.activeElement !== input) input.value = q.get('q') ?? '';
    for (const b of $$('#hf button', el)) b.setAttribute('aria-pressed', b.dataset.h === (q.get('harness') ?? ''));
    for (const b of $$('[data-sort]', el)) {
      const [by, up] = order();
      const on = b.dataset.sort === by;
      b.closest('th').setAttribute('aria-sort', on ? (up ? 'ascending' : 'descending') : 'none');
      b.innerHTML = `${b.textContent}${on ? icon(up ? 'up' : 'down') : ''}`;
    }
    $('#ff', el).checked = q.get('hadFailures') === '1';
    $('#pf', el).value = q.get('project') ?? '';
    $('#clear', el).hidden = !['q', 'harness', 'project', 'hadFailures'].some((k) => q.get(k));
  }
  function apply(n) {
    history.replaceState(null, '', `#/sessions${n.size ? `?${n}` : ''}`);
    q = n;
    list = [];
    want = PAGE;
    controls();
    void load();
  }
  function set(k, v) {
    const n = new URLSearchParams(q);
    if (v) n.set(k, v); else n.delete(k);
    apply(n);
  }
  let typing;
  input.oninput = () => { clearTimeout(typing); typing = setTimeout(() => set('q', input.value.trim()), 180); };
  $('#ff', el).onchange = (e) => set('hadFailures', e.target.checked ? '1' : '');
  $('#pf', el).onchange = (e) => set('project', e.target.value);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.h !== undefined) set('harness', b.dataset.h);
    else if (b.dataset.sort !== undefined) {
      // A second press on the same column turns the order around.
      const [by, up] = order();
      set('sort', b.dataset.sort === by && !up ? `${by || 'start'}-asc` : b.dataset.sort);
    }
    else if (b.dataset.group) { if (!opened.delete(b.dataset.group)) opened.add(b.dataset.group); draw(); }
    else if (b.id === 'more') { want += PAGE; void load(); }
    else if (b.id === 'clear') { input.value = ''; apply(new URLSearchParams(q.get('sort') ? { sort: q.get('sort') } : {})); }
  });
  controls();
  void load();
  return { changed: () => load(), stop: () => { alive = false; }, query: (n) => { q = n; list = []; want = PAGE; controls(); void load(); }, key: (e) => { if (e.key === '/') { e.preventDefault(); input.focus(); } } };
}
