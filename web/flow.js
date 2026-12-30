/**
 * Draws work as a tree of boxes: an agent or prompt, the phases of its work, and the steps of the phase that runs.
 * Boxes keep their element and their place, so what is new is what moves.
 */
import { base, clamp, dur, esc, lines, plural } from './lib.js';
import { calm, EASE, morph, still } from './motion.js';

const CODE = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|cs|php|rb|vue|svelte|swift|c|cc|cpp|h|css|scss|html|sql|sh|ps1)$/i;
const WORK = { think: 'Thinking', bad: 'Failed checks', command: 'Commands', check: 'Checks', browser: 'Browser', read: 'Reading', edit: 'Editing', subagent: 'Subagents', tool: 'Other tools', you: 'Waiting for you' };
import { changesOf, CHECK, checksOf, checkWord, icon, kindClass, plain, outcome, short, timeSplit, toolName } from './chapters.js';

const SVG = 'http://www.w3.org/2000/svg';
const GAP = 8;
const sheet = matchMedia('(max-width:900px)'); // the panel comes from below, as in style.css
const STAGGER = 90; // ms between two columns when the tree is drawn for the first time

/* ---------- what is in the tree ---------- */

/** A box. `h` is its height, or a function that gives it for a width. o: { cls, tip, on(), kids, edge, tag, say }. `edge` is the class of the line that leads to it, `say` the headline that moves when it changes. */
export const box = (id, h, html, o = {}) => ({ id, h, html, cls: '', tip: '', kids: [], edge: '', tag: o.on ? 'button' : 'div', ...o });

/** How wide a bold title is on screen, to know whether it needs a second line. */
const pen = document.createElement('canvas').getContext('2d');
pen.font = `600 15px ${getComputedStyle(document.documentElement).getPropertyValue('--sans')}`;
const wide = (text) => pen.measureText(text).width;

/** The start of an answer, without Markdown. */
export const gist = (t) => t.replace(/^\s*\|.*$/gm, ' ').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[#>\-*\s]+(?=\S)/gm, '').replace(/[*_`]+/g, '').replace(/\s+/g, ' ').trim().replace(/^(.{220}\S*)[\s\S]*$/, '$1…');
/** What a step works on, for the second line of a running step. */
const target = (x) => (x.files[0]?.path ? x.files[0].path.split(/[\\/]/).slice(-3).join('/') : (x.command ?? x.info?.pages?.join(', ') ?? toolName(x)).split('\n')[0]);

/** A box of one line, tall enough for a finger where fingers are used. */
const touch = matchMedia('(max-width:900px),(pointer:coarse)');
const low = () => (touch.matches ? 44 : 36);

function stepBox(x, o) {
  const run = x.e > o.T;
  const bad = !run && x.result === 'failed';
  const good = !run && x.kind === 'check' && x.result === 'ok';
  const u = x.chapter.subs.find((v) => v.step === x);
  const cls = `step ${x.wants ? 'ask' : run ? 'run' : bad ? 'bad' : good ? 'ok' : ''} ${o.step === x || (u && o.sel === u.id) ? 'sel' : ''} ${o.file && !x.files.some((f) => f.path === o.file) ? 'dim' : ''}`;
  const right = run ? `<time ${o.live ? `data-since="${x.t}"` : ''}>${dur(Math.max(0, (o.live ? Date.now() : o.T) - x.t))}</time>` : bad ? `<em>${x.info?.failed ? `${x.info.failed} failed` : 'failed'}</em>` : good ? `<em>${x.info?.passed ? `${x.info.passed} passed` : 'passed'}</em>` : lines(x.linesAdded, x.linesRemoved) || (x.e - x.t >= 1000 ? `<small>${short(x.e - x.t)}</small>` : '');
  const id = `${o.id}${x.key}`;
  const more = { cls, edge: run ? 'live' : '', tip: plain(x), on: () => o.pick(u ? u.id : x.chapter.id, u ? null : x) };
  if (u) {
    const did = u.steps.filter((z) => z.t <= o.T);
    return box(id, 58, `${icon('subagent')}<span class="tx"><strong>${esc(u.title)}</strong><small>${did.length ? `${plural(did.length, 'step')}, ${run ? 'now' : 'last'}: ${esc(plain(did.at(-1)))}` : 'Subagent'}</small></span>${right}`, { ...more, cls: `${cls} two sub` });
  }
  const k = icon(x.wants ? 'you' : run && x.kind === 'check' ? 'command' : kindClass(x));
  if (bad && x.info?.error) return box(id, 58, `${k}<span class="tx"><strong>${esc(plain(x))}</strong><small class="mono">${esc(x.info.error)}</small></span>${right}`, { ...more, cls: `${cls} two`, tip: `${plain(x)}\n${x.info.error}` });
  return run ? box(id, 58, `${k}<span class="tx"><strong>${esc(plain(x))}</strong><small class="mono">${esc(target(x))}</small></span>${right}`, { ...more, cls: `${cls} two` })
    : box(id, low(), `${k}<span class="tx">${esc(plain(x))}</span>${right}`, more);
}

/** The newest `most` of a list, with `keep` always in view; the rest is one box that opens. */
function fold(all, most, keep, id, word, o) {
  if (o.opened.has(id) || all.length <= most + 1) return [null, all];
  const i = all.indexOf(keep);
  const from = i >= 0 && i < all.length - most ? Math.max(0, i - 1) : all.length - most;
  const shown = all.slice(from, from + most);
  const hidden = all.length - shown.length;
  return [box(id, touch.matches ? 44 : 32, `<span>${plural(hidden, `${from + most < all.length ? 'more' : 'earlier'} ${word}`)}</span>`, { cls: 'fold', on: () => o.toggle(id) }), shown];
}

/** Several files read in a row are one thing to look at. A list of steps in the result stands for such a row. */
function rows(steps, o) {
  const out = [];
  let row = [];
  const flush = () => {
    if (row.length > 2 && !row.includes(o.step) && !o.opened.has(`${o.id}${row[0].key}g`)) out.push(row); else out.push(...row);
    row = [];
  };
  for (const x of steps) {
    if (x.kind === 'read' && x.e <= o.T && x.result === 'ok') { row.push(x); continue; }
    flush();
    out.push(x);
  }
  flush();
  return out;
}
function rowBox(row, o) {
  const names = [...new Set(row.flatMap((x) => x.files.map((f) => base(f.path))))];
  const id = `${o.id}${row[0].key}g`;
  return box(id, low(), `${icon('read')}<span class="tx">Read ${names.length ? plural(names.length, 'file') : `${row.length} times`} <small>${esc(names.slice(0, 4).join(', '))}</small></span><span class="car">+</span>`, { cls: 'step', tip: names.join('\n'), on: () => o.toggle(id) });
}

/** A bar of time: which kinds of work it went to. `share` is its length against the longest one. */
function timeBar(split, share = 1) {
  const all = Object.values(split).reduce((a, b) => a + b, 0) || 1;
  return `<span class="tb" style="width:${Math.max(3, share * 100).toFixed(1)}%">${Object.entries(split).filter((s) => s[1] / all > 0.01).map(([k, ms]) => `<i class="k-${k}" style="flex:${(ms / all).toFixed(3)}"></i>`).join('')}</span>`;
}
const lengthOf = (c, o) => Math.max(0, Math.min(o.now, c.e) - c.t);

function phaseBox(c, o, newest, longest) {
  const steps = c.steps.filter((x) => x.t <= o.T);
  const run = newest && o.busy;
  // A replay does not know yet what the phase will come to.
  const title = steps.length < c.steps.length ? outcome(steps) : c.title;
  const checks = [...checksOf(steps, o.T).values()];
  const wrong = checks.find((x) => x.result === 'failed');
  const bad = wrong && !(c.fixed && o.over);
  const id = `${o.id}${c.id}`;
  const own = o.sel === c.id || c.subs.some((u) => u.id === o.sel);
  let add = 0;
  let del = 0;
  for (const x of steps) { add += x.linesAdded; del += x.linesRemoved; }
  const kids = [];
  if (run || own) {
    const list = rows(steps, o);
    const want = o.step ?? c.subs.find((u) => u.id === o.sel)?.step;
    const [rest, shown] = fold(list, o.steps, want, `${id}+`, 'step', o);
    if (rest) kids.push(rest);
    kids.push(...shown.map((x) => (Array.isArray(x) ? rowBox(x, o) : stepBox(x, o))));
    // The step that waits says so itself.
    if (run && o.wait) { if (!steps.some((x) => x.wants)) kids.push(askBox(o)); }
    else if (run && !(steps.at(-1).e > o.T)) kids.push(box(`${o.id}think`, low(), '<span class="dots"><i></i><i></i><i></i></span><span class="tx">Thinking about the next step</span>', { cls: 'step think', edge: 'live' }));
  }
  const took = lengthOf(c, o);
  const word = wrong ? `<em class="${bad ? 'no' : ''}">${checkWord(wrong)}${bad ? '' : ', fixed later'}</em>` : checks.length ? `<em class="yes">${checkWord(checks.at(-1))}</em>` : '';
  // A short and smooth phase takes one line, so the others stand out.
  const slim = !run && !own && !checks.length && took < 15_000 && steps.length <= 2;
  const more = {
    cls: `phase ${slim ? 'slim' : ''} ${run ? 'run' : bad ? 'bad' : checks.length ? 'ok' : ''} ${own ? 'sel' : ''} ${o.file && !steps.some((x) => x.files.some((f) => f.path === o.file)) ? 'dim' : ''}`,
    tip: [title, c.say.split('\n')[0].slice(0, 220)].filter(Boolean).join('\n'), kids, edge: run ? 'live' : '', on: () => o.pick(c.id, null),
  };
  if (slim) return box(id, low(), `<span class="tx">${esc(title)}</span>${lines(add, del) || `<small>${short(took)}</small>`}`, more);
  return box(id, (w) => (wide(title) > w - (run ? 70 : 60) ? 92 : 74), `<span class="tx"><strong>${esc(title)}</strong><small>${short(took)}, ${plural(steps.length, 'step')}${word ? `, ${word}` : ''}${lines(add, del)}</small>${timeBar(timeSplit(steps, c.t, c.t + took), took / (longest || 1))}</span>`, more);
}
const askBox = (o) => box(`${o.id}wait`, 58, `${icon('you')}<span class="tx"><strong>${o.wait === 'permission' ? 'Needs your OK' : 'Has a question for you'}</strong>${o.ask ? `<small class="${o.wait === 'permission' ? 'mono' : ''}">${esc(o.ask)}</small>` : ''}</span>`, { tip: o.ask ?? '', cls: 'step two ask', edge: 'live' });

const workOf = (p, T) => p.chapters.filter((c) => c.t <= T).flatMap((c) => [...c.steps, ...c.subs.flatMap((u) => u.steps)]).filter((x) => x.t <= T).sort((a, b) => a.t - b.t);

/** The agent's own to-do list: what is done, what it does now and what is left. */
export function planBox(plan, o) {
  const n = plan?.items.length ?? 0;
  const done = plan?.items.filter((x) => x.status === 'completed').length ?? 0;
  if (n < 2 || (done === n && !o.busy)) return [];
  const cur = plan.items.findIndex((x) => x.status === 'in_progress');
  const from = Math.max(0, Math.min((cur < 0 ? done : cur) - 1, n - 5));
  const shown = plan.items.slice(from, from + 5);
  const rows = shown.map((x) => `<span class="${x.status}">${icon(x.status === 'completed' ? 'check' : x.status === 'in_progress' ? 'next' : 'dot')}<span>${esc(x.text)}</span></span>`).join('');
  return [box(`${o.id}plan`, 44 + shown.length * 22, `<span class="tx"><small>Its plan, ${done} of ${n} done</small><span class="meter"><i style="width:${(done / n) * 100}%"></i></span>${rows}</span>`, { cls: 'note plan', tip: plan.items.map((x) => `${x.status === 'completed' ? 'Done' : x.status === 'in_progress' ? 'Now' : 'Next'}: ${x.text}`).join('\n') })];
}

/** What the chat does not tell about a prompt: where its time went, and what deserves a look. Boxes below its root. */
export function findings(p, o) {
  const now = o.live && o.busy ? Date.now() : Math.min(o.T, p.e);
  const all = workOf(p, o.T);
  if (!all.length) return [];
  const out = [];
  const main = all.filter((x) => !x.sub);
  const total = now - p.t;
  const split = timeSplit(main, p.t, now);
  const top = Object.entries(split).filter((s) => s[1] >= 1000).sort((a, b) => b[1] - a[1]);
  if (total > 5 * 60_000 && top.length > 1) {
    out.push(box(`${o.id}time`, 82, `<span class="tx"><small>Where ${short(total)} went</small>${timeBar(split)}<span class="lg">${top.slice(0, 3).map(([k, ms]) => `<span><i class="k-${k}"></i>${WORK[k]} <b>${short(ms)}</b></span>`).join('')}</span></span>`, { cls: 'note time', tip: top.map(([k, ms]) => `${k === 'think' ? 'Thinking and writing' : WORK[k]} ${dur(ms)}`).join('\n') }));
  }
  const note = (id, hot, head, text, x) => out.push(box(`${o.id}${id}`, 58, `<span class="tx"><strong>${esc(head)}</strong><small>${esc(text)}</small></span>`, { cls: `note ${hot ? 'hot' : ''}`, tip: `${head}\n${text}`, on: () => o.pick((x.sub ?? x.chapter).id, x) }));

  // The same problem again and again: numbers and paths differ, the rest of the message does not.
  const errors = new Map();
  for (const x of all) {
    if (!x.info?.error || x.info.error.startsWith('You declined') || x.result !== 'failed' || x.e > o.T) continue;
    const k = x.info.error.toLowerCase().replace(/\d+|(?:[a-z]:)?[\\/][^\s'":]+/g, '#');
    errors.set(k, [...(errors.get(k) ?? []), x]);
  }
  const again = [...errors.values()].sort((a, b) => b.length - a.length)[0];
  if (again?.length > 1) note('again', true, `Same error ${again.length} times`, again.at(-1).info.error, again.at(-1));

  const edits = all.filter((x) => changesOf(x).some((f) => CODE.test(f.path)));
  if (edits.length) {
    const check = all.findLast((x) => x.kind === 'check' && x.e <= o.T && x.result === 'ok');
    const after = edits.filter((x) => !check || x.t > check.t);
    const names = [...new Set(after.flatMap((x) => changesOf(x).filter((f) => CODE.test(f.path)).map((f) => base(f.path))))];
    if (names.length) note('untested', !o.busy && all.some((x) => x.kind === 'check'), check ? 'Changed after the last check' : all.some((x) => x.kind === 'check') ? 'No check has passed yet' : 'No checks were run', names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(', '), after.at(-1));
  }

  const often = new Map();
  for (const x of all) for (const f of changesOf(x)) often.set(f.path, [...(often.get(f.path) ?? []), x]);
  const most = [...often].sort((a, b) => b[1].length - a[1].length)[0];
  if (most?.[1].length > 3) note('often', false, `Changed ${most[1].length} times`, base(most[0]), most[1].at(-1));

  const slow = main.filter((x) => x.tool !== 'AskUserQuestion' && !x.wants).reduce((a, b) => (a && Math.min(b.e, now) - b.t <= Math.min(a.e, now) - a.t ? a : b), null);
  const ms = slow ? Math.min(slow.e, now) - slow.t : 0;
  if (ms > 45_000 && ms > total * 0.15) note('slow', false, `Longest step, ${short(ms)}`, plain(slow), slow);
  return out.slice(0, 4);
}

/**
 * The boxes that belong to one prompt: its phases, then what came of it.
 * o: { id, T, live, busy, wait, ask, sel, step, file, phases, steps, folded, opened, pick(id, step), toggle(id) }
 */
export function promptKids(p, o) {
  o = { ...o, now: o.live ? Date.now() : o.T, over: o.live || !o.busy };
  const chain = p.chapters.filter((c) => c.t <= o.T);
  const all = workOf(p, o.T);
  const longest = Math.max(...chain.map((c) => lengthOf(c, o)));
  const out = [];
  const group = `${o.id}all`;
  if (o.folded && chain.length && !o.opened.has(group) && !chain.some((c) => c.id === o.sel || c.subs.some((u) => u.id === o.sel))) {
    out.push(box(group, low(), `<span class="tx">${plural(chain.length, 'phase')} of work, ${plural(all.length, 'step')}</span>`, { cls: 'fold wide', on: () => o.toggle(group) }));
  } else {
    const [rest, shown] = fold(chain, o.phases, chain.find((c) => c.id === o.sel || c.subs.some((u) => u.id === o.sel)), `${o.id}more`, 'phase', o);
    if (rest) out.push(rest);
    for (const c of shown) out.push(phaseBox(c, o, c === chain.at(-1), longest));
  }
  if (!chain.length && o.busy) {
    out.push(o.wait ? askBox(o) : box(`${o.id}think`, low(), '<span class="dots"><i></i><i></i><i></i></span><span class="tx">Getting started</span>', { cls: 'step think', edge: 'live' }));
  }

  const files = new Map();
  for (const x of all) {
    for (const f of changesOf(x)) {
      const e = files.get(f.path) ?? { a: 0, r: 0, x, script: true, shared: false };
      e.x = x;
      e.script &&= !!f.script;
      e.shared ||= !!f.shared;
      if (x.e <= o.T) { e.a += f.added ?? 0; e.r += f.removed ?? 0; }
      files.set(f.path, e);
    }
  }
  if (files.size) {
    const id = `${o.id}files`;
    const open = o.opened.has(id);
    const list = [...files].sort((a, b) => b[1].a + b[1].r - a[1].a - a[1].r);
    const top = Math.max(1, list[0][1].a + list[0][1].r);
    const sum = (k) => list.reduce((n, f) => n + f[1][k], 0);
    const kids = open ? list.slice(0, 12).map(([path, f]) => box(`${id}${path}`, low(), `<span class="tx mono">${esc(base(path))}</span>${f.a + f.r ? `<u style="--n:${((f.a + f.r) / top).toFixed(3)}"></u>` : ''}${lines(f.a, f.r) || (f.script ? `<small>${f.shared ? 'by a command, maybe of another agent' : 'by a command'}</small>` : '')}`, { cls: 'step file', tip: `${path}${f.script ? `\nChanged on disk while a command ran${f.shared ? '. Another agent ran one in this folder at the same moment.' : ''}` : ''}`, on: () => o.pick((f.x.sub ?? f.x.chapter).id, f.x) })) : [];
    if (open && list.length > 12) kids.push(box(`${id}rest`, touch.matches ? 44 : 32, `<span>and ${list.length - 12} more</span>`, { cls: 'fold' }));
    out.push(box(id, 44, `${icon('edit')}<span class="tx"><strong>${plural(files.size, 'file')} changed</strong></span>${lines(sum('a'), sum('r'))}<span class="car">${open ? '−' : '+'}</span>`, { cls: 'result', kids, tip: open ? '' : 'Show the files', on: () => o.toggle(id) }));
  }
  const checks = checksOf(all, o.T);
  // One check in one phase is already said there.
  const told = chain.filter((c) => c.steps.some((x) => x.kind === 'check' && x.t <= o.T));
  if (checks.size > 1 || told.length > 1 || (checks.size && !out.some((n) => n.id === `${o.id}${told[0]?.id}`))) {
    const words = [...checks].map(([f, x]) => (checks.size > 2 ? CHECK[f] : checkWord(x)));
    // A second line where the column is too narrow for all of them.
    const room = words.reduce((n, t) => n + wide(t) + 32, 14);
    out.push(box(`${o.id}checks`, (w) => (room > w ? 66 : 44), [...checks.values()].map((x, i) => `<span class="chk1 ${x.result === 'failed' ? 'bad' : 'ok'}">${icon(x.result === 'failed' ? 'bad' : 'check')}${words[i]}</span>`).join(''), {
      cls: `result ${[...checks.values()].some((x) => x.result === 'failed') ? 'bad' : ''}`, tip: [...checks.values()].map(checkWord).join('\n'),
      on: () => { const x = [...checks.values()].find((z) => z.result === 'failed') ?? [...checks.values()].at(-1); o.pick((x.sub ?? x.chapter).id, x); },
    }));
  }
  return out;
}

/* ---------- where it goes ---------- */

const port = (n) => (n.h >= 54 ? 27 : n.h / 2);
const tall = (n, w) => (typeof n.h === 'function' ? n.h(w) : n.h);
/** Columns from left to right; on a narrow screen an indented list. */
function layout(roots, W) {
  const want = new Map();
  const links = [];
  const narrow = W < 680;
  const gap = W < 900 ? 28 : 38;
  const room = W - 2 * gap - 4;
  const cols = narrow ? null : [room * 0.27, room * 0.34, room * 0.39];
  const xs = narrow ? null : [2, 2 + cols[0] + gap, 2 + cols[0] + cols[1] + 2 * gap];
  /** Gives the end of the box itself and of everything that hangs on it. */
  function place(n, depth, y, parent) {
    const x = narrow ? 2 + depth * 18 : xs[depth];
    const w = narrow ? W - x - 2 : cols[depth];
    const h = tall(n, w);
    want.set(n.id, { ...n, x, y, w, h, depth });
    if (parent) links.push([parent.id, n.id, n.edge, narrow]);
    // What belongs to the box itself stands right below it.
    let low = y + h + GAP;
    for (const u of n.under ?? []) { want.set(u.id, { ...u, x, y: low, w, depth }); low += u.h + GAP; }
    let at = narrow ? low : n.kids.length ? y + port({ h }) - port({ h: tall(n.kids[0], cols[depth + 1]) }) : y;
    let end = at;
    for (const k of n.kids) {
      // A box without boxes of its own moves up beside the branch before it, so no hole is left in its column.
      const got = place(k, depth + 1, narrow || k.kids.length ? Math.max(at, end) : at, n);
      at = got.low;
      end = Math.max(end, got.end);
    }
    return { low: narrow ? Math.max(low, end) : low, end: Math.max(low, end) };
  }
  let y = 2;
  let before = null;
  for (const r of roots) {
    if (r.after && before) links.push([before.id, r.id, 'next', true]);
    y = place(r, 0, y, null).end + (r.room ?? 0);
    before = r;
  }
  return { want, links, H: y };
}

function path(A, B, down) {
  const y2 = B.y + port(B);
  if (down === 'next') return `M${A.x + 22} ${A.y + A.h}V${B.y}`;
  if (down) return `M${A.x + 9} ${A.y + A.h}V${y2 - 6}q0 6 6 6H${B.x}`;
  const x1 = A.x + A.w;
  const y1 = A.y + port(A);
  if (Math.abs(y2 - y1) < 1) return `M${x1} ${y1}H${B.x}`;
  const m = (x1 + B.x) / 2;
  const r = Math.min(8, Math.abs(y2 - y1) / 2);
  const s = Math.sign(y2 - y1);
  return `M${x1} ${y1}H${m - r}q${r} 0 ${r} ${s * r}V${y2 - s * r}q0 ${s * r} ${r} ${s * r}H${B.x}`;
}

const TONE = { ok: 'var(--pass)', bad: 'var(--fail)' };
/** Work that has just ended says so once: its box lights up in the colour of the result, and its tick or cross draws itself. */
function settle(e, how) {
  const c = TONE[how] ?? 'var(--h,var(--claude))';
  e.animate([{ backgroundColor: `color-mix(in srgb,${c} ${how ? 45 : 30}%,var(--plot))`, borderColor: c, offset: 0 }], { duration: how ? 1200 : 700, easing: 'ease-out' });
  if (how) for (const p of e.querySelectorAll('.i path')) drawLine(p, { duration: 450, delay: 80 });
}
/** A line that draws itself from its start to its end. */
function drawLine(p, o) {
  const l = p.getTotalLength();
  p.animate([{ strokeDasharray: `${l} ${l}`, strokeDashoffset: l }, { strokeDasharray: `${l} ${l}`, strokeDashoffset: 0 }], { easing: EASE, fill: 'backwards', ...o });
}
const has = (cls, c) => ` ${cls} `.includes(` ${c} `);

/** Makes `el` end where `panel` begins, or gives it all its room again. Says whether its width changed. */
export function makeRoom(el, panel) {
  const was = parseFloat(el.style.marginRight) || 0;
  // The panel slides in, so its place is read without that movement.
  const next = panel && !sheet.matches ? Math.max(0, Math.ceil(el.getBoundingClientRect().right + was - panel.offsetLeft + GAP)) : 0;
  if (next !== was) el.style.marginRight = next ? `${next}px` : '';
  return next !== was;
}
/** Where the panel comes from below, moves the page until what ends at `low` is above it. */
export function liftAbove(panel, low) {
  if (!sheet.matches) return;
  // The panel grows with what it shows, so its largest height counts.
  const free = innerHeight - parseFloat(getComputedStyle(panel).maxHeight) - 2 * GAP;
  if (low > free) scrollBy({ top: low - free, behavior: still.matches ? 'auto' : 'smooth' });
}

/** A tree inside `el`, which scrolls and follows `at`. */
export function createTree(el) {
  const nodes = new Map();
  const edges = new Map();
  let links = [];
  let fresh = true;
  let raf = 0;
  let last = 0;
  let follow = null;
  let first = true; // nothing was drawn yet
  let shown = [[]]; // what was drawn last
  let top = 0; // where the tree scrolls to
  let cleared = null; // the box that was last moved above the panel
  let lit = new Set(); // the lines from the agent to the box under the pointer
  el.innerHTML = '<svg class="edges" aria-hidden="true"></svg>';
  const svg = el.firstChild;

  /** Moves every box towards its place; runs only while something moves. */
  function frame(t) {
    const k = still.matches || fresh ? 1 : 1 - Math.exp(-Math.min(0.05, (t - last) / 1000) * 11);
    last = t;
    let moving = false;
    for (const n of nodes.values()) {
      let changed = n.dirty;
      for (const a of 'xywh') {
        const d = n.to[a] - n.cur[a];
        if (!d) continue;
        if (k === 1 || Math.abs(d) <= 0.3) n.cur[a] = n.to[a]; else { n.cur[a] += d * k; moving = true; }
        changed = true;
      }
      if (!changed) continue;
      n.dirty = false;
      n.el.style.transform = `translate(${n.cur.x}px,${n.cur.y}px)`;
      n.el.style.width = `${n.cur.w}px`;
      n.el.style.height = `${n.cur.h}px`;
    }
    const seen = new Set();
    for (const [a, b, kind, down] of links) {
      const id = `${a}>${b}`;
      seen.add(id);
      let e = edges.get(id);
      const born = !e;
      if (born) { e = document.createElementNS(SVG, 'path'); edges.set(id, e); }
      e.setAttribute('d', path(nodes.get(a).cur, nodes.get(b).cur, kind === 'next' ? 'next' : down));
      if (e._kind !== kind) { e._kind = kind; e.setAttribute('class', `edge ${kind} ${lit.has(id) ? 'lit' : ''}`); }
      // The line to what runs lies on top of the others.
      if (!e.parentNode) { if (kind === 'live') svg.append(e); else svg.prepend(e); }
      if (born && first && kind !== 'live' && !calm()) drawLine(e, { duration: 420, delay: nodes.get(a).to.depth * STAGGER + 60 });
    }
    for (const [id, e] of edges) if (!seen.has(id)) { e.remove(); edges.delete(id); }
    fresh = first = false;
    raf = moving ? requestAnimationFrame(frame) : 0;
  }

  /** A box that is gone fades out on its way to the one that stands for it now, or where it is. */
  function leave(n, want, L) {
    const e = n.el;
    if (fresh || calm()) { e.remove(); return; }
    delete e.dataset.id;
    e.inert = true;
    e.style.animation = 'none';
    el.append(e);
    const to = want.get(L.find((l) => l[0] === n.up && has(want.get(l[1]).cls, 'fold'))?.[1]) ?? n.cur;
    const ms = to === n.cur ? 90 : 200; // what comes in its place must not be read through it
    e.animate([{ opacity: 1 }, { opacity: 0, transform: `translate(${to.x}px,${to.y}px)` }], { duration: ms, easing: 'ease-in', fill: 'forwards' });
    setTimeout(() => e.remove(), ms);
  }
  /** Where a new box starts: at the edge of the one it belongs to, so the line to it grows with it. */
  function birth(w, link) {
    const a = link && nodes.get(link[0])?.cur;
    if (fresh || !a) return { x: w.x, y: fresh ? w.y : w.y - 12, w: w.w, h: w.h };
    if (link[3]) return { x: w.x, y: Math.max(w.y - 70, a.y + a.h - w.h), w: w.w, h: w.h };
    return { x: a.x + a.w - 16, y: w.y - clamp(w.y - a.y - port(a) + port(w), -70, 70), w: w.w * 0.55, h: w.h };
  }

  function draw(roots, at = null) {
    if (!el.clientWidth) return;
    shown = [roots, at];
    const { want, links: L, H } = layout(roots, el.clientWidth);
    svg.style.height = `${H}px`;
    for (const [id, n] of nodes) {
      if (want.get(id)?.tag === n.to.tag) continue;
      nodes.delete(id);
      if (want.has(id)) n.el.remove(); else leave(n, want, L);
    }
    for (const [id, w] of want) {
      let n = nodes.get(id);
      if (!n) {
        const e = document.createElement(w.tag);
        if (w.tag === 'button') e.type = 'button';
        e.dataset.id = id;
        el.append(e);
        const link = L.find((l) => l[1] === id);
        // The first time, the tree comes in from the agent to the step that runs.
        if (first) e.style.animationDelay = `${w.depth * STAGGER}ms`;
        n = { el: e, dirty: true, up: link?.[0], cur: birth(w, link) };
        nodes.set(id, n);
      }
      const ended = n.to && !fresh && !calm() && has(n.cls, 'run') && !has(w.cls, 'run');
      const said = n.to && !calm() && n.to.say !== w.say;
      if (n.cls !== w.cls) { n.el.className = `tn ${w.cls}`; n.cls = w.cls; }
      morph(n.el, w.html);
      if (ended) settle(n.el, ['bad', 'ok'].find((c) => has(w.cls, c)) ?? (has(w.cls, 'your_turn') ? 'ok' : ''));
      if (said) n.el.querySelector('.now')?.animate([{ opacity: 0, transform: 'translateY(9px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE });
      if (n.tip !== w.tip) { n.tip = w.tip; if (w.tip) n.el.dataset.tip = w.tip; else delete n.el.dataset.tip; }
      n.to = w;
    }
    // The keyboard walks through the tree from top to bottom. Only a box out of order moves: moving one restarts its animation.
    let before = svg;
    for (const id of want.keys()) {
      const e = nodes.get(id).el;
      if (before.nextSibling !== e) before.after(e);
      before = e;
    }
    links = L;
    const goal = want.get(at);
    top = el.scrollTop;
    if (goal && (follow !== at || fresh)) {
      follow = at;
      if (fresh || goal.y < el.scrollTop + 20 || goal.y + goal.h > el.scrollTop + el.clientHeight - 60) {
        top = clamp(goal.y - el.clientHeight * 0.4, 0, Math.max(0, H - el.clientHeight));
        el.scrollTo({ top, behavior: fresh || still.matches ? 'auto' : 'smooth' });
      }
    }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }
  /** Makes room for `panel` beside the tree, and keeps the picked box above it where the panel comes from below. Without a panel the tree has all the room again. */
  function clear(panel) {
    if (makeRoom(el, panel)) {
      follow = null; // the picked box may have moved out of view
      draw(...shown);
    }
    if (!panel || !sheet.matches) { cleared = null; return; }
    if (cleared === follow || !nodes.has(follow)) return;
    cleared = follow;
    const b = nodes.get(follow).to;
    liftAbove(panel, el.getBoundingClientRect().top + b.y - top + b.h);
  }
  /** Pointing at a box shows what it belongs to, up to the agent. */
  function light(id) {
    const next = new Set();
    for (let at = id, l; (l = links.find((x) => x[1] === at && x[2] !== 'next')); at = l[0]) next.add(`${l[0]}>${l[1]}`);
    if (next.size === lit.size && [...next].every((k) => lit.has(k))) return;
    lit = next;
    for (const [k, e] of edges) {
      e.classList.toggle('lit', lit.has(k));
      if (lit.has(k) && e._kind !== 'live') svg.append(e);
    }
  }
  for (const type of ['pointerover', 'focusin']) el.addEventListener(type, (e) => light(e.target.closest('.tn')?.dataset.id));
  for (const type of ['pointerleave', 'focusout']) el.addEventListener(type, () => light(null));
  el.addEventListener('click', (e) => {
    if (e.target.closest('a,[data-aside],[data-copy]')) return;
    nodes.get(e.target.closest('.tn')?.dataset.id)?.to.on?.();
  });
  return { draw, clear, stop: () => cancelAnimationFrame(raf), jump: () => { fresh = true; follow = null; } };
}

/** The tree of one session: every prompt, and the work of the one in view. o as `where` in session.js gives it. */
export function createFlow(el, on) {
  const tree = createTree(el);
  const opened = new Set();
  let shown = null;
  const toggle = (id) => { if (!opened.delete(id)) opened.add(id); draw(shown); };
  function draw(o) {
    shown = o;
    const { S, T, at } = o;
    const unit = o.sel?.[0] === 'a' ? null : S.units.get(o.sel);
    const chosen = o.sel?.[0] === 'a' ? Number(o.sel.slice(1)) : unit ? S.prompts.findIndex((p) => p.seq === (unit.host ?? unit).seq) : o.pin ?? at;
    const foc = Math.max(0, Math.min(at, chosen));
    const goal = { id: `p${foc}` };
    const roots = S.prompts.slice(0, at + 1).map((p, r) => {
      const chain = p.chapters.filter((c) => c.t <= T);
      const steps = chain.flatMap((c) => c.steps).filter((x) => x.t <= T);
      const over = r < at || o.over;
      const checks = [...checksOf(steps, T).values()];
      const bad = checks.some((x) => x.result === 'failed');
      const files = new Set(steps.filter((x) => changesOf(x).length).flatMap((x) => changesOf(x).map((f) => f.path))).size;
      const facts = [steps.length ? plural(steps.length, 'step') : '', files ? plural(files, 'file') : '', bad ? '<em>check failed</em>' : ''].filter(Boolean).join(', ');
      const n = box(`p${r}`, facts ? (r === foc ? 92 : 62) : (w) => (r === foc && wide(p.text) > w - 62 ? 78 : 40), `<b class="no">${p.seq || ''}</b><span class="tx"><strong>${esc(p.text)}</strong>${facts ? `<small>${facts}</small>` : ''}</span>`, {
        cls: `prompt ${r === foc ? 'on' : ''} ${over ? '' : 'run'} ${bad ? 'bad' : ''}`, tip: p.text, after: true, on: () => on.pick(`p${r}`, null),
      });
      if (r !== foc) return n;
      const busy = !over;
      const same = { id: '', T, live: o.live, busy, wait: o.wait === 'your_turn' ? null : o.wait, ask: o.ask, sel: o.sel, step: o.step, file: o.file, phases: 12, steps: 14, opened, pick: on.pick, toggle };
      n.kids = promptKids(p, same);
      const plan = S.plan && S.plan.at >= p.t && S.plan.at <= T && !(S.prompts[r + 1]?.t <= S.plan.at) ? S.plan : null;
      n.under = [...planBox(plan, same), ...findings(p, same)];
      if (over && p.answer && p.answer.at <= T) n.kids.push(box(`a${r}`, 92, `<span class="tx"><small>Answer</small><strong>${esc(gist(p.answer.text))}</strong></span>`, { cls: `answerb ${o.sel === `a${r}` ? 'sel' : ''}`, on: () => on.pick(`a${r}`, null) }));
      n.room = 10;
      const last = chain.at(-1);
      goal.id = o.step ? o.step.key : unit ? (unit.host ?? unit).id : busy && last ? (last.steps.findLast((x) => x.t <= T)?.key ?? last.id) : n.kids.at(-1)?.id ?? n.id;
      return n;
    });
    tree.draw(roots, goal.id);
  }
  return { draw, clear: tree.clear, stop: tree.stop, jump: tree.jump };
}
