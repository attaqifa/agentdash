/** Every open terminal at once: who needs you, who works on what, and what happened today. */
import { $, $$, api, base, big, clamp, copy, day, dur, esc, gauge, hhmm, isSeen, lines, mark, markSeen, modelName, NAME, plural, projectName, put, resting, resumeCommand, saved, setAside, tests, titleOf, usd, whereOf } from './lib.js';
import { icon } from './chapters.js';
import { answerHtml, showStep } from './evidence.js';
import { box, createTree, findings, gist, planBox, promptKids } from './flow.js';
import { awake, BUSY, find, flowOf, loadChanges, now, quiet, reading, words } from './live.js';
import { drawRail } from './rail.js';
import { watchNeeds } from './app.js';

const link = (s) => `#/s/${encodeURIComponent(s.id)}`;

export function nowScreen(el) {
  let today = null;
  let lanes = null;
  let hours = Number(saved.get('hours', '12'));
  let fold = false; // the list of ended sessions is open
  let sel = null; // the session in the side panel
  let chapter = null; // the chapter in the side panel
  let step = null; // and its step, when one was picked
  let at = null; // the session the keys j and k are on
  let alive = true;
  const opened = new Set(); // boxes of the tree that the user opened

  el.innerHTML = `<section class="status" id="status"><div><h1 id="say">Looking for open sessions</h1><p class="sub" id="saysub"></p></div><div class="acts"></div></section>
    <div id="alerts"></div>
    <div id="board" class="tree wf"></div><aside class="side-p" id="side" aria-label="Details" hidden></aside><section id="back"></section>
    <section class="lanes"><div class="bar"><div><h2>Today</h2><p id="todayline"></p></div><div class="seg" id="hours" role="group" aria-label="Range">${[6, 12, 24, 72].map((h) => `<button data-h="${h}">${h === 72 ? '3 days' : `${h} hours`}</button>`).join('')}</div></div><div id="lanes"></div></section>
    <section id="ended"></section>`;
  const press = () => { for (const b of $$('#hours button', el)) b.setAttribute('aria-pressed', Number(b.dataset.h) === hours); };
  press();
  const tree = createTree($('#board', el), { grow: true });

  function status() {
    const open = awake();
    const kinds = (k) => open.filter((s) => s.status.kind === k);
    const blocked = [...kinds('permission'), ...kinds('input')];
    const turn = kinds('your_turn').filter((s) => !isSeen(s));
    const run = kinds('running');
    const top = blocked[0];
    $('#status', el).classList.toggle('need', !!top);
    const answers = turn.length ? `<a href="${link(turn[0])}">${turn.length === 1 ? 'An answer is' : `${turn.length} answers are`} ready for you</a>` : '';
    let say;
    let sub;
    let acts = '';
    if (top) {
      const d = top.status.detail;
      say = `${NAME[top.harness]} ${top.status.kind === 'permission' ? (d ? `wants to run <code>${esc(d)}</code>` : 'needs your OK') : (d ? `asks: ${esc(d)}` : 'asks you something')}`;
      sub = `${esc(titleOf(top))}, ${esc(whereOf(top))}. Waiting <time data-since="${top.status.sinceMs}">${dur(Date.now() - top.status.sinceMs)}</time>${blocked.length > 1 ? `, and ${plural(blocked.length - 1, 'more session')} blocked` : ''}.`;
      acts = `<a class="btn main" data-k="open" href="${link(top)}">Show what it did</a><button class="btn" data-k="copy" data-copy="${esc(resumeCommand(top))}">Copy resume command</button>`;
    } else if (run.length) {
      say = `${plural(run.length, 'agent is', 'agents are')} working`;
      sub = answers ? `${answers}.` : 'Nothing needs you right now.';
    } else if (turn.length) {
      say = answers;
      sub = 'No agent is working at the moment.';
    } else {
      say = 'All quiet';
      sub = open.length + quiet().length ? 'No agent is working and nothing needs you.' : reading() ? 'agentdash is reading your logs for the first time. Your sessions appear here as it goes.' : 'Start Claude Code or Codex anywhere on this computer and it shows up here by itself.';
    }
    put($('#say', el), say);
    put($('#saysub', el), sub);
    put($('.acts', el), acts);
  }

  function alerts() {
    const view = now();
    const items = [];
    const calm = new Set(view.sessions.filter(resting).map((s) => s.id));
    // One line for every pair, however many files they share.
    const shared = new Map();
    for (const o of view.overlaps) {
      const ids = o.sessionIds.filter((id) => !calm.has(id));
      if (ids.length < 2) continue;
      const k = `${o.kind}|${ids.join('|')}`;
      shared.set(k, { kind: o.kind, ids, paths: [...(shared.get(k)?.paths ?? []), o.path] });
    }
    for (const o of shared.values()) {
      const who = o.ids.map(find).filter(Boolean).map((s) => `<a href="${link(s)}">${esc(titleOf(s))}</a>`).join(' and ');
      const what = `<code data-tip="${esc(o.paths.join('\n'))}">${o.paths.length > 1 ? plural(o.paths.length, 'file') : esc(base(o.paths[0]))}</code>`;
      items.push(o.kind === 'file' ? `<b>May overwrite each other</b> ${who} both changed ${what}.` : `<b>Same folder</b> ${who} are working in ${what} at the same time.`);
    }
    for (const n of view.needsYou) {
      if (calm.has(n.sessionId)) continue;
      const s = find(n.sessionId);
      const a = s ? `<a href="${link(s)}">${esc(titleOf(s))}</a>` : '';
      if (n.kind === 'crashed') items.push(`<b>Stopped unexpectedly</b> ${a}, ${dur(Date.now() - n.sinceMs)} ago.`);
      if (n.kind === 'repeated_failure') items.push(`<b>Stuck</b> ${a}: <code>${esc(n.detail)}</code> failed three times in a row.`);
      if (n.kind === 'context_high') items.push(`<b>Context almost full</b> ${a} is at ${esc(n.detail)}.`);
      if (n.kind === 'quota_projected') items.push(`<b>Quota</b> ${NAME[n.harness]} reaches its ${n.detail === 'five_hour' ? '5-hour' : 'weekly'} limit before the reset at this pace.`);
    }
    put($('#alerts', el), items.length ? `<ul class="alerts">${items.slice(0, 5).map((i) => `<li>${icon('bad')}<span>${i}</span></li>`).join('')}${items.length > 5 ? `<li class="muted">and ${items.length - 5} more</li>` : ''}</ul>` : '');
  }

  /** One agent as the root of a tree: its phases, the steps of the one that runs, and what came of it so far. */
  function agent(s) {
    const st = s.status;
    const kind = st.kind;
    const S = flowOf(s);
    const p = S.prompts[0];
    const busy = BUSY.includes(kind);
    const mine = s.id === sel;
    const read = isSeen(s) && !mine;
    // Worth a look only when it gets tight; the panel and the session page always have it.
    const full = s.contextFill === null || s.contextFill < 0.7 ? '' : `<span class="${s.contextFill >= 0.8 ? 'bad' : ''}" data-tip="How full the memory of this conversation is. When it is full, the agent sums up what came before and goes on with less detail.">Context ${Math.round(s.contextFill * 100)}% full</span>`;
    const o = {
      id: `${s.id}|`, T: Date.now(), live: true, busy, wait: kind === 'running' ? null : kind, ask: st.detail,
      sel: mine ? chapter : null, step: mine && step ? S.byKey.get(step) ?? null : null, file: null, phases: 4, steps: 5, folded: !busy, opened,
      pick: (c, x) => (mine && chapter === c && (x?.key ?? null) === step ? shut() : pick(s.id, c, x?.key ?? null)),
      toggle: (id) => { if (!opened.delete(id)) opened.add(id); paint(); },
    };
    const kids = p ? promptKids(p, o) : [];
    const own = (k) => ({ ...k, cls: `${k.cls} ${s.harness}`, kids: k.kids.map(own) });
    if (kind === 'your_turn' && s.lastMessage && !read) kids.unshift(box(`${s.id}|answer`, 92, `<span class="tx"><small>Answer</small><strong>${esc(gist(s.lastMessage.text))}</strong></span>`, { cls: 'answerb', on: () => pick(s.id) }));
    const foot = `<small class="ft"><time data-since="${st.sinceMs}">${dur(Date.now() - st.sinceMs)}</time>${full}${busy ? '' : '<button class="lnk" data-aside data-k="aside" data-tip="Moves it to the quiet sessions in the sidebar. It comes back when something happens in it.">Set aside</button>'}</small>`;
    return box(s.id, read ? 96 : 158, `<a class="t" data-k="t" href="${link(s)}">${mark(s.harness)}<span>${esc(titleOf(s))}</span></a><small class="pj">${esc(projectName(s.project))}</small>${read ? '' : `<strong class="now">${words(s)}</strong><p>${esc(p?.text ?? 'No prompt yet')}</p>`}${foot}`, {
      cls: `agent ${s.harness} ${kind} ${busy ? 'run' : ''} ${mine && !chapter ? 'sel' : ''} ${at === s.id ? 'at' : ''}`, kids: kids.map(own), under: p && !read ? [...planBox(S.plan, o), ...findings(p, o)].map(own) : [],
      room: 26, tag: 'div', say: read ? '' : words(s), on: () => (mine && !chapter ? shut() : pick(s.id)),
    });
  }

  /** With nobody at work the page is the way back in: the open sessions, newest first, and where each of them stopped. */
  function back() {
    const list = awake().length ? [] : quiet();
    put($('#back', el), list.length ? `<h2>Pick up where you left off</h2><ul class="backs">${list.slice(0, 6).map((s) => `<li class="${s.harness}"><a href="${link(s)}" data-k="b${esc(s.id)}"><strong>${mark(s.harness)}<span>${esc(titleOf(s))}</span></strong><time data-since="${s.status.sinceMs}">${dur(Date.now() - s.status.sinceMs)}</time><small>${esc(projectName(s.project))}</small>${s.lastMessage ? `<p>${esc(gist(s.lastMessage.text))}</p>` : ''}</a></li>`).join('')}</ul>${list.length > 6 ? `<p class="meta">${plural(list.length - 6, 'more open session')} in the sidebar. <a href="#/sessions">See all sessions</a></p>` : ''}` : '');
  }

  function ended() {
    const list = now().ended;
    const more = list.length - 8;
    put($('#ended', el), list.length ? `<details ${fold ? 'open' : ''}><summary>${plural(list.length, 'session')} ended today</summary><div class="scroll"><table class="rows"><tbody>${list.slice(0, 8).map((s) => `<tr><td class="w"><a class="linkb" href="${link(s)}">${mark(s.harness)}${esc(titleOf(s))}</a><small>${esc(projectName(s.project))}, ${esc(whereOf(s))}</small></td><td>${tests(s)}</td><td class="num">${hhmm(s.status.sinceMs)}<small>${dur(s.activeMs)} active</small></td></tr>`).join('')}</tbody></table></div>${more > 0 ? `<p><a href="#/sessions">See ${more} more</a></p>` : ''}</details>` : '');
  }

  /** The panel over the tree. It opens when something is picked, and shows what the boxes have no room for. */
  function side() {
    const panel = $('#side', el);
    const s = find(sel);
    panel.hidden = !s;
    if (!s) { put(panel, ''); return; }
    const S = flowOf(s);
    const unit = S.units.get(chapter);
    const cls = `side-p ${s.harness} ${unit ? 'wf ev' : ''}`;
    if (panel.className !== cls) panel.className = cls;
    if (unit) {
      const x = unit.steps.find((z) => z.key === step) ?? unit.steps.at(-1);
      showStep(panel, s.id, {
        x, list: unit.steps, pool: x.sub ? x.sub.steps : S.main, held: true, T: Date.now(), live: true, title: unit.title,
        on: { label: 'Close', show: (z) => { step = z.key; chapter = (z.sub ?? z.chapter).id; paint(); }, back: shut },
      });
      return;
    }
    panel._step = panel._sig = null;
    panel.onclick = null;
    const m = s.lastMessage;
    put(panel, `<div class="hd"><h2><a href="${link(s)}">${esc(titleOf(s))}</a></h2><button class="sq" data-shut data-k="shut" aria-label="Close">${icon('close')}</button></div><p class="meta">${esc(projectName(s.project))}${s.branch && s.branch !== 'HEAD' ? ` on <span class="mono">${esc(s.branch)}</span>` : ''}<br>${esc(whereOf(s))}, ${esc(modelName(s.model))}, open since ${s.startMs ? `${day(s.startMs) === 'Today' ? '' : `${day(s.startMs)} `}${hhmm(s.startMs)}` : 'unknown'}</p>
      <div class="acts2"><a class="btn main" data-k="open" href="${link(s)}">Open the whole session</a><button class="btn" data-k="copy" data-copy="${esc(resumeCommand(s))}" data-tip="${esc(resumeCommand(s))}">Copy resume command</button></div>
      ${m ? `<h3>Last message${m.at ? `, ${hhmm(m.at)}` : ''}</h3><div class="answer msg" tabindex="0">${answerHtml(m.text)}</div>` : ''}
      <dl class="nums"><div><dt>Lines</dt><dd>${lines(s.linesAdded, s.linesRemoved) || 'None'}</dd></div><div><dt>Test runs</dt><dd>${s.testsRun ? `${s.testsRun}${s.testsFailed ? ` <span class="bad small">${s.testsFailed} failed</span>` : ''}` : 'None'}</dd></div><div><dt>Active</dt><dd>${dur(s.activeMs)}</dd></div><div><dt>Tokens</dt><dd>${big(s.tokens)}</dd></div><div><dt>Prompts</dt><dd>${s.prompts}</dd></div><div><dt data-tip="What these tokens cost at list price. A subscription does not charge this.">API value</dt><dd>${s.apiValueUsd.value === null ? '<span class="muted small">No price</span>' : usd(s.apiValueUsd.value)}</dd></div></dl>
      ${s.contextFill === null ? '' : `<div class="ctx"><span>Context used</span>${gauge(s.contextFill * 100, 80, 'How full the context window is. The line marks 80%.')}<b>${Math.round(s.contextFill * 100)}%</b></div>`}
      ${s.forkedFrom ? '<p class="meta">Forked: these totals include the history it was copied from.</p>' : ''}`);
  }

  function drawLanes() {
    if (!lanes) return;
    const { from, to } = lanes;
    const pos = (t) => clamp(((t - from) / (to - from)) * 100, 0, 100);
    const every = (hours <= 6 ? 1 : hours <= 12 ? 2 : hours <= 24 ? 4 : 12) * 3600e3;
    const off = new Date(from).getTimezoneOffset() * 60e3;
    const ticks = [];
    for (let t = Math.ceil((from - off) / every) * every + off; t < to; t += every) ticks.push(t);
    const shown = lanes.lanes.slice(0, 14);
    const rest = lanes.lanes.length - shown.length;
    put($('#lanes', el), shown.length ? `<div class="lanegrid"><span></span><div class="ax">${ticks.filter((t) => pos(t) < 96).map((t) => `<span style="left:${pos(t)}%">${hours > 24 && new Date(t).getHours() === 0 ? new Date(t).toLocaleDateString('en-GB', { weekday: 'short' }) : hhmm(t)}</span>`).join('')}</div>${shown.map((l) => `<a class="ln" href="${link(l)}" data-tip="${esc(titleOf(l))}\n${esc(projectName(l.project))}">${mark(l.harness)}<span>${esc(titleOf(l))}</span></a><div class="track ${l.harness}">${ticks.map((t) => `<u style="left:${pos(t)}%"></u>`).join('')}${l.waits.map((w) => `<i class="w" style="left:${pos(w.startMs)}%;width:max(3px,${pos(w.endMs) - pos(w.startMs)}%)" data-tip="Blocked on you for ${dur(w.endMs - w.startMs)}"></i>`).join('')}${l.work.map((t) => `<i style="left:${pos(t.startMs)}%;width:max(3px,${pos(t.endMs) - pos(t.startMs)}%)" data-tip="${hhmm(t.startMs)} to ${hhmm(t.endMs)}, ${dur(t.endMs - t.startMs)}"></i>`).join('')}${l.failures.map((t) => `<b style="left:${pos(t)}%" data-tip="Tests failed at ${hhmm(t)}"></b>`).join('')}</div>`).join('')}</div>
      <div class="key"><span><i class="k1"></i>Agent at work</span><span><b class="kf"></b>Tests failed</span><span><i class="k2"></i>Blocked on you</span>${rest > 0 ? `<a href="#/sessions">${plural(rest, 'more session')}</a>` : ''}</div>` : `<p class="empty">No agent worked in the last ${hours} hours.</p>`);
  }

  function todayLine() {
    if (!today) return;
    const t = today;
    put($('#todayline', el), t.sessions ? `${dur(t.activeMs)} of agent work in ${plural(t.sessions, 'session')}. ${t.testsRun ? (t.testsFailed ? `<span class="bad">${t.testsFailed} of ${t.testsRun} test runs failed.</span>` : `${plural(t.testsRun, 'test run')}, all passed.`) : ''} <a href="#/usage">See the numbers</a>` : 'Nothing has run yet.');
  }

  function paint() {
    if (!alive || !now()) return;
    if (sel && !find(sel)) sel = chapter = step = null;
    status(); alerts(); side(); tree.draw(awake().map(agent)); back(); ended(); todayLine(); drawLanes();
  }
  async function load() {
    const s = find(sel);
    const x = chapter && step && s ? flowOf(s).byKey.get(step) : null; // a chapter can grow or merge
    if (x?.chapter) chapter = (x.sub ?? x.chapter).id;
    paint();
    const [t, l, news] = await Promise.all([api('/api/today').catch(() => today), api(`/api/lanes?hours=${hours}`).catch(() => lanes), loadChanges()]);
    if (!alive) return;
    [today, lanes] = [t, l];
    if (news) paint(); else { todayLine(); drawLanes(); }
  }

  function pick(id, c = null, x = null) {
    [sel, chapter, step] = [id, c, x];
    if (!c && markSeen(find(id))) { drawRail(); watchNeeds(); }
    paint();
  }
  function shut() { sel = chapter = step = null; paint(); }
  el.addEventListener('click', (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) { void copy(c.dataset.copy, c); return; }
    if (e.target.closest('[data-shut]')) { shut(); return; }
    const aside = e.target.closest('[data-aside]');
    if (aside) { setAside(find(aside.closest('.tn').dataset.id), true); shut(); drawRail(); watchNeeds(); return; }
    const h = e.target.closest('#hours button');
    if (h) { hours = Number(h.dataset.h); saved.set('hours', h.dataset.h); press(); void load(); }
  });
  el.addEventListener('toggle', (e) => { if (e.target.closest('#ended')) fold = e.target.open; }, true);
  // Between two steps nothing is written to a log, but the time of the running one goes on.
  const clock = setInterval(() => { if (now() && !document.hidden && awake().some((s) => BUSY.includes(s.status.kind))) tree.draw(awake().map(agent)); }, 1000);
  if (now()) void load();
  return {
    changed: load, resize: () => { tree.jump(); paint(); },
    trouble: (e) => { if (!now()) { put($('#say', el), 'agentdash does not answer'); put($('#saysub', el), esc(e.message)); } },
    stop: () => { alive = false; clearInterval(clock); tree.stop(); },
    key: (e) => {
      const list = awake().map((s) => s.id);
      if (e.key === 'j' || e.key === 'k') {
        at = list[clamp(list.indexOf(at) + (e.key === 'j' ? 1 : -1), 0, list.length - 1)] ?? null;
        paint();
        $('.agent.at', el)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && at && !e.target.closest('a,button')) location.hash = `#/s/${encodeURIComponent(at)}`;
      else if (e.key === 'Escape' && sel) shut();
    },
  };
}
