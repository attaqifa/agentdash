/** Shared helpers: requests, formatting, and the small bar that stands for a session. */

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Everything that comes from a log goes through this before it reaches innerHTML. */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const NAME = { claude: 'Claude', codex: 'Codex' };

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
export const big = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
export const usd = (n) => (n >= 100 ? `$${Math.round(n).toLocaleString('en-US')}` : `$${n.toFixed(2)}`);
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
export const whereOf = (s) => WHERE[s.runsIn] ?? s.runsIn ?? 'unknown place';
export const mark = (h) => `<i class="mark ${h}" title="${NAME[h]}"></i>`;
export const titleOf = (s) => s.title || `Untitled ${NAME[s.harness]} session`;

/** The command that opens a session again, in its own folder. */
export function resumeCommand(s) {
  const cmd = s.harness === 'claude' ? `claude --resume ${s.key}` : `codex resume ${s.key}`;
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
export const tests = (s) => (s.testsRun ? (s.testsFailed ? `<span class="bad">${s.testsFailed} of ${s.testsRun} test runs failed</span>` : `<span class="good">${plural(s.testsRun, 'test run')} passed</span>`) : '<span class="muted">No tests</span>');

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
export const FMT = { int, add: (v) => `+${int(v)}`, less: (v) => `-${int(v)}`, big, usd, dur };
export const num = (v, f = 'int', tag = 'span') => `<${tag} data-n="${v}" data-f="${f}">${FMT[f](v)}</${tag}>`;
/** Lines added and removed, as HTML; nothing when no line changed. */
export const lines = (add, del) => (add || del ? `<span class="pm">${num(add, 'add', 'b')}${del ? ` ${num(del, 'less', 'i')}` : ''}</span>` : '');
