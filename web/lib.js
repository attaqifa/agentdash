/** Shared helpers: requests, formatting, and the small bar that stands for a session. */

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Everything that comes from a log goes through this before it reaches innerHTML. */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const NAME = { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' };

export async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .catch(() => { throw new Error('agentdash does not answer. Is it still running?'); });
  if (r.status === 401) throw new Error('This page has lost its access. Open the address that agentdash printed in your terminal.');
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `The request failed (${r.status}).`);
  return r.json();
}
export const sessionPath = (id, rest = '') => `/api/sessions/${encodeURIComponent(id)}${rest}`;

/** A clock goes on by itself (app.js), so its time is no change; else a focused link is made anew, and read out again, at every refresh. */
const still = (html) => (typeof html !== 'string' ? html : html.replace(/(<time data-since="\d+">)[^<]*/g, '$1'));
/** Replaces the content only when it changed, so focus, hover and scroll survive a refresh. */
export function put(el, html) {
  if (!el || still(el._html) === still(html)) return false;
  const key = el.contains(document.activeElement) ? document.activeElement.dataset.k : undefined;
  el._html = html;
  el.innerHTML = html;
  if (key) $$('[data-k]', el).find((x) => x.dataset.k === key)?.focus({ preventScroll: true });
  return true;
}

export function dur(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}
/** How long agents worked. Never in days: "1d 8h" reads as a day and a night, not as 32 hours of work. */
export const work = (ms) => (ms < 6e4 ? `${Math.floor(ms / 1e3)}s` : ms < 36e5 ? `${Math.floor(ms / 6e4)}m` : ms < 36e6 ? `${Math.floor(ms / 36e5)}h ${Math.floor((ms % 36e5) / 6e4)}m` : `${Math.round(ms / 36e5)}h`);
export const big = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
/** The currency that values are shown in. The logs and the server count in US dollars. */
let money = { code: 'USD', rate: 1, date: null };
export function setMoney({ code, rate, date }) { money = { code, rate, date }; }
export async function loadMoney() { try { setMoney(await api('/api/currency')); } catch { /* the one from before stays */ } }
/** An amount in the chosen currency. The sign is the short one, except where that would pass for US dollars. */
function amount(n) {
  if (money.code === 'USD') return n >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`;
  const write = (currencyDisplay) => new Intl.NumberFormat('en-US', { style: 'currency', currency: money.code, currencyDisplay, ...(n >= 100 ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) }).format(n);
  const short = write('narrowSymbol');
  return short.startsWith('$') ? write('symbol') : short;
}
/** US dollars, written in the chosen currency. */
export const usd = (n) => amount(n * money.rate);
/** Where a converted amount comes from, as a sentence; nothing for US dollars. */
export const rateNote = () => (money.code === 'USD' ? '' : ` Converted at 1 US dollar = ${amount(money.rate)}, the rate of ${new Date(`${money.date}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.`);
export const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
export function day(t) {
  const d = Math.round((midnight(Date.now()) - midnight(t)) / 864e5);
  return d === 0 ? 'Today' : d === 1 ? 'Yesterday' : new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
export const base = (p) => String(p).split(/[\\/]/).filter(Boolean).pop() ?? '';
export const projectName = (p) => (p ? base(p) : 'No project');
const MODEL = /^claude-([a-z]+)-(\d+)-(\d+)/;
export const modelName = (m) => { const x = MODEL.exec(m ?? ''); return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}.${x[3]}` : m ?? 'Unknown model'; };
const WHERE = { desktop: 'desktop app', terminal: 'terminal', vscode: 'VS Code', orca: 'Orca', sdk: 'script', t3code: 'T3 Code', other: 'another app' };
export const whereOf = (s) => WHERE[s.runsIn] ?? (s.harness === 'opencode' ? 'OpenCode' : null) ?? s.runsIn ?? 'unknown place';
export const mark = (h) => `<i class="mark ${h}" title="${NAME[h]}"></i>`;
export const titleOf = (s) => s.title || `Untitled ${NAME[s.harness]} session`;

const APP = { desktop: 'the desktop app', terminal: 'the terminal', vscode: 'VS Code', orca: 'Orca', sdk: 'the script that runs it', t3code: 'T3 Code' };
/** Where the user answers an open session. */
export const appOf = (s) => APP[s.runsIn] ?? (s.harness === 'opencode' ? 'OpenCode' : null) ?? 'the app it runs in';
/** Still open somewhere, so it is answered there; the resume command is for closed sessions. */
export const isOpen = (s) => ['permission', 'input', 'running', 'your_turn', 'idle'].includes(s.status?.kind);

const RESUME = { claude: 'claude --resume', codex: 'codex resume', opencode: 'opencode --session' };
/** The command that opens a session again, in its own folder. */
export function resumeCommand(s) {
  const cmd = `${RESUME[s.harness]} ${s.key}`;
  return s.cwd ? `cd "${s.cwd}"; ${cmd}` : cmd;
}
/** What the button with that command says. A session of an app goes on in a terminal then, so the button says so. */
export const resumeName = (s) => (['terminal', 'orca', undefined, null].includes(s.runsIn) ? 'Copy resume command' : 'Copy terminal command');
/** Tells a screen reader what the eye sees at the button or at the bottom of the window. */
const tell = (text) => { $('#said').textContent = text; };
const copied = new WeakMap(); // buttons that say "Copied" now: their own name, and when they get it back
export async function copy(text, button) {
  // A second click finds "Copied" on the button, which is not its name.
  const name = copied.get(button)?.name ?? button.textContent;
  clearTimeout(copied.get(button)?.timer);
  copied.set(button, { name });
  button.style.minWidth = `${button.offsetWidth}px`; // else what stands beside it moves under the pointer
  let ok = true;
  try { await navigator.clipboard.writeText(text); } catch { ok = false; }
  clearTimeout(copied.get(button)?.timer);
  button.textContent = ok ? 'Copied' : 'Copy was blocked';
  tell('');
  tell(button.textContent);
  copied.set(button, { name, timer: setTimeout(() => { button.textContent = name; button.style.minWidth = ''; copied.delete(button); }, ok ? 1500 : 4000) });
}

/** A line at the bottom of the window about what just happened, with one thing to do about it. A new one takes the place of the old one. */
let offered = null;
let leave = 0;
export function hush() { clearTimeout(leave); offered = null; $('#notice').hidden = true; }
export function offer(text, label, run, ms = 10_000) {
  const box = $('#notice');
  const [act, close] = $$('button', box);
  const later = () => { clearTimeout(leave); leave = setTimeout(hush, ms); };
  offered = { label, run };
  $('p', box).textContent = text;
  act.textContent = label;
  act.onclick = () => { hush(); void run(); };
  close.onclick = () => { const had = box.contains(document.activeElement); hush(); if (had) $('#main').focus({ preventScroll: true }); };
  // It stays while someone is on it.
  box.onpointerenter = box.onfocusin = () => clearTimeout(leave);
  box.onpointerleave = box.onfocusout = later;
  box.hidden = false;
  tell(`${text}${label === 'Undo' ? ' Press Z to undo.' : ''}`);
  later();
}
export function undo() { if (offered?.label === 'Undo') { const { run } = offered; hush(); void run(); } }

/** Says what could not be loaded, why, and offers to try again. `well` takes it away once it worked. */
export function fail(el, what, e, retry) {
  el.hidden = false;
  put(el, `<span role="alert"><b class="bad">${esc(what)}</b> ${esc(e.message)}</span> <button class="lnk" data-retry data-k="retry">Retry</button>`);
  const b = $('[data-retry]', el);
  b.textContent = 'Retry';
  b.removeAttribute('aria-disabled');
  b.onclick = async () => {
    if (b.hasAttribute('aria-disabled')) return;
    b.setAttribute('aria-disabled', 'true');
    b.textContent = 'Trying again';
    await retry();
    // The button went away because it worked, and the focus with it.
    if (document.activeElement === document.body) $('#main').focus({ preventScroll: true });
  };
}
export function well(el) { if (el) { el.hidden = true; put(el, ''); } }

/** Which phase stands for several, when a session has more of them than fit: what went wrong first, then what changed something. */
const WEIGHT = 'TteCsocr';
const PART = { r: 'read', e: 'edit', c: 'command', C: 'command', t: 'check', T: 'bad', o: 'tool', s: 'subagent' };
/** A whole session as one bar: every cell is a phase of work, in order, in the colours of the tree. */
export function shapeBar(shape, harness) {
  if (!shape) return '<span class="muted">No steps</span>';
  const n = Math.min(48, shape.length);
  const cells = Array.from({ length: n }, (_, k) => [...shape.slice(Math.floor((k * shape.length) / n), Math.floor(((k + 1) * shape.length) / n))].sort((a, b) => WEIGHT.indexOf(a) - WEIGHT.indexOf(b))[0]);
  const count = (c) => [...shape].filter((x) => x === c).length;
  const text = [[count('e'), 'edit'], [count('t') + count('T'), 'test run'], [count('T'), 'failed test run'], [count('c') + count('C'), 'command']].filter((x) => x[0]).map((x) => plural(x[0], x[1])).join('\n');
  return `<span class="shape ${harness}" data-in="right" role="img" aria-label="${esc(text.replaceAll('\n', ', '))}" data-tip="${esc(text)}" style="width:${Math.max(24, n * 4.5)}px">${cells.map((c) => `<i class="k-${PART[c] ?? 'tool'}"></i>`).join('')}</span>`;
}

/** The numbers of a chart for those who cannot see it or point at it. `what` names the chart; the cells are HTML. */
export const table = (head, rows, what) => `<details><summary>Show as a table<span class="vh">: ${what}</span></summary><div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;

/** How the tests of a session went, in words. */
/** How the tests stand: the newest result first, then how many runs failed on the way. */
export function tests(s, none = '<span class="muted">No tests</span>', passes = 'Tests pass now') {
  if (!s.testsRun) return none;
  if (!s.testsFailed) return `<span class="good">${plural(s.testsRun, 'test run')} passed</span>`;
  const runs = `${s.testsFailed} of ${plural(s.testsRun, 'run')} failed`;
  return s.lastTest === 'ok' ? `<span><span class="good">${passes}</span>, ${runs}</span>` : `<span class="bad">Tests fail, ${runs}</span>`;
}

/** Keeps one element per item, in order, so focus, open parts and animations survive. An item: { id, html, cls, tag, href, tip }. */
export function keyed(el, items) {
  const had = el._rows ??= new Map();
  const want = new Set();
  let before = null;
  for (const it of items) {
    let e = had.get(it.id);
    if (!e) { e = document.createElement(it.tag ?? 'div'); e.dataset.id = it.id; had.set(it.id, e); }
    want.add(it.id);
    if (e._cls !== it.cls) { e._cls = it.cls; e.className = it.cls ?? ''; }
    if (it.href && e._href !== it.href) { e._href = it.href; e.setAttribute('href', it.href); }
    if (it.current) e.setAttribute('aria-current', 'page'); else e.removeAttribute('aria-current');
    if (e.dataset.tip !== it.tip) { if (it.tip) e.dataset.tip = it.tip; else delete e.dataset.tip; }
    put(e, it.html);
    const next = before ? before.nextSibling : el.firstChild;
    if (next !== e) el.insertBefore(e, next);
    before = e;
  }
  for (const [id, e] of had) if (!want.has(id)) { e.remove(); had.delete(id); }
}

/** A horizontal gauge with an optional upright line, such as the time that has passed. */
export const gauge = (pct, line, tip) => `<div class="gauge" data-tip="${esc(tip)}"><i style="width:${clamp(pct, 0, 100)}%"></i>${line === null ? '' : `<b style="left:${clamp(line, 0, 100)}%"></b>`}</div>`;

/** What a session is doing, in the same words on every screen. Without a status its terminal is closed. */
export function stateWord(s) {
  const kind = s.status?.kind;
  if (kind === 'running') return 'Working';
  if (kind === 'permission') return 'Needs your OK';
  if (kind === 'input') return 'Asks you something';
  if (kind === 'crashed') return 'Stopped unexpectedly';
  if (kind === 'idle' || resting(s)) return 'Quiet';
  return kind === 'your_turn' ? (isSeen(s) ? 'Answer read' : 'Answer ready') : 'Ended';
}

/** Finished sessions count as waiting for you this long. An open terminal alone says nothing. */
const REST_MS = 3_600_000;
const asides = () => { try { return JSON.parse(saved.get('aside', '{}')); } catch { return {}; } };
/** An open session that nobody is working in: done or quiet for an hour, or set aside by hand. It comes back when something happens in it. */
export const isResting = (id, kind, sinceMs) => (kind === 'your_turn' || kind === 'idle') && (Date.now() - sinceMs > REST_MS || asides()[id] === sinceMs);
export const resting = (s) => !!s.status && isResting(s.id, s.status.kind, s.status.sinceMs);
export function setAside(s, on) {
  // Old entries go, so the list stays short.
  const kept = Object.entries(asides()).filter(([id, at]) => id !== s.id && Date.now() - at < 864e5);
  saved.set('aside', JSON.stringify(Object.fromEntries(on ? [...kept, [s.id, s.status.sinceMs]] : kept)));
}

/** An answer that was opened here does not ask for attention any more. */
const seenMap = () => { try { return JSON.parse(saved.get('seen', '{}')); } catch { return {}; } };
export const isSeen = (s) => s.status?.kind === 'your_turn' && seenMap()[s.id] === s.status.sinceMs;
export function markSeen(s) {
  if (s.status?.kind !== 'your_turn' || isSeen(s)) return false;
  const kept = Object.entries(seenMap()).filter(([, at]) => Date.now() - at < 864e5);
  saved.set('seen', JSON.stringify({ ...Object.fromEntries(kept), [s.id]: s.status.sinceMs }));
  return true;
}

export const saved = {
  get: (k, or) => { try { return localStorage.getItem(`agentdash.${k}`) ?? or; } catch { return or; } },
  set: (k, v) => { try { localStorage.setItem(`agentdash.${k}`, v); } catch { /* private window */ } },
};
const int = (v) => Math.round(v).toLocaleString('en-US');
/** The ways to write a number that counts to its new value when it changes (motion.js). */
export const FMT = { work, int, add: (v) => `+${int(v)}`, less: (v) => `-${int(v)}`, big, amount, dur };
/** Dollars are converted first, so that a new rate is a new value too. */
export const num = (v, f = 'int', tag = 'span') => (f === 'usd' ? num(v * money.rate, 'amount', tag) : `<${tag} data-n="${v}" data-f="${f}">${FMT[f](v)}</${tag}>`);
/** Lines added and removed, as HTML; nothing when no line changed. */
export const lines = (add, del) => (add || del ? `<span class="pm">${num(add, 'add', 'b')}${del ? ` ${num(del, 'less', 'i')}` : ''}</span>` : '');

/** Small drawings beside a name, in the same line as those of the sidebar. */
const GLYPH = {
  sliders: 'M2 5h6M12 5h2M2 11h2M8 11h6M10 3.200a1.800 1.800 0 100 3.600 1.800 1.800 0 000-3.600zM6 9.200a1.800 1.800 0 100 3.600 1.800 1.800 0 000-3.600z',
  page: 'M3 2h7l3 3v9H3zM10 2v3h3M5.500 8h5M5.500 11h5',
  plug: 'M6 2v3M10 2v3M4 5h8v3a4 4 0 01-8 0zM8 12v2',
  book: 'M8 4C6.500 3 4.500 2.800 2 3v9.500c2.500-.2 4.500 0 6 1 1.500-1 3.500-1.200 6-1V3c-2.500-.2-4.500 0-6 1zM8 4v9.500',
  people: 'M6 3a2.200 2.200 0 100 4.400A2.200 2.200 0 006 3zM2 13c0-2.500 1.600-3.800 4-3.800s4 1.300 4 3.800M10.500 3.300a2 2 0 010 3.800M12 9.500c1.300.5 2 1.700 2 3.500',
  slash: 'M2 2.500h12v11H2zM9.500 5l-3 6',
  bolt: 'M9 2L4 9h4l-1 5 5-7H8z',
  shield: 'M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4zM6 8l1.500 1.500L10.500 6.500',
  puzzle: 'M2 2h5v5H2zM9 9h5v5H9zM2 9h5v5H2zM11.500 2v5M9 4.500h5',
  folder: 'M2 4h4l1.500 1.500H14V13H2z',
  coins: 'M8 2.500c3 0 5 .9 5 2s-2 2-5 2-5-.9-5-2 2-2 5-2zM3 4.500v7c0 1.100 2 2 5 2s5-.9 5-2v-7M3 8c0 1.100 2 2 5 2s5-.9 5-2',
  gauge: 'M2.500 12a6 6 0 1111 0M8 11l2.500-4',
  tool: 'M13.500 4.500l-2 2-2-2 2-2a3.500 3.500 0 00-4.600 4.600L2.500 11.500l2 2 4.400-4.400a3.500 3.500 0 004.600-4.600z',
  calendar: 'M2 3h12v11H2zM2 6.500h12M5 1.500v3M11 1.500v3',
  clock: 'M8 2a6 6 0 100 12A6 6 0 008 2zM8 5v3.500l2.500 1.500',
  split: 'M8 14V9M8 9L3.500 4.500M8 9l4.500-4.500M3.500 8V4.500H7M9 4.500h3.500V8',
  bell: 'M4 11V7a4 4 0 018 0v4l1 1H3zM6.500 14h3',
  data: 'M2 3h12v3.500H2zM2 9.500h12V13H2zM4.500 4.750h.01M4.500 11.250h.01',
  keys: 'M2 4h12v8H2zM4.500 6.500h.01M7 6.500h.01M9.500 6.500h.01M11.700 6.500h.01M5 9.500h6',
  repeat: 'M3 7a5 5 0 019-2M13 9a5 5 0 01-9 2M12 2v3H9M4 14v-3h3',
};
export const glyph = (k) => `<svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="${GLYPH[k]}"/></svg>`;

/** A part that stays closed until someone wants it. `note` says what is in it, `peek` draws it small. What was opened stays open. */
const opened = () => new Set(saved.get('opened', '').split(' ').filter(Boolean));
export const fold = (id, sign, title, note, body, peek = '') => `<details class="part" data-key="fold-${id}" data-fold="${id}" ${opened().has(id) ? 'open' : ''}><summary data-k="fold-${id}">${glyph(sign)}<span class="ft"><h2>${title}</h2><small>${note}</small></span>${peek ? `<span class="peek" aria-hidden="true">${peek}</span>` : ''}</summary><div class="fb">${body}</div></details>`;
export function keepFolds(el) {
  el.addEventListener('toggle', (e) => {
    const id = e.target.dataset?.fold;
    if (!id) return;
    const now = opened();
    if (e.target.open) now.add(id); else now.delete(id);
    saved.set('opened', [...now].join(' '));
  }, true);
}

/** The list of parts beside a page: [id, drawing, name, count]. */
export const parts = (list, at, label) => `<div class="parts" role="group" aria-label="${label}">${list.map(([id, sign, name, n]) => `<button data-part="${id}" data-k="part-${id}" aria-pressed="${id === at}">${glyph(sign)}<span>${name}</span>${n === undefined ? '' : `<small>${n}</small>`}</button>`).join('')}</div>`;

/** A switch, with its state as a word. `attrs` says which one it is. */
export const toggle = (on, label, attrs, off = false) => `<button class="sw" role="switch" aria-checked="${on}" aria-label="${label}" ${attrs} ${off ? 'disabled' : ''}><span>${on ? 'On' : 'Off'}</span><i></i></button>`;

/** A number next to the one before it, in words. */
export function versus(now, before, write = int) {
  if (!before) return now ? 'none before' : 'same as before';
  return write(now) === write(before) ? 'same as before' : `${now > before ? 'up' : 'down'} from ${write(before)}`;
}
