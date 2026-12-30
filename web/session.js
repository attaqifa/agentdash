/** One session: its workflow, live or at any earlier moment, with the evidence beside it and the details below. */
import { $, $$, api, big, clamp, copy, day, dur, esc, fail, gauge, hhmm, lines, mark, markSeen, modelName, NAME, plural, projectName, put, rateNote, resting, appOf, resumeCommand, resumeName, saved, sessionPath, titleOf, usd, well, whereOf } from './lib.js';
import { barHeight, changesOf, checksIn, checksOf, checkWord, doing, icon, kindClass, legend, plain, prepare, sum } from './chapters.js';
import { showAnswer, showFile, showStep } from './evidence.js';
import { createFlow, liftAbove, makeRoom } from './flow.js';
import { drawRail } from './rail.js';
import { talkHtml } from './talk.js';
import { namePage, watchNeeds } from './app.js';
import { asked } from './live.js';

const BUSY = ['running', 'permission', 'input'];
const OPEN = [...BUSY, 'your_turn', 'idle'];
const VIEWS = [['talk', 'Conversation'], ['tree', 'Steps'], ['files', 'Changes'], ['commands', 'Commands']];
/** Quiet time on the timeline is drawn this long at most: inside a prompt, and between two prompts. */
const QUIET = 60_000;
const BETWEEN = 40_000;
/** During a replay the words change at most this often, so they can be read. */
const CALM = 1200;

/** Maps real time to a line without the long pauses. */
function scale(S, end) {
  const times = [...S.prompts.flatMap((p) => [p.t, p.e]), ...S.main.flatMap((x) => [x.t, x.e]), end].filter(Number.isFinite);
  const real = [...new Set(times)].sort((a, b) => a - b).filter((t) => t <= end);
  const line = [0];
  let i = 0;
  for (let k = 1; k < real.length; k++) {
    while (S.prompts[i + 1] && S.prompts[i + 1].t <= real[k - 1]) i++;
    const pause = S.prompts[i + 1] && real[k - 1] >= S.prompts[i].e;
    line.push(line[k - 1] + Math.min(real[k] - real[k - 1], pause ? BETWEEN : QUIET));
  }
  const map = (from, to, v) => {
    if (v <= from[0]) return to[0];
    if (v >= from.at(-1)) return to.at(-1);
    let a = 0;
    let b = from.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (from[m] <= v) a = m; else b = m; }
    return to[a] + ((v - from[a]) / (from[b] - from[a] || 1)) * (to[b] - to[a]);
  };
  return { len: Math.max(1, line.at(-1)), x: (t) => map(real, line, t), t: (x) => map(line, real, x) };
}

export function sessionScreen(el, { arg: id }) {
  let s = null; // the session
  let S = null; // its flow, prepared for drawing
  let axis = null;
  let messages = null;
  let unread = null; // why the conversation could not be read
  let flow = null;
  let alive = true;
  let V = null; // the moment on screen; null follows the session
  let X = 0; // the same moment on the timeline
  let end = 0;
  let sel = null; // a chapter, subagent or answer
  let step = null; // the key of a step
  let pin = null; // a prompt that is held open
  let file = null;
  let view = 'talk';
  let landed = false; // the conversation was scrolled to its last prompt
  let path = null; // the file in the changes view
  const openWork = new Map(); // groups of steps in the conversation that the user opened (true) or closed (false)
  let play = 0;
  let speed = 30;
  let calmAt = 0;
  let flowKey = '';
  let cleared = null; // the step whose row was last kept clear of the panel
  let bottom = true; // the conversation follows its newest message

  el.innerHTML = '<p class="empty">Reading the session</p>';
  const shell = () => {
    el.innerHTML = `<div class="shead"><div><h1></h1><p class="meta"></p></div><div class="acts2"></div></div><p class="trouble" id="fail" hidden></p><p class="vh" id="heard" role="status"></p>
      <div class="wf ${s.harness}"><section class="doing"><h2 id="say"></h2><p id="facts"></p></section>
      <div class="viewbar"><div class="seg" id="views" role="group" aria-label="View">${VIEWS.map(([k, n]) => `<button data-view="${k}">${n}</button>`).join('')}</div><button class="btn" id="nextfail" hidden>${icon('bad')}Next failed check</button></div>
      <div class="split"><section class="tree wflow" id="flow" aria-label="Steps of the work"></section><section class="pane" id="pane" tabindex="0" hidden></section><section class="ev" id="ev" aria-label="Details"></section></div>
      <section class="player"><div class="tlbar"><button class="btn" id="play"></button><div class="seg" id="speed" role="group" aria-label="Replay speed" hidden>${[10, 30, 120].map((n) => `<button data-s="${n}" aria-pressed="${n === speed}">${n}x</button>`).join('')}</div><button class="btn" id="live" hidden></button><h2 id="clock"></h2><div class="wkey">${legend(true)}</div></div>
      <div class="strip"><svg aria-hidden="true"></svg><input type="range" id="seek" min="0" step="any" aria-label="Moment in the session"></div></section></div>
      <section class="about" id="nums"></section>`;
    press();
    flow = createFlow($('#flow', el), {
      word: plain,
      pick: (n, x) => {
        stop();
        if (n?.[0] === 'p') { const r = Number(n.slice(1)); follow(); pin = r === where().at ? null : r; } else {
          sel = sel === n && !x && !step ? null : n;
          step = x?.key ?? null;
          pin = null;
        }
        draw(true);
      },
    });
  };
  const press = () => {
    for (const b of $$('#views button', el)) b.setAttribute('aria-pressed', b.dataset.view === view);
    $('#flow', el).hidden = view !== 'tree';
    $('#pane', el).hidden = view === 'tree';
    $('#pane', el).className = `pane ${view}`;
    $('.split', el).classList.toggle('diff', view === 'files');
  };
  /** What was chosen last is where the next session opens, apart for sessions at work and sessions at rest. */
  const home = () => `view.${BUSY.includes(kind()) ? 'work' : 'rest'}`;
  function turn(v, chosen) {
    if (view === v) return;
    view = v;
    if (chosen) saved.set(home(), v);
    press();
    flow.jump();
    bottom = true;
    $('#pane', el).scrollTop = 0;
    if (v === 'files') { sel = step = null; }
    draw(true);
    if (v === 'talk') void talk();
  }
  const kind = () => s.status?.kind ?? 'ended';
  const question = () => asked(S.main, s.status?.detail);
  const isOpen = () => OPEN.includes(kind());
  const follow = () => { sel = step = pin = file = null; };
  const T = () => V ?? end;

  /** Where the session is at the moment on screen. */
  function where() {
    const t = T();
    const at = Math.max(0, S.prompts.findLastIndex((p) => p.t <= t));
    const p = S.prompts[at];
    const last = S.main.findLast((x) => x.t <= t);
    const live = V === null;
    const over = !p || t >= p.e;
    const wait = live && ['permission', 'input', 'your_turn'].includes(kind()) && !resting(s) ? kind() : null;
    return { t, at, p, last, over, wait, live, busy: !!last && t < last.e };
  }

  function head() {
    if (put($('.shead h1', el), `${mark(s.harness)}${esc(titleOf(s))}`)) namePage(titleOf(s));
    put($('.shead .meta', el), `${esc(projectName(s.project))}${s.branch && s.branch !== 'HEAD' ? ` on <span class="mono">${esc(s.branch)}</span>` : ''}, ${esc(whereOf(s))}, ${esc(modelName(s.model))}. ${s.startMs ? `Started ${day(s.startMs)} ${hhmm(s.startMs)}.` : ''}${s.forkedFrom ? ` <a href="#/s/${encodeURIComponent(s.forkedFrom)}">Forked from another session</a>; it starts with a copy of that history.` : ''}`);
    put($('.shead .acts2', el), `${isOpen() ? '' : `<button class="btn" data-copy="${esc(resumeCommand(s))}" data-tip="${esc(resumeCommand(s))}">${resumeName(s)}</button>`}${s.cwd ? `<button class="btn" data-copy="${esc(s.cwd)}" data-tip="${esc(s.cwd)}">Copy folder</button>` : ''}`);
  }

  /** What happens at the moment on screen, in one sentence and a few counted facts. */
  function words(w) {
    const who = NAME[s.harness];
    const since = (t) => (w.live ? `<time data-since="${t}">${dur(Date.now() - t)}</time>` : dur(w.t - t));
    const calm = w.live && isOpen() && !BUSY.includes(kind()) && !w.wait;
    // Nobody works here, so the numbers are about the session and not about its last prompt.
    const whole = w.live && (calm || !isOpen());
    let say;
    if (!w.p) say = 'Nothing has happened yet';
    else if (w.live && kind() === 'permission') say = `${who} ${s.status.detail ? `wants to run <code>${esc(s.status.detail)}</code>` : 'needs your OK'}`;
    else if (w.live && kind() === 'input') say = `${who} ${question() ? `asks: ${esc(question())}` : 'has a question for you'}`;
    else if (w.wait) say = 'The answer is ready';
    else if (calm) say = `Quiet for ${since(s.status.sinceMs)}`;
    else if (!w.live && w.over && w.at < S.prompts.length - 1) say = 'Waiting for your next prompt';
    else if (whole || w.over) say = kind() === 'crashed' ? 'Session stopped unexpectedly' : 'Session ended';
    else if (!w.last || w.last.promptSeq !== w.p.seq) say = `${who} is starting on prompt ${w.p.seq}`;
    // A replay that stops at a failed check is about that check.
    else if (!w.live && !w.busy && w.last.kind === 'check' && w.last.result === 'failed') say = checkWord(w.last);
    else say = `${who} ${w.busy ? doing(w.last) : 'is thinking'}`;
    put($('#say', el), say);
    const blocked = w.wait === 'permission' || w.wait === 'input';
    put($('#heard', el), blocked ? esc(`${$('#say', el).textContent}. Answer it in ${appOf(s)}.`) : '');
    const steps = whole ? S.main : S.main.filter((x) => x.promptSeq === w.p?.seq && x.t <= w.t);
    const changed = new Set(steps.flatMap((x) => changesOf(x).map((f) => f.path))).size;
    const checks = checksOf(steps, w.t);
    const failing = [...checks.values()].find((x) => x.result === 'failed');
    const facts = [];
    if (blocked) facts.push(['', `Answer it in ${appOf(s)}`]);
    if (whole) facts.push(['', plural(S.prompts.filter((p) => p.seq).length, 'prompt')]);
    else if (w.live && isOpen() && kind() !== 'running') facts.push(['', blocked ? `Waiting ${since(s.status.sinceMs)}` : `${since(s.status.sinceMs)} ago`]);
    else if (w.over && w.p) facts.push(['', `${since(w.p.e)} since the last answer`]);
    else if (w.p) facts.push(['', `${since(w.p.t)} on prompt ${w.p.seq}`]);
    if (steps.length) facts.push(['', plural(steps.length, 'step')]);
    if (changed) facts.push(['edit', `${plural(changed, 'file')} changed`]);
    if (failing) facts.push(['bad', checkWord(failing)]);
    else if (checks.size) facts.push(['check', checks.size > 1 ? 'Last checks passed' : checkWord([...checks.values()][0])]);
    put($('#facts', el), facts.map(([k, text]) => `<span class="${k}">${k ? icon(k) : ''}${text}</span>`).join(''));
    $('.doing', el).className = `doing ${w.wait && w.wait !== 'your_turn' ? 'need' : ''} ${whole ? 'calm' : ''}`;
  }

  /** The panel beside the flow: the answer, or the step that runs or was picked. */
  function side(w) {
    const box = $('#ev', el);
    // Beside the list of files it has its own place; elsewhere it slides in from the right.
    const cls = view === 'files' ? 'ev' : `side-p ev ${s.harness}`;
    if (box.className !== cls) box.className = cls;
    box.hidden = view !== 'files' && !sel && !step;
    if (box.hidden) { box._sig = box._step = null; put(box, ''); return; }
    if (view === 'files') {
      const f = files(w).get(path);
      if (!f) { box._sig = null; box.onclick = null; put(box, '<p class="empty">No file was changed or read yet.</p>'); return; }
      showFile(box, id, path, { n: f.ended, script: f.script, on: { show: (key) => { turn('tree'); show(S.byKey.get(key)); } } });
      return;
    }
    const answer = sel?.[0] === 'a' ? Number(sel.slice(1)) : -1;
    if (S.prompts[answer]?.answer) {
      const p = S.prompts[answer];
      showAnswer(box, p.seq, p.answer.text, {
        label: 'Close',
        back: () => { follow(); draw(true); },
      });
      return;
    }
    const unit = S.units.get(sel);
    const x = (step && S.byKey.get(step)) || (unit ? unit.steps : S.main).findLast((z) => z.t <= w.t);
    if (!x?.chapter) { box.onclick = null; put(box, '<h2>Nothing has run yet</h2><p class="rest">Steps appear here as soon as the agent uses a tool.</p>'); return; }
    const list = (x.sub ?? x.chapter).steps.filter((z) => z.t <= w.t);
    showStep(box, id, {
      x, list, pool: x.sub ? list : S.main.filter((z) => z.t <= w.t), held: !!(sel || step), T: w.t, live: w.live, file,
      on: {
        label: 'Close',
        bad: S.main.some((z) => z.kind === 'check' && z.result === 'failed') ? nextFailure : null,
        show,
        back: () => { follow(); draw(true); },
        same: view === 'tree' ? (p) => { file = p; sel = x.chapter.id; step = x.key; draw(true); } : null,
      },
    });
  }
  function show(x) {
    if (!x?.chapter) return;
    stop();
    step = x.key;
    sel = (x.sub ?? x.chapter).id;
    pin = null;
    draw(true);
  }

  /** The timeline: every step of the session, with its quiet time left out. */
  function sky() {
    const svg = $('.strip svg', el);
    const W = svg.clientWidth;
    if (!W) return;
    const B = 56;
    const px = (t) => (axis.x(Math.min(t, end)) / axis.len) * W;
    let h = '';
    let free = -99;
    S.prompts.forEach((p, i) => {
      const next = S.prompts[i + 1];
      const a = px(p.t);
      if (next && next.t - p.e > 5000) h += `<rect x="${px(p.e)}" y="17" width="${Math.max(1, px(next.t) - px(p.e))}" height="${B - 17}" fill="var(--land)"/>`;
      h += `<path d="M${a} 6V${B}" stroke="var(--line)"/>`;
      if (p.seq && a - free > 24 && a < W - 14) { free = a; h += `<text x="${a + 4}" y="13">${p.seq}</text>`; }
    });
    h += S.main.map((x) => {
      const k = barHeight(x) * 0.9;
      const a = px(x.t);
      const bad = kindClass(x) === 'bad';
      const at = `x="${a.toFixed(1)}" width="${Math.max(1.2, px(x.e) - a - 0.5).toFixed(1)}"`;
      // A failed check is broken in the middle, so it differs from a pass in more than its colour.
      if (bad) return `<rect class="bar k-bad" ${at} y="${B - k}" height="${k * 0.36}"/><rect class="bar k-bad" ${at} y="${B - k * 0.36}" height="${k * 0.36}"/>`;
      return `<rect class="bar k-${kindClass(x)}" x="${a.toFixed(1)}" y="${B - k}" width="${Math.max(1.2, px(x.e) - a - 0.5).toFixed(1)}" height="${k}"/>`;
    }).join('');
    free = -99;
    let was = '';
    for (const p of S.prompts) {
      const a = px(p.t);
      if (a - free < 120 || a > W - 96) continue;
      free = a;
      const d = new Date(p.t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      h += `<text x="${a}" y="${B + 17}">${d === was ? '' : `${d}, `}${hhmm(p.t)}</text>`;
      was = d;
    }
    put(svg, `${h}<path d="M0 ${B}H${W}" stroke="var(--line)"/><rect id="fade" y="0" width="${W}" height="${B}" fill="var(--page)" opacity=".62"/><g id="hand"><path d="M0 0V${B}" stroke="var(--ink)" stroke-width="2"/><circle r="6" cy="${B}" fill="var(--ink)" stroke="var(--page)" stroke-width="2"/></g>`);
  }
  function clock(w) {
    const x = V === null ? axis.len : X;
    const at = (x / axis.len) * $('.strip', el).clientWidth;
    $('#hand', el)?.setAttribute('transform', `translate(${at},0)`);
    $('#fade', el)?.setAttribute('x', at);
    const seek = $('#seek', el);
    seek.max = axis.len;
    seek.value = x;
    const text = `${day(w.t)} ${hhmm(w.t)}${w.p?.seq ? `, prompt ${w.p.seq} of ${S.prompts.at(-1).seq}` : ''}`;
    seek.setAttribute('aria-valuetext', text);
    put($('#clock', el), V === null ? (S.working ? `Live${w.p?.seq ? `, prompt ${w.p.seq}` : ''}` : 'Timeline') : text);
    put($('#live', el), S.working ? 'Back to live' : 'Back to the end');
    $('#live', el).hidden = V === null;
    $('#speed', el).hidden = V === null;
    put($('#play', el), play ? 'Pause' : 'Replay');
  }

  /** Every file up to the moment on screen, the ones that changed most first. */
  function files(w) {
    const out = new Map();
    for (const x of S.steps) {
      if (x.t > w.t) continue;
      for (const f of x.kind === 'edit' && x.result === 'failed' ? [] : x.files) {
        const e = out.get(f.path) ?? { reads: 0, edits: 0, ended: 0, added: 0, removed: 0, script: true, step: x };
        if (f.op === 'read') e.reads++; else { e.edits++; e.step = x; e.script &&= !!f.script; if (x.endMs !== null && x.e <= w.t) e.ended++; if (x.e <= w.t) { e.added += f.added ?? 0; e.removed += f.removed ?? 0; } }
        out.set(f.path, e);
      }
    }
    return new Map([...out].sort((a, b) => !!b[1].edits - !!a[1].edits || b[1].added + b[1].removed - a[1].added - a[1].removed || b[1].edits - a[1].edits || b[1].reads - a[1].reads));
  }

  /** The conversation, the files or the commands, in place of the steps. */
  function pane(w) {
    if (view === 'tree') return;
    const box = $('#pane', el);
    const old = box.scrollTop;
    let html;
    if (view === 'talk') html = messages ? talkHtml(S, messages, { who: NAME[s.harness], t: w.t, step, open: openWork }) : unread ? '<p class="trouble" id="unread"></p>' : '<p class="empty">Reading the conversation</p>';
    else if (view === 'files') {
      const all = [...files(w)];
      if (!all.some((f) => f[0] === path)) path = all[0]?.[0] ?? null;
      const most = Math.max(1, ...all.map((f) => f[1].added + f[1].removed));
      const item = ([p, f]) => `<button data-file="${esc(p)}" data-k="f${esc(p)}" data-tip="${esc(p)}" ${p === path ? 'aria-current="true"' : ''}><span class="mono">${esc(p.split(/[\\/]/).pop())}</span><small>${f.edits ? (lines(f.added, f.removed) || 'by a command') : `read ${plural(f.reads, 'time')}`}</small><small class="dir">${esc(p.split(/[\\/]/).slice(-4, -1).join('/'))}</small>${f.added + f.removed ? `<u style="width:${Math.max(1, ((f.added + f.removed) / most) * 100)}%"></u>` : ''}</button>`;
      const changed = all.filter((f) => f[1].edits);
      const read = all.filter((f) => !f[1].edits);
      html = `${changed.length ? `<h3>${plural(changed.length, 'file')} changed</h3>${changed.slice(0, 200).map(item).join('')}` : ''}${read.length ? `<h3>${plural(read.length, 'file')} only read</h3>${read.slice(0, 100).map(item).join('')}` : ''}` || '<p class="empty">No files yet.</p>';
    } else {
      html = S.steps.filter((x) => x.t <= w.t && x.command !== null).slice(-300).reverse().map((x) => {
        const run = x.e > w.t;
        return `<button data-go="${esc(x.key)}" data-k="c${esc(x.key)}" ${x.key === step ? 'aria-current="step"' : ''}>${icon(run && x.kind === 'check' ? 'command' : x.kind === 'command' && x.result === 'failed' ? 'bad' : kindClass(x))}<span>${esc(plain(x))}</span><small>${run ? 'running' : x.result === 'failed' ? '<em class="bad">failed</em>, ' : ''}${run ? '' : dur(x.e - x.t)}</small><small class="mono cmd1">${esc(x.command.split('\n')[0])}</small><small>${hhmm(x.t)}</small></button>`;
      }).join('') || '<p class="empty">No commands yet.</p>';
    }
    const drawn = put(box, html);
    if (unread && $('#unread', box)) fail($('#unread', box), 'The conversation could not be read.', unread, talk);
    if (!drawn) return;
    box.scrollTop = view === 'talk' && bottom ? box.scrollHeight : old;
    // A session at rest opens on the last question, so its answer reads from the top.
    if (view === 'talk' && messages && !landed) {
      landed = true;
      const ask = BUSY.includes(kind()) ? null : $$('.say.mine', box).at(-1);
      if (ask) box.scrollTop += ask.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
    }
    if (view === 'talk' && step && !bottom) $('[aria-current]', box)?.scrollIntoView({ block: 'nearest' });
  }

  /** Nothing that was picked lies under the panel: the view beside it makes room. */
  function clear() {
    const ev = $('#ev', el);
    const panel = ev.hidden || view === 'files' ? null : ev;
    if (view === 'tree') { flow.clear(panel); return; }
    const box = $('#pane', el);
    const moved = makeRoom(box, panel);
    if (!moved && cleared === step) return;
    cleared = step;
    const row = step && panel && $('[aria-current]', box);
    if (!row?.checkVisibility()) return;
    row.scrollIntoView({ block: 'nearest' });
    liftAbove(panel, row.getBoundingClientRect().bottom);
  }

  /** The numbers of the session, up to the moment on screen. */
  function about(w) {
    const now = S.steps.filter((x) => x.t <= w.t);
    const done = now.filter((x) => x.e <= w.t);
    const ran = done.flatMap(checksIn).filter((x) => x.family === 'test');
    const bad = ran.filter((x) => x.result === 'failed').length;
    put($('#nums', el), `<h2>${V === null ? 'This session in numbers' : 'Up to this moment'}</h2><dl class="nums"><div><dt>Lines</dt><dd>${lines(sum(done, 'linesAdded'), sum(done, 'linesRemoved')) || 'None'}</dd></div><div><dt>Files changed</dt><dd>${[...files(w).values()].filter((f) => f.edits).length}</dd></div><div><dt>Test runs</dt><dd>${ran.length || 'None'}${bad ? ` <span class="bad small">${bad} failed</span>` : ''}</dd></div><div><dt>Active, in all</dt><dd>${dur(s.activeMs)}</dd></div><div><dt>Tokens, in all</dt><dd>${big(s.tokens)}</dd></div><div><dt data-tip="What these tokens cost at list price. A subscription does not charge this.${rateNote()}">API value, in all</dt><dd>${s.apiValueUsd.value === null ? '<span class="muted small">No price</span>' : usd(s.apiValueUsd.value)}</dd></div>${s.contextFill === null ? '' : `<div class="ctx"><dt>Context used</dt><dd>${Math.round(s.contextFill * 100)}%${gauge(s.contextFill * 100, 80, `How full the context window is now. The line marks 80%.${s.compactions ? `\nCompacted ${plural(s.compactions, 'time')}.` : ''}`)}</dd></div>`}</dl>`);
  }

  function draw(force) {
    if (!alive || !S) return;
    const w = where();
    clock(w);
    const key = [w.last?.key, w.at, w.over, w.wait, sel, step, pin, file, Math.floor(w.t / 2e4)].join();
    if (force || key !== flowKey) {
      flowKey = key;
      if (w.p && view === 'tree') flow.draw({ S, T: w.t, at: w.at, over: w.over, live: w.live, wait: w.wait, ask: w.wait === 'input' ? question() : s.status?.detail, sel, step: S.byKey.get(step) ?? null, pin, file });
    }
    if (play && !force && performance.now() - calmAt < CALM) return;
    calmAt = performance.now();
    words(w);
    pane(w);
    side(w);
    clear();
    about(w);
  }

  let raw = null;
  let changed = [];
  async function load() {
    try {
      const [a, b] = await Promise.all([api(sessionPath(id)), api(sessionPath(id, '/flow'))]);
      if (!alive) return;
      const first = !s;
      s = a;
      raw = b;
      if (first) { const v = saved.get(home(), ''); view = VIEWS.some((x) => x[0] === v) ? v : BUSY.includes(kind()) ? 'tree' : 'talk'; }
      build(first);
      well($('#fail', el));
      if (view === 'talk') void talk();
      // Asking git which files a command changed takes a moment, so the page does not wait for it.
      if (!isOpen()) return;
      const c = await api(sessionPath(id, '/changes')).catch(() => changed);
      if (alive && JSON.stringify(c) !== JSON.stringify(changed)) { changed = c; build(false); }
    } catch (e) {
      if (!alive) return;
      if (!s) put(el, `<div class="pagehead"><h1>This session cannot be shown</h1></div><p class="trouble" id="fail" hidden></p><p><a href="#/sessions">Back to all sessions</a></p>`);
      fail($('#fail', el), s ? 'This session is not up to date.' : 'It could not be loaded.', e, load);
    }
  }
  function build(first) {
    const now = Date.now();
    S = prepare(raw, { harness: s.harness, working: BUSY.includes(kind()), wait: kind(), now, changes: isOpen() ? changed : [] });
    end = S.working ? now : Math.max(0, ...S.prompts.map((p) => p.e), ...S.main.map((x) => x.e));
    axis = scale(S, end);
    if (V !== null) X = axis.x(V);
    // A chapter can get another number when the log is read again; its steps keep theirs.
    if (sel && step && S.byKey.get(step)?.chapter) { const x = S.byKey.get(step); sel = (x.sub ?? x.chapter).id; }
    if (first) shell();
    seen();
    const failed = S.main.filter((x) => x.kind === 'check' && x.result === 'failed').length;
    $('#nextfail', el).hidden = !failed;
    $('#nextfail', el).dataset.tip = `${plural(failed, 'failed check')} in this session`;
    head();
    sky();
    draw(true);
  }
  /** Opening the session is reading its answer. */
  const seen = () => { if (document.visibilityState === 'visible' && markSeen(s)) { drawRail(); watchNeeds(); } };
  const talk = () => api(sessionPath(id, '/messages')).then((m) => { 
    messages = m;
    unread = null;
    if (alive && S) pane(where());
  }).catch((e) => {
    unread = e;
    if (!alive || !S) return;
    if (messages) fail($('#fail', el), 'The newest messages could not be loaded.', e, () => talk().then(() => { if (!unread) well($('#fail', el)); }));
    else pane(where());
  });

  /* ---------- moving through time ---------- */
  function onShow() { if (s) seen(); }
  function seek(x) {
    X = clamp(x, 0, axis.len);
    V = X >= axis.len ? null : axis.t(X);
  }
  function stop() { cancelAnimationFrame(play); play = 0; }
  function toggle() {
    if (play) { stop(); draw(true); return; }
    if (V === null) seek(0);
    follow();
    let was = performance.now();
    const tick = (t) => {
      seek(X + clamp(t - was, 0, 500) * speed);
      was = t;
      play = V === null ? 0 : requestAnimationFrame(tick);
      draw(!play);
    };
    play = requestAnimationFrame(tick);
    draw(true);
  }
  function nextFailure() {
    const all = S.main.filter((x) => x.kind === 'check' && x.result === 'failed');
    if (!all.length) return;
    const from = S.byKey.get(step)?.t ?? (V ?? -1);
    const x = all.find((z) => z.t > from) ?? all[0];
    stop();
    if (view === 'files') turn('tree');
    pin = file = null;
    seek(axis.x(x.e) + 1);
    step = x.key;
    sel = x.chapter.id;
    draw(true);
  }
  function live() { stop(); seek(axis.len); follow(); draw(true); }

  el.addEventListener('input', (e) => { if (e.target.id === 'seek') { stop(); follow(); seek(Number(e.target.value)); draw(); } });
  el.addEventListener('pointermove', (e) => {
    if (e.target.id !== 'seek') return;
    const r = e.target.getBoundingClientRect();
    const t = axis.t(clamp((e.clientX - r.x) / r.width, 0, 1) * axis.len);
    const p = S.prompts.findLast((z) => z.t <= t);
    const x = S.main.findLast((z) => z.t <= t);
    e.target.dataset.tip = `${day(t)} ${hhmm(t)}${p?.seq ? `, prompt ${p.seq}` : ''}\n${p && t >= p.e ? 'Waiting for you' : x && p && x.t >= p.t ? x.chapter.title : 'Starting'}`;
  });
  el.addEventListener('click', (e) => {
    const group = e.target.closest('summary')?.parentElement;
    if (group?.dataset.did) openWork.set(group.dataset.did, !group.open); // the click comes before the change
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.copy) void copy(b.dataset.copy, b);
    else if (b.id === 'play') toggle();
    else if (b.id === 'live') live();
    else if (b.id === 'nextfail') nextFailure();
    else if (b.dataset.s) { speed = Number(b.dataset.s); for (const x of $$('#speed button', el)) x.setAttribute('aria-pressed', x === b); }
    else if (b.dataset.view) turn(b.dataset.view, true);
    else if (b.dataset.file) { path = b.dataset.file; draw(true); }
    else if (b.closest('#pane') && b.dataset.go) { bottom = false; show(S.byKey.get(b.dataset.go)); }
  });
  el.addEventListener('scroll', (e) => { if (e.target.id === 'pane') bottom = e.target.scrollTop + e.target.clientHeight > e.target.scrollHeight - 40; }, true);
  document.addEventListener('visibilitychange', onShow);
  void load();
  // The clock of a running step moves on without a change in the log.
  const every = setInterval(() => { if (S?.working && V === null && !play) { end = Date.now(); axis = scale(S, end); sky(); draw(); } }, 15_000);
  return {
    changed: (ids) => (ids.has(id) || ids.has('*') ? load() : undefined),
    resize: () => { if (S) { sky(); flow.jump(); draw(true); } },
    stop: () => { alive = false; clearInterval(every); document.removeEventListener('visibilitychange', onShow); stop(); flow?.stop(); },
    actions: () => (S ? [
      ...VIEWS.filter((v) => v[0] !== view).map(([k, n]) => ({ label: `Show ${{ tree: 'the steps', talk: 'the conversation', files: 'the changes', commands: 'the commands' }[k]}`, run: () => turn(k, true) })),
      ...(isOpen() && !s.cwd ? [] : [{ label: isOpen() ? 'Copy the folder' : 'Copy the resume command', key: 'C', run: () => $('.shead [data-copy]', el)?.click() }]),
      { label: play ? 'Pause the replay' : 'Replay this session', key: 'Space', run: toggle },
      ...($('#nextfail', el).hidden ? [] : [{ label: 'Go to the next failed check', key: 'F', run: nextFailure }]),
    ] : []),
    key: (e) => {
      if (!S) return;
      const inText = e.target.closest?.('pre,.answer,.pane,.diffs');
      if (e.key === ' ' && !e.target.closest('button,a,summary') && !inText) { e.preventDefault(); toggle(); }
      else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !inText) { e.preventDefault(); if (!sel && !step && view !== 'files') show(where().last); else $(`#ev [data-do=${e.key === 'ArrowRight' ? 'next' : 'prev'}]`, el)?.click(); }
      else if (e.key === 'f') nextFailure();
      else if (e.key === 'Escape') { if (sel || step || pin !== null) { follow(); draw(true); } else if (V !== null) live(); else location.hash = '#/overview'; }
      else if (e.key === 'c') $('.shead [data-copy]', el)?.click();
    },
  };
}
