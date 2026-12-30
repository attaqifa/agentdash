/** The panel beside the flow: the steps of a chapter in plain words, and what one of them did. */
import { $, api, clamp, dur, esc, fail, hhmm, lines, put, sessionPath } from './lib.js';
import { icon, kindClass, plain } from './chapters.js';

const cache = new Map();
/** A step with a result never changes, so it is read from the log once. */
async function detail(id, x) {
  const k = `${id}|${x.key}`;
  if (cache.has(k)) return cache.get(k);
  const d = await api(sessionPath(id, `/steps/${encodeURIComponent(x.key)}`));
  if (x.endMs !== null) { if (cache.size > 300) cache.clear(); cache.set(k, d); }
  return d;
}

/** Just enough Markdown for an agent's answer. Input is escaped first. */
export function answerHtml(text) {
  const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^\s*](?:[^*]*[^\s*])?)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  let out = '';
  let block = '';
  let code = false;
  const enter = (k) => { if (block !== k) { out += (block ? `</${block}>` : '') + (k ? `<${k}>` : ''); block = k; } };
  for (const l of text.split('\n')) {
    if (/^\s*```/.test(l)) { enter(''); code = !code; out += code ? '<pre>' : '</pre>'; continue; }
    if (code) { out += `${esc(l)}\n`; continue; }
    if (/^\s*\|/.test(l)) {
      if (/^[\s|:-]+$/.test(l)) continue;
      enter('table');
      out += `<tr>${l.trim().replace(/^\||\|$/g, '').split('|').map((c) => `<td>${inline(c.trim())}</td>`).join('')}</tr>`;
      continue;
    }
    const item = l.match(/^\s*(?:[-*]|(\d{1,4})\.)\s+(.*)/);
    if (item) { enter(item[1] ? 'ol' : 'ul'); out += `<li${item[1] ? ` value="${item[1]}"` : ''}>${inline(item[2])}</li>`; continue; }
    enter('');
    if (!l.trim()) continue;
    const h = l.match(/^#+\s+(.*)/);
    out += h ? `<h3>${inline(h[1])}</h3>` : `<p>${inline(l)}</p>`;
  }
  enter('');
  return out + (code ? '</pre>' : '');
}

const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const lineHtml = (l, diff) => `<span class="${diff ? { '+': 'a', '-': 'r', '@': 'g' }[l[0]] ?? '' : ''}">${esc(l) || ' '}</span>`;
function bodyHtml(x, d) {
  if (d.diffs.length) {
    const many = d.diffs.length > 1;
    return d.diffs.map((f) => `${many ? `<p>${esc(f.path)}</p>` : ''}${f.lines.map((l) => lineHtml(l, true)).join('')}${f.cut ? '<p>Only the first 600 lines are shown.</p>' : ''}`).join('');
  }
  if (d.sourceMissing) return '<p>The log of this step is gone, so its output cannot be shown.</p>';
  if (d.output) return strip(d.output.text).split('\n').map((l) => lineHtml(l, false)).join('');
  return `<p>${x.running ? 'Waiting for the result' : 'This step left no output.'}</p>`;
}

/**
 * Shows step `x` of the session `id`. `list` holds the steps of its chapter up to the moment `T`, `pool` those the
 * arrows walk through. `held` is true when the user picked it. on: { show(step), back(), same(path) }.
 */
export function showStep(box, id, { x, list, pool, held, T, live, file = null, title, on }) {
  const running = T < x.e;
  const k = pool.indexOf(x);
  const say = x.sub ? '' : x.chapter.say;
  const more = say;
  const check = x.kind === 'check';
  const state = x.wants ? ['wait', `Waiting for your OK for <time data-since="${x.t}">${dur(Date.now() - x.t)}</time>`] : running ? ['run', live ? `Running for <time data-since="${x.t}">${dur(Date.now() - x.t)}</time>` : 'Running']
    : x.result === 'failed' ? ['bad', 'Failed'] : x.result === 'none' ? ['', 'No result'] : [check ? 'ok' : '', check ? 'Passed' : 'Done'];
  const edited = x.kind === 'edit' ? x.files[0]?.path : null;
  box._path = null;
  const sig = `${id}|${x.key}|${list.length}|${x.chapter.id}`;
  const moved = box._step !== `${x.key}|${list.length}`;
  const listTop = $('.steps', box)?.scrollTop ?? 0;
  box._step = `${x.key}|${list.length}`;
  const end = (z) => (z.e > T ? '' : z.linesAdded + z.linesRemoved ? lines(z.linesAdded, z.linesRemoved) : z.result === 'failed' ? 'failed' : z.kind === 'check' && z.result === 'ok' ? 'passed' : '');
  const drawn = put(box, `<div class="hd"><h2>${esc(title ?? (x.sub ? x.sub.title : held ? x.chapter.title : 'Right now'))}</h2>${held ? `<button class="btn" data-k="back" data-do="back">${on.label ?? 'Back to now'}</button>` : ''}${on.bad ? `<button class="sq" data-k="nb" data-do="bad" aria-label="Next failed check" data-tip="Next failed check">${icon('bad')}</button>` : ''}<button class="sq" data-k="pv" data-do="prev" aria-label="Previous step" ${k <= 0 ? 'disabled' : ''}>${icon('prev')}</button><button class="sq" data-k="nx" data-do="next" aria-label="Next step" ${k >= pool.length - 1 ? 'disabled' : ''}>${icon('next')}</button></div>
    ${more ? `<p class="rest">${esc(more)}</p>` : ''}
    <ol class="steps">${list.map((z) => `<li><button data-step="${esc(z.key)}" data-k="s${esc(z.key)}" ${z === x ? 'aria-current="step"' : ''}>${icon(z.e > T && z.kind === 'check' ? 'command' : kindClass(z))}<span>${esc(plain(z))}</span><small>${end(z)}</small></button></li>`).join('')}</ol>
    <div class="what"><p>${esc(plain(x))}</p><span class="res ${state[0]}">${state[1]}</span><small>${hhmm(x.t)}${!running && x.e - x.t > 1000 ? `, took ${dur(x.e - x.t)}` : ''}</small></div>
    ${x.info?.error ? `<p class="err mono">${esc(x.info.error)}</p>` : ''}
    <details class="cmd" ${box._cmd ? 'open' : ''} ${x.command ? '' : 'hidden'}><summary>${x.command ? 'Command' : 'Input'}</summary><pre tabindex="0">${esc(x.command)}</pre></details>
    <pre class="body" tabindex="0">${running && x.kind !== 'edit' ? `<p>${x.wants ? 'It runs after your OK' : 'Waiting for the result'}</p>` : '<p>Reading the log</p>'}</pre>
    ${edited && on.same ? `<button class="btn same" data-k="same" data-do="same" aria-pressed="${file === edited}">${file === edited ? 'Show all phases again' : 'Find every phase that changed this file'}</button>` : ''}`);
  box.onclick = (e) => {
    const s = e.target.closest('[data-step]');
    const b = e.target.closest('[data-do]')?.dataset.do;
    if (s) on.show(pool.find((z) => z.key === s.dataset.step) ?? list.find((z) => z.key === s.dataset.step));
    else if (b === 'back') on.back();
    else if (b === 'bad') on.bad();
    else if (b === 'prev') on.show(pool[k - 1]);
    else if (b === 'next') on.show(pool[k + 1]);
    else if (b === 'same') on.same(file === edited ? null : edited);
  };
  if (!drawn) return;
  const steps = $('.steps', box);
  const cur = $('[aria-current]', steps);
  steps.scrollTop = moved && cur ? clamp(cur.offsetTop - steps.offsetTop - steps.clientHeight / 2 + 16, 0, 1e6) : listTop;
  $('details', box)?.addEventListener('toggle', (e) => { box._cmd = e.target.open; });
  if (running && x.kind !== 'edit') return;
  box._sig = sig;
  const read = () => detail(id, x).then((d) => {
    if (box._sig !== sig) return;
    put($('.body', box), bodyHtml(x, d));
    if (d.input && !d.diffs.length) { $('.cmd', box).hidden = false; $('.cmd pre', box).textContent = d.input.text; }
  })
    .catch((e) => { if (box._sig === sig) fail($('.body', box), 'This step could not be read.', e, read); });
  void read();
}

/** Every change to one file in this session, oldest first. `n` changes when there are more of them. on: { show(key), back }. */
export function showFile(box, id, path, { n, script, on }) {
  const sig = `${id}|${path}|${n}`;
  box._step = null;
  box.onclick = (e) => { const b = e.target.closest('[data-go]'); if (b) on.show(b.dataset.go); };
  if (box._sig === sig) return;
  const same = box._path === path;
  box._sig = sig;
  box._path = path;
  const head = `<div class="hd"><h2 class="mono">${esc(path.split(/[\\/]/).pop())}</h2></div><p class="meta path">${esc(path)}</p>`;
  if (!same) put(box, `${head}<p class="empty">Reading the changes</p>`);
  return api(sessionPath(id, `/edits?path=${encodeURIComponent(path)}`)).then((r) => {
    if (box._sig !== sig) return;
    const old = $('.diffs', box)?.scrollTop ?? 0;
    const list = r.edits.map((d) => `<section><button class="when" data-go="${esc(d.key)}">${d.at ? hhmm(d.at) : ''}<span>Show this step</span></button><pre class="body">${d.diff.lines.map((l) => lineHtml(l, true)).join('') || '<p>No lines were recorded.</p>'}${d.diff.cut ? '<p>Only the first 600 lines are shown.</p>' : ''}</pre></section>`).join('');
    put(box, `${head}${list ? `<div class="diffs" tabindex="0">${r.total > r.edits.length ? `<p class="meta">The newest ${r.edits.length} of ${r.total} changes.</p>` : ''}${list}</div>` : `<p class="empty">${r.sourceMissing ? 'The log of this session is gone, so its changes cannot be shown.' : script ? 'A command changed this file, and commands leave no record of the lines.' : 'This file was only read.'}</p>`}`);
    if (same && $('.diffs', box)) $('.diffs', box).scrollTop = old;
  }).catch((e) => { if (box._sig !== sig) return; box._sig = null; put(box, `${head}<p class="trouble"></p>`); fail($('.trouble', box), 'The changes could not be read.', e, () => showFile(box, id, path, { n, script, on })); });
}

/** Shows an agent's answer. `n` is the number of the prompt it answers. */
export function showAnswer(box, n, text, { label, back }) {
  box._sig = box._step = box._path = null;
  put(box, `<div class="hd"><h2>${n ? `Answer to prompt ${n}` : 'Answer'}</h2><button class="btn" data-k="back" data-do="back">${label}</button></div><div class="answer" tabindex="0">${answerHtml(text)}</div>`);
  box.onclick = (e) => { if (e.target.closest('[data-do]')) back(); };
}
