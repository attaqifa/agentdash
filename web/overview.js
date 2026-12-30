/** The first page: what needs you, who works, how much quota is left, how the day goes, every project, and what was left unfinished. */
import { $, $$, api, base, big, clamp, copy, day, dur, esc, fail, hhmm, hush, isSeen, lines, mark, markSeen, NAME, keyed, plural, offer, projectName, put, resting, appOf, isOpen, tests, resumeCommand, resumeName, saved, setAside, table, titleOf, well, whereOf } from './lib.js';
import { icon } from './chapters.js';
import { gist } from './flow.js';
import { asked, awake, BLOCKED, BUSY, drawReading, find, flowOf, loadChanges, now, quiet, reading, words } from './live.js';
import { morph } from './motion.js';
import { quotaPanel } from './quota.js';
import { reasonsOf } from './recap.js';
import { drawRail } from './rail.js';
import { watchNeeds } from './app.js';

const link = (s) => `#/s/${encodeURIComponent(s.id)}`;
const ago = (t) => `<time data-since="${t}">${dur(Date.now() - t)}</time>`;
const name = (s) => `<a class="linkb" href="${link(s)}">${mark(s.harness)}${esc(titleOf(s))}</a>`;
/** On a phone the lists start shorter, so the page does not get endless. */
const phone = matchMedia('(max-width:600px)');
const few = () => (phone.matches ? 4 : 8);
const fewLeft = () => (phone.matches ? 3 : 6);

/** Unfinished work that was marked as done, by session. It comes back when something happens in the session. */
const doneMap = () => { try { return JSON.parse(saved.get('done', '{}')); } catch { return {}; } };

export function overviewScreen(el) {
  let data = null;
  let repos = null; // what git says, by project; null until it has answered
  let quota = null;
  let lanes = null;
  let hours = Number(saved.get('hours', '12'));
  let at = null; // the session the keys j and k are on
  let allProjects = false;
  let allLeft = false;
  let alive = true;
  let round = 0;
  const lost = new Map(); // what could not be loaded the last time, and why

  el.innerHTML = `<section class="status" id="status"><div><h1 id="say">Looking for open sessions</h1><p class="sub" id="saysub"></p></div><div class="acts"></div></section>
    <p class="vh" id="heard" role="status"></p><p class="reading" id="reading" hidden></p><p class="trouble" id="fail" hidden></p>
    <div id="alerts"></div>
    <section class="ov" id="agents" hidden><h2 id="agentshead"></h2><div class="ags"></div></section>
    <div class="duo"><section class="sheet" id="quotas"></section>
    <section class="sheet" id="today"><h2>Today</h2><div id="numbers"></div></section></div>
    <section class="lanes"><div class="bar"><h2>Who worked when</h2><div class="seg" id="hours" role="group" aria-label="Range">${[6, 12, 24, 72].map((h) => `<button data-h="${h}">${h === 72 ? '3 days' : `${h} hours`}</button>`).join('')}</div></div><div id="lanes"></div></section>
    <section class="sheet" id="projects"></section>
    <section class="sheet" id="left"></section>`;
  const press = () => { for (const b of $$('#hours button', el)) b.setAttribute('aria-pressed', Number(b.dataset.h) === hours); };
  press();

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
      const d = top.status.kind === 'input' ? asked(flowOf(top).main, top.status.detail) : top.status.detail;
      say = `${NAME[top.harness]} ${top.status.kind === 'permission' ? (d ? `wants to run <code>${esc(d)}</code>` : 'needs your OK') : (d ? `asks: ${esc(d)}` : 'has a question for you')}`;
      sub = `${esc(titleOf(top))}. Waiting ${ago(top.status.sinceMs)}${blocked.length > 1 ? `, and ${plural(blocked.length - 1, 'more session')} blocked` : ''}.<span class="how">Answer it in ${appOf(top)}${top.cwd ? `, in the folder <span class="mono">${esc(top.cwd)}</span>` : ''}.</span>`;
      acts = `<a class="btn main" data-k="open" href="${link(top)}">Show what it did</a>${top.cwd ? `<button class="btn" data-k="copy" data-copy="${esc(top.cwd)}">Copy folder</button>` : ''}`;
    } else if (run.length) {
      say = `${plural(run.length, 'agent is', 'agents are')} working`;
      sub = answers ? `${answers}.` : 'Nothing needs you right now.';
    } else if (turn.length) {
      say = answers;
      sub = 'No agent is working at the moment.';
    } else {
      say = 'All quiet';
      sub = open.length + quiet().length ? 'No agent is working and nothing needs you.' : reading() ? 'agentdash is reading your logs for the first time. Your sessions appear here as it goes.' : 'Start Claude Code, Codex or OpenCode anywhere on this computer and it shows up here by itself.';
    }
    put($('#say', el), say);
    put($('#saysub', el), sub);
    put($('.acts', el), acts);
    // For a screen reader: the same news, without the clock that ticks in the line below it.
    put($('#heard', el), esc(`${$('#say', el).textContent}. ${top ? titleOf(top) : $('#saysub', el).textContent}`));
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
      if (n.kind === 'stuck') items.push(`<b>Seems stuck</b> ${a}, nothing happened for ${dur(Date.now() - n.sinceMs)}${n.detail ? ` since it started <code>${esc(n.detail)}</code>` : ''}.`);
      if (n.kind === 'repeated_failure') items.push(`<b>Keeps failing</b> ${a}: <code>${esc(n.detail)}</code> failed several times in a row.`);
      if (n.kind === 'context_high') items.push(`<b>Conversation almost full</b> ${a} is at ${esc(n.detail)}.`);
      if (n.kind === 'quota_high') items.push(`<b>Quota</b> ${NAME[n.harness]} has used ${Math.round(n.usedPct)}% of its ${n.detail === 'five_hour' ? '5-hour' : 'weekly'} limit.`);
      if (n.kind === 'quota_projected') items.push(`<b>Quota</b> ${NAME[n.harness]} reaches its ${n.detail === 'five_hour' ? '5-hour' : 'weekly'} limit before the reset at this pace.`);
    }
    put($('#alerts', el), items.length ? `<ul class="alerts">${items.slice(0, 5).map((i) => `<li>${icon('bad')}<span>${i}</span></li>`).join('')}${items.length > 5 ? `<li class="muted">and ${items.length - 5} more</li>` : ''}</ul>` : '');
  }

  /** One open session as a row: who, what it does or said last, and how far it is. */
  function agentRow(s, calm) {
    const { kind, sinceMs } = s.status;
    const busy = BUSY.includes(kind);
    const read = isSeen(s) || calm;
    const plan = flowOf(s).plan?.items ?? [];
    const done = plan.filter((x) => x.status === 'completed').length;
    const said = !busy && s.lastMessage ? gist(s.lastMessage.text) : s.prompt?.firstLine ?? 'No prompt yet';
    const doing = words(s);
    const blocked = BLOCKED.includes(kind);
    const facts = [
      plan.length > 1 && (busy || done < plan.length) ? `<span data-tip="${esc(plan.map((x) => `${x.status === 'completed' ? 'Done' : x.status === 'in_progress' ? 'Now' : 'Next'}: ${x.text}`).join('\n'))}">Plan ${done} of ${plan.length}</span>` : '',
      lines(s.linesAdded, s.linesRemoved),
      tests(s, ''),
      s.contextFill === null || s.contextFill < 0.5 ? '' : `<span class="${s.contextFill >= 0.8 ? 'bad' : ''}" data-tip="How full the memory of this conversation is. When it is full, the agent sums up what came before and goes on with less detail.">Context ${Math.round(s.contextFill * 100)}%</span>`,
    ].filter(Boolean).join('');
    return {
      id: s.id, cls: `ag ${s.harness} ${calm ? 'idle' : kind} ${read ? 'read' : ''} ${at === s.id ? 'at' : ''}`,
      html: `<i class="st"></i><div class="who"><a class="linkb" data-k="t" href="${link(s)}">${esc(titleOf(s))}</a><small>${esc(projectName(s.project))}, ${esc(whereOf(s))}</small></div>
        <div class="gist"><strong${blocked ? ` data-tip="${doing.replace(/<[^>]+>/g, '')}"` : ''}>${doing}</strong><small>${esc(said)}</small></div>
        <div class="facts">${facts}</div>${ago(sinceMs)}
        <div class="do">${isOpen(s) ? (s.cwd ? `<button class="lnk" data-k="copy" data-copy="${esc(s.cwd)}" data-tip="${esc(s.cwd)}">Copy folder</button>` : '') : `<button class="lnk" data-k="copy" data-copy="${esc(resumeCommand(s))}" data-tip="${esc(resumeCommand(s))}">${resumeName(s)}</button>`}${busy || calm ? '' : '<button class="lnk" data-aside data-k="aside" data-tip="Moves it to the quiet sessions in the sidebar. It comes back when something happens in it.">Set aside</button>'}</div>`,
    };
  }
  /** Those at work or done just now; with nobody there, the quiet open sessions. */
  const shownAgents = () => (awake().length ? awake() : quiet().slice(0, 5));
  function agents() {
    const list = shownAgents();
    const calm = !awake().length;
    $('#agents', el).hidden = !list.length;
    put($('#agentshead', el), calm ? 'Open, but quiet' : 'Agents');
    keyed($('.ags', el), list.map((s) => agentRow(s, calm)));
  }

  function numbers() {
    if (!data) return;
    const { today: t } = data;
    const u = reading() ? null : data.usual; // half of the logs say nothing about a usual day
    const cell = (label, value, usual, tip) => `<div${tip ? ` data-tip="${esc(tip)}"` : ''}><dt>${label}</dt><dd>${value}</dd>${u ? `<small>usually ${usual}</small>` : ''}</div>`;
    const per = (n) => (n > 0 && n < 1 ? 'under 1' : Math.round(n).toLocaleString('en-US'));
    put($('#numbers', el), `<dl class="nums">${[
      cell('Agent work', t.activeMs ? dur(t.activeMs) : 'None', u && dur(u.activeMs)),
      cell('Sessions', t.sessions, u && per(u.sessions)),
      cell('Prompts', t.prompts, u && per(u.prompts)),
      cell('Commits', t.commits, u && per(u.commits)),
      cell('Test runs', `${t.testsRun}${t.testsFailed ? ` <span class="bad small">${t.testsFailed} failed</span>` : ''}`, u && per(u.testsRun)),
      cell('Tokens', big(t.tokens), u && big(u.tokens)),
    ].join('')}</dl><p class="meta">${u ? `Usually: the average of the ${u.days === 1 ? 'one day' : `${u.days} days`} with work in the two weeks before. ` : ''}<a href="#/usage">See usage</a></p>`);
  }

  function drawLanes() {
    if (!lanes) return;
    const { from, to } = lanes;
    const pos = (t) => clamp(((t - from) / (to - from)) * 100, 0, 100);
    const every = (hours <= 6 ? 1 : hours <= 12 ? 2 : hours <= 24 ? 4 : 12) * 3600e3;
    const off = new Date(from).getTimezoneOffset() * 60e3;
    const ticks = [];
    for (let t = Math.ceil((from - off) / every) * every + off; t < to; t += every) ticks.push(t);
    const shown = lanes.lanes.slice(0, 10);
    const rest = lanes.lanes.length - shown.length;
    const at1 = (t) => `${hours > 24 ? `${new Date(t).toLocaleDateString('en-GB', { weekday: 'short' })} ` : ''}${hhmm(t)}`;
    const sum = (l) => l.reduce((n, x) => n + x.endMs - x.startMs, 0);
    const told = table(['Session', 'Tool', 'Agent work', 'When', 'Blocked on you', 'Tests failed'], shown.map((l) => [
      `<span class="cut">${esc(titleOf(l))}</span>`, NAME[l.harness], dur(sum(l.work)), `<span class="cut">${l.work.map((t) => `${at1(t.startMs)} to ${hhmm(t.endMs)}`).join(', ')}</span>`,
      l.waits.length ? `<span class="cut">${dur(sum(l.waits))}, from ${l.waits.map((w) => at1(w.startMs)).join(', ')}</span>` : 'No', l.failures.length ? `<span class="cut">${l.failures.map(at1).join(', ')}</span>` : 'No',
    ]), 'Who worked when');
    // Patched in place, so the table stays open when new work comes in.
    morph($('#lanes', el), shown.length ? `<div class="lanegrid"><span></span><div class="ax">${ticks.filter((t) => pos(t) < 96).map((t) => `<span style="left:${pos(t)}%">${hours > 24 && new Date(t).getHours() === 0 ? new Date(t).toLocaleDateString('en-GB', { weekday: 'short' }) : hhmm(t)}</span>`).join('')}</div>${shown.map((l) => `<a class="ln" href="${link(l)}" data-tip="${esc(titleOf(l))}\n${esc(projectName(l.project))}">${mark(l.harness)}<span>${esc(titleOf(l))}</span></a><div class="track ${l.harness}">${ticks.map((t) => `<u style="left:${pos(t)}%"></u>`).join('')}${l.waits.map((w) => `<i class="w" style="left:${pos(w.startMs)}%;width:max(3px,${pos(w.endMs) - pos(w.startMs)}%)" data-tip="Blocked on you for ${dur(w.endMs - w.startMs)}"></i>`).join('')}${l.work.map((t) => `<i style="left:${pos(t.startMs)}%;width:max(3px,${pos(t.endMs) - pos(t.startMs)}%)" data-tip="${hhmm(t.startMs)} to ${hhmm(t.endMs)}, ${dur(t.endMs - t.startMs)}"></i>`).join('')}${l.failures.map((t) => `<b style="left:${pos(t)}%" data-tip="Tests failed at ${hhmm(t)}"></b>`).join('')}</div>`).join('')}</div>
      <div class="key"><span><i class="k1"></i>Agent at work</span><span><b class="kf"></b>Tests failed</span><span><i class="k2"></i>Blocked on you</span>${rest > 0 ? `<a href="#/sessions">${plural(rest, 'more session')}</a>` : ''}</div>${told}` : `<p class="empty">No agent worked in the last ${hours === 72 ? '3 days' : `${hours} hours`}.</p>`);
  }

  function projects() {
    if (!data) return;
    const open = now()?.sessions.filter((s) => s.prompts > 0 || s.steps > 0) ?? [];
    const state = (p) => {
      const mine = open.filter((s) => s.project === p.project);
      const n = (f) => mine.filter(f).length;
      const wait = n((s) => s.status.kind === 'permission' || s.status.kind === 'input');
      const run = n((s) => s.status.kind === 'running');
      const ready = n((s) => s.status.kind === 'your_turn' && !resting(s) && !isSeen(s));
      return wait ? [3, '<span class="needs">Needs you</span>'] : run ? [2, `<span class="now1">${run > 1 ? `${run} agents working` : 'Working'}</span>`] : ready ? [1, '<span class="now1">Answer ready</span>'] : [0, `<span class="muted">${mine.length ? 'Open, quiet' : 'No agent'}</span>`];
    };
    const rows = data.projects.map((p) => ({ p, s: state(p), r: repos?.get(p.project) })).sort((a, b) => b.s[0] - a.s[0] || b.p.lastMs - a.p.lastMs);
    const shown = allProjects ? rows : rows.slice(0, few());
    const git = (r) => {
      if (!repos) return '';
      if (!r) return '<span class="muted">Not in git</span>';
      const todo = [r.changed ? plural(r.changed, 'uncommitted file') : '', r.ahead ? `${plural(r.ahead, 'commit')} to push` : ''].filter(Boolean);
      return `${todo.length ? todo.join(', ') : '<span class="muted">All committed</span>'}${r.branch ? `<small class="mono">${esc(r.branch)}</small>` : ''}`;
    };
    put($('#projects', el), `<h2>Projects</h2><p class="meta">Commits, tests and lines are from agents in the last ${data.projectDays} days.</p>${rows.length ? `<div class="scroll"><table class="rows projs"><thead><tr><th>Project</th><th>Now</th><th>Last work</th><th>In git</th><th class="num">Commits</th><th>Tests</th><th class="num">Lines</th></tr></thead><tbody>${shown.map(({ p, s, r }) => `<tr><td><a class="linkb" data-k="p${esc(p.project)}" href="#/sessions?project=${encodeURIComponent(p.project)}" data-tip="${esc(p.project)}">${esc(projectName(p.project))}</a><small>${plural(p.sessions, 'session')}</small></td><td>${s[1]}</td><td class="w"><a class="linkb" href="${link(p.lastSession)}">${mark(p.lastSession.harness)}${esc(titleOf(p.lastSession))}</a><small>${day(p.lastMs)} ${hhmm(p.lastMs)}</small></td><td>${git(r)}</td><td class="num">${p.commits || '<span class="muted">0</span>'}</td><td>${p.lastTest === null ? '<span class="muted">No tests</span>' : `${p.lastTest === 'ok' ? '<span class="good">Last run passed</span>' : '<span class="bad">Last run failed</span>'}<small>${plural(p.testsRun, 'run')}${p.testsFailed ? `, ${p.testsFailed} failed` : ''}</small>`}</td><td class="num">${lines(p.linesAdded, p.linesRemoved) || '<span class="muted">0</span>'}</td></tr>`).join('')}</tbody></table></div>${rows.length > few() ? `<button class="lnk" data-projects data-k="projects">${allProjects ? 'Show fewer' : `Show all ${rows.length} projects`}</button>` : ''}` : `<p class="empty">No agent worked in a project in the last ${data.projectDays} days.</p>`}`);
  }

  /** Puts sessions back on the list that were marked as done. */
  function undone(ids) {
    saved.set('done', JSON.stringify(Object.fromEntries(Object.entries(doneMap()).filter(([id]) => !ids.includes(id)))));
    if (alive) unfinished();
  }
  function unfinished() {
    if (!data) return;
    const done = doneMap();
    const open = new Set((now()?.sessions ?? []).map((s) => s.id));
    const list = data.unfinished.filter((s) => done[s.id] !== s.lastEventMs && !open.has(s.id));
    const shown = allLeft ? list : list.slice(0, fewLeft());
    const off = data.unfinished.filter((s) => done[s.id] === s.lastEventMs && !open.has(s.id)).length;
    put($('#left', el), `<h2>Unfinished work</h2><p class="meta">Closed sessions of the last ${data.unfinishedDays} days that stopped before they were done.</p>${list.length ? `<ul class="lefts">${shown.map((s) => `<li><div class="who">${name(s)}<small>${esc(projectName(s.project))}, ${day(s.lastEventMs)} ${hhmm(s.lastEventMs)}</small></div><div class="gist"><strong class="${s.reasons.includes('tests_failed') ? 'bad' : ''}">${reasonsOf(s)}</strong>${s.prompt ? `<small>${esc(s.prompt)}</small>` : ''}</div><div class="do"><button class="btn" data-k="c${esc(s.id)}" data-copy="${esc(resumeCommand(s))}" data-tip="${esc(resumeCommand(s))}">${resumeName(s)}</button><button class="lnk" data-k="d${esc(s.id)}" data-done="${esc(s.id)}" data-tip="Takes it off this list. It comes back when something happens in the session.">Done</button></div></li>`).join('')}</ul>${list.length > fewLeft() ? `<button class="lnk" data-left data-k="left">${allLeft ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}` : '<p class="empty">Nothing was left unfinished.</p>'}${off ? ` <button class="lnk" data-undone data-k="undone">Bring back ${off} marked as done</button>` : ''}`);
  }

  function paint() {
    if (!alive || !now()) return;
    drawReading($('#reading', el)); status(); alerts(); agents(); numbers(); drawLanes(); projects(); unfinished();
    if (quota) put($('#quotas', el), quotaPanel(quota, data?.quotaUse));
  }
  /** Says which parts are missing or old, instead of leaving them silently as they were. */
  function gaps() {
    if (!alive) return;
    const names = [...lost.keys()];
    if (names.length) fail($('#fail', el), `Could not load ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}.`, [...lost.values()][0], load);
    else well($('#fail', el));
    // An empty box says nothing, so it waits until there is something in it.
    $('#quotas', el).hidden = !quota && names.length > 0;
    for (const id of ['#today', '#projects', '#left']) $(id, el).hidden = !data && names.length > 0;
    $('.lanes', el).hidden = !lanes && names.length > 0;
  }
  const ask = (path, what, had) => api(path).then((v) => { lost.delete(what); return v; }, (e) => { lost.set(what, e); return had; });
  async function load() {
    const mine = ++round;
    paint();
    // git takes a moment longer, so the page does not wait for it.
    const git = ask('/api/repos', 'the state of git', null).then((l) => { if (alive && l) { repos = new Map(l.map((r) => [r.project, r])); projects(); } });
    void loadChanges().then((news) => { if (alive && news) agents(); });
    const [o, l, q] = await Promise.all([ask('/api/overview', 'the numbers and projects', data), ask(`/api/lanes?hours=${hours}`, 'who worked when', lanes), ask('/api/quota', 'the quota', quota)]);
    if (!alive || mine !== round) return;
    [data, lanes, quota] = [o, l, q];
    paint();
    gaps();
    await git;
    if (mine === round) gaps();
  }
  /** What stood at this place in the list is gone, so the focus goes to what took its place. */
  const refocus = (what, i) => { const l = $$(what, el); (l[i] ?? l.at(-1) ?? $('#main')).focus({ preventScroll: true }); };
  const needsChanged = () => { paint(); drawRail(); watchNeeds(); };

  el.addEventListener('click', (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) { void copy(c.dataset.copy, c); return; }
    const aside = e.target.closest('[data-aside]');
    if (aside) {
      const s = find(aside.closest('.ag').dataset.id);
      const i = $$('[data-aside]', el).indexOf(aside);
      setAside(s, true);
      needsChanged();
      refocus('[data-aside]', i);
      offer(`Set aside: ${titleOf(s)}.`, 'Undo', () => {
        setAside(s, false);
        needsChanged();
        ($$('.ag', el).find((x) => x.dataset.id === s.id)?.querySelector('[data-aside]') ?? $('#main')).focus({ preventScroll: true });
      });
      return;
    }
    const done = e.target.closest('[data-done]');
    if (done) {
      const s = data.unfinished.find((x) => x.id === done.dataset.done);
      // Only what is still on the list is kept, so it stays short.
      const kept = Object.entries(doneMap()).filter(([id]) => data.unfinished.some((x) => x.id === id));
      const i = $$('[data-done]', el).indexOf(done);
      saved.set('done', JSON.stringify({ ...Object.fromEntries(kept), [s.id]: s.lastEventMs }));
      unfinished();
      refocus('[data-done]', i);
      offer(`Marked as done: ${titleOf(s)}.`, 'Undo', () => {
        undone([s.id]);
        ($$('[data-done]', el).find((x) => x.dataset.done === s.id) ?? $('#main')).focus({ preventScroll: true });
      });
      return;
    }
    if (e.target.closest('[data-undone]')) { hush(); undone(data.unfinished.map((s) => s.id)); refocus('[data-done]', 0); return; }
    if (e.target.closest('[data-projects]')) { allProjects = !allProjects; projects(); return; }
    if (e.target.closest('[data-left]')) { allLeft = !allLeft; unfinished(); return; }
    const h = e.target.closest('#hours button');
    if (h) { hours = Number(h.dataset.h); saved.set('hours', h.dataset.h); press(); void load(); return; }
    const open = e.target.closest('.ag a');
    if (open && markSeen(find(open.closest('.ag').dataset.id))) { drawRail(); watchNeeds(); }
  });
  if (now()) void load();
  return {
    changed: load, resize: paint,
    trouble: () => { if (!now()) { put($('#say', el), 'Nothing to show yet'); for (const id of ['#quotas', '#today', '#projects', '#left', '.lanes']) $(id, el).hidden = true; } },
    stop: () => { alive = false; },
    key: (e) => {
      const list = shownAgents().map((s) => s.id);
      if ((e.key === 'j' || e.key === 'k') && list.length) {
        at = list[clamp(list.indexOf(at) + (e.key === 'j' ? 1 : -1), 0, list.length - 1)];
        agents();
        // The focus goes along, so a screen reader says which session it is and Tab goes on from there.
        $('.ag.at a', el)?.focus({ preventScroll: true });
        $('.ag.at', el)?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && at && !e.target.closest('a,button')) location.hash = `#/s/${encodeURIComponent(at)}`;
    },
  };
}
