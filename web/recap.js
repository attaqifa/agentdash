/** A day or a week in short: what got done, what was left hanging, and what held it up. */
import { $, api, big, copy, day, dur, esc, fail, fold, hhmm, keepFolds, lines, mark, plural, projectName, put, resumeCommand, resumeName, saved, tests, titleOf, well, work } from './lib.js';
import { awake, BLOCKED, followReading, reading } from './live.js';

const link = (s) => `#/s/${encodeURIComponent(s.id)}`;
const name = (s) => `<a class="linkb" href="${link(s)}">${mark(s.harness)}${esc(titleOf(s))}</a>`;
export const LEFT = { interrupted: 'You stopped it', cut_off: 'Cut off in the middle', tests_failed: 'Last test run failed' };
export const reasonsOf = (s) => s.reasons.map((r, i) => (i ? LEFT[r].toLowerCase() : LEFT[r])).join(', ');
const FEW = 4; // sessions shown per project
const FEW_LEFT = 6;
const date = (t, o = { day: 'numeric', month: 'short' }) => new Date(t).toLocaleDateString('en-GB', o);
const added = (v) => (v > 0 ? `+${v.toLocaleString('en-US')}` : '');

/** What a period is called, in a title and in a sentence. */
function called(r) {
  if (r.range === 'day') return r.back < 2 ? day(r.from) : date(r.from, { weekday: 'long', day: 'numeric', month: 'long' });
  const span = `${date(r.from)} to ${date(r.to - 1)}`;
  return r.back === 0 ? `This week, ${span}` : r.back === 1 ? `Last week, ${span}` : span;
}

/** The recap as plain text, to paste into a report or a chat. */
export function recapText(r) {
  const t = r.total;
  const out = [`${called(r)}: ${dur(t.activeMs)} of agent work, ${plural(t.commits, 'commit')}, ${plural(t.testsRun, 'test run')}${t.testsFailed ? ` (${t.testsFailed} failed)` : ''}`];
  for (const p of r.projects) {
    out.push('', projectName(p.project));
    for (const s of p.sessions) {
      if (s.commits.length) out.push(...s.commits.map((c) => `- ${c}`));
      else out.push(`- ${titleOf(s)}${s.linesAdded || s.linesRemoved ? ` (+${s.linesAdded} -${s.linesRemoved} lines)` : ''}`);
    }
  }
  if (r.hanging.length) out.push('', 'Unfinished work', ...r.hanging.map((s) => `- ${titleOf(s)} (${reasonsOf(s).toLowerCase()}): ${resumeCommand(s)}`));
  return out.join('\n');
}

export function recapScreen(el) {
  let range = saved.get('recap', 'day') === 'week' ? 'week' : 'day';
  let back = 0;
  let r = null;
  let alive = true;
  let round = 0;
  let allLeft = false;
  const all = new Set(); // projects shown in full
  el.innerHTML = `<div class="pagehead"><h1>Recap</h1><div class="seg" id="range" role="group" aria-label="Range"><button data-r="day">Day</button><button data-r="week">Week</button></div></div><p class="reading" id="reading" hidden></p><p class="trouble" id="fail" hidden></p>
    <div class="period"><h2 id="period">Adding up your logs</h2><button class="btn" id="older"></button><button class="btn" id="newer"></button><button class="btn" id="text" disabled>Copy as text</button></div><div id="recap"></div>`;
  const press = () => {
    for (const b of el.querySelectorAll('#range button')) b.setAttribute('aria-pressed', b.dataset.r === range);
    $('#older', el).textContent = `Previous ${range}`;
    $('#newer', el).textContent = `Next ${range}`;
    $('#newer', el).disabled = back === 0;
  };
  press();
  keepFolds(el);

  /** The whole period in two or three sentences. */
  function lede() {
    const t = r.total;
    if (!r.projects.length && !t.activeMs) return `<p class="lede">No agent worked ${r.running ? (range === 'day' ? 'today yet' : 'this week yet') : range === 'day' ? 'on this day' : 'in this week'}. <button class="btn" data-back data-k="back">Show ${r.running ? (range === 'day' ? 'yesterday' : 'last week') : `the ${range} before`}</button></p>`;
    const did = [t.commits ? `made <b>${plural(t.commits, 'commit')}</b>` : '', t.linesAdded + t.linesRemoved ? `changed ${plural(t.linesAdded + t.linesRemoved, 'line')}` : ''].filter(Boolean).join(' and ');
    const tests = t.testsRun ? (t.testsFailed ? ` <span class="bad">${t.testsFailed} of ${plural(t.testsRun, 'test run')} failed.</span>` : ` ${t.testsRun === 1 ? 'The one test run' : `All ${t.testsRun} test runs`} passed.`) : '';
    // What is still open is not finished either, and it can need the user right now.
    const open = r.running ? awake() : [];
    const need = open.filter((s) => BLOCKED.includes(s.status.kind)).length;
    const busy = open.filter((s) => s.status.kind === 'running').length;
    const still = `${need ? ` <a href="#/overview">${plural(need, 'session is', 'sessions are')} waiting for you</a>.` : ''}${busy ? ` ${plural(busy, 'agent is', 'agents are')} still working.` : ''}`;
    return `<p class="lede">Agents worked <b>${work(t.activeMs)}</b> in ${plural(t.sessions, 'session')}${did ? ` and ${did}` : ''}.${tests}${r.hanging.length ? ` ${plural(r.hanging.length, 'session')} ${r.hanging.length === 1 ? 'was' : 'were'} left unfinished.` : still ? '' : ' Nothing was left unfinished.'}${still}</p>`;
  }
  /** Every number as two bars: this period and the one before it. */
  function numbers() {
    const { total: t, before: b } = r;
    const partial = !!reading(); // half of the logs say nothing about the time before
    const is = range === 'day' ? (r.back < 2 ? day(r.from) : 'This day') : r.back === 0 ? 'This week' : r.back === 1 ? 'Last week' : 'This week';
    const was = r.running ? (range === 'day' ? 'Yesterday, up to this time' : 'Last week, up to this time') : `The ${range} before`;
    const row = (label, k, write = (v) => v.toLocaleString('en-US'), more = '') => {
      const top = Math.max(t[k], b[k], 1);
      return `<div><dt>${label}</dt><dd><b>${write(t[k])}</b>${more}${partial ? '' : `<small>before ${write(b[k])}</small><span class="pairbar" aria-hidden="true"><i style="width:${(t[k] / top) * 100}%"></i><i style="width:${(b[k] / top) * 100}%"></i></span>`}</dd></div>`;
    };
    return `<section class="sheet"><h2>In numbers</h2>${partial ? '<p class="meta">The comparison with the time before follows when all logs are read.</p>' : `<div class="key"><span><i class="now2"></i>${is}</span><span><i class="was2"></i>${was}</span></div>`}<dl class="pairs">${row('Agent work', 'activeMs', work)}${row('Sessions', 'sessions')}${row('Your prompts', 'prompts')}${row('Commits', 'commits')}${row('Test runs', 'testsRun', undefined, t.testsFailed ? ` <span class="bad small">${t.testsFailed} failed</span>` : '')}${row('Tokens', 'tokens', big)}</dl></section>`;
  }

  function session(s) {
    const facts = [
      s.commitCount > s.commits.length ? plural(s.commitCount, 'commit') : '',
      lines(s.linesAdded, s.linesRemoved),
      tests(s, '', 'Tests passed in the end'),
    ].filter(Boolean).map((f) => `<span>${f}</span>`).join('');
    return `<li><div class="top">${name(s)}${facts ? `<div class="facts">${facts}</div>` : ''}</div>${s.commits.length ? `<ul class="commits">${s.commits.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}</li>`;
  }
  function done() {
    if (!r.projects.length) return '';
    // A project in which nothing changed is only named.
    const made = r.projects.filter((p) => p.sessions.some((s) => s.commitCount || s.linesAdded || s.linesRemoved));
    const rest = r.projects.filter((p) => !made.includes(p));
    return `<section class="sheet"><h2>What got done</h2>${r.projects.some((p) => p.sessions.some((s) => s.commits.length)) ? '<p class="meta">Sessions by project. The lines with a dot are the commits they made.</p>' : '<p class="meta">Sessions by project.</p>'}${made.map((p) => {
      const key = p.project ?? '';
      const shown = all.has(key) ? p.sessions : p.sessions.slice(0, FEW);
      const sum = (k) => p.sessions.reduce((n, s) => n + s[k], 0);
      const facts = [plural(p.sessions.length, 'session'), sum('commitCount') ? plural(sum('commitCount'), 'commit') : '', added(sum('linesAdded')) && `${added(sum('linesAdded'))} lines`].filter(Boolean).join(', ');
      return `<div class="rproj"><h3 data-tip="${esc(key)}">${esc(projectName(p.project))}<small>${facts}</small></h3><ul>${shown.map(session).join('')}</ul>${p.sessions.length > FEW ? `<button class="lnk" data-all="${esc(key)}" data-k="a${esc(key)}">${all.has(key) ? 'Show fewer' : `Show all ${p.sessions.length} sessions`}</button>` : ''}</div>`;
    }).join('')}${rest.length ? `<p class="rproj">${made.length ? 'Also at work, without a change to files' : 'No files were changed. Agents were at work'} in ${rest.map((p) => `${p.project ? `<a href="#/sessions?project=${encodeURIComponent(p.project)}">${esc(projectName(p.project))}</a>` : 'no project'} (${plural(p.sessions.length, 'session')})`).join(', ')}.</p>` : ''}</section>`;
  }
  const hanging = () => (r.hanging.length ? `<section class="sheet" id="left"><h2>Unfinished work</h2><p class="meta">You closed these before they were done. The button copies a command that opens the session again.</p><ul class="lefts">${(allLeft ? r.hanging : r.hanging.slice(0, FEW_LEFT)).map((s) => `<li><div class="who">${name(s)}<small>${esc(projectName(s.project))}, ${day(s.lastEventMs)} ${hhmm(s.lastEventMs)}</small></div><div class="gist"><strong class="${s.reasons.includes('tests_failed') ? 'bad' : ''}">${reasonsOf(s)}</strong>${s.prompt ? `<small>${esc(s.prompt)}</small>` : ''}</div><div class="do"><button class="btn" data-k="c${esc(s.id)}" data-copy="${esc(resumeCommand(s))}" data-tip="${esc(resumeCommand(s))}">${resumeName(s)}</button></div></li>`).join('')}</ul>${r.hanging.length > FEW_LEFT ? `<button class="lnk" data-left data-k="left">${allLeft ? 'Show fewer' : `Show all ${r.hanging.length}`}</button>` : ''}</section>` : '');
  function waits() {
    const { blockedMs, answers, answersMs, medianMs } = r.waits;
    return fold('waits', 'clock', 'Time agents waited for you', answers ? `Usually ${work(medianMs)} until your next prompt` : blockedMs ? `${work(blockedMs)} for an answer or your OK` : 'No waiting time known', `<dl class="facts2">
      <div><dt>After an answer, until your next prompt</dt><dd>${answers ? `Usually ${work(medianMs)}` : '<span class="muted">No next prompt</span>'}</dd><small>${answers ? `${work(answersMs)} in all, over ${plural(answers, 'answer')}. ` : ''}Breaks over two hours do not count.</small></div>
      <div><dt>In the middle of work, for your OK or an answer</dt><dd>${blockedMs === null ? '<span class="muted">Not known</span>' : blockedMs ? work(blockedMs) : 'None'}</dd><small>${blockedMs === null ? 'agentdash was not running at this time.' : 'Counted only while agentdash was running.'}</small></div></dl>`);
  }
  const tooLong = () => (r.tooLong.length ? fold('long', 'split', 'Conversations that got too long', `${plural(r.tooLong.length, 'session')}, better split up next time`, `<p class="meta">An agent can only remember so much of a conversation. When that is full, it shortens what came before and forgets details. Start a new session for each task to avoid this; it also uses less quota.</p><ul class="plain">${r.tooLong.map((s) => `<li>${name(s)}<span>full ${s.compactions} times</span></li>`).join('')}</ul>`) : '');

  function draw() {
    if (!r || !alive) return;
    put($('#period', el), esc(called(r)));
    $('#text', el).disabled = !r.projects.length || !!reading(); // no half report in someone's chat
    put($('#recap', el), `${lede()}<div class="beside"><div>${done()}${hanging()}</div><div>${numbers()}<div class="sheet folds">${waits()}${tooLong()}</div></div></div>`);
  }
  async function load() {
    const mine = ++round;
    try {
      const v = await api(`/api/recap?range=${range}&back=${back}`);
      if (alive && mine === round) { r = v; draw(); well($('#fail', el)); }
    } catch (e) { if (alive && mine === round) {
        if (!r) put($('#period', el), '');
        fail($('#fail', el), 'This recap could not be loaded.', e, load);
      }
    }
  }
  function go(to) { back = Math.max(0, to); all.clear(); allLeft = false; press(); void load(); }
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.copy) void copy(b.dataset.copy, b);
    else if (b.id === 'text') void copy(recapText(r), b);
    else if (b.id === 'older' || b.dataset.back !== undefined) go(back + 1);
    else if (b.id === 'newer') go(back - 1);
    else if (b.dataset.r && b.dataset.r !== range) { range = b.dataset.r; saved.set('recap', range); go(0); }
    else if (b.dataset.left !== undefined) { allLeft = !allLeft; draw(); }
    else if (b.dataset.all !== undefined) { if (!all.delete(b.dataset.all)) all.add(b.dataset.all); draw(); }
  };
  void load();
  const read = followReading($('#reading', el), load);
  const changed = () => { read(); draw(); };
  // A finished period changes only when a session in it goes on; the one that runs is read again every minute.
  const every = setInterval(() => { if (back === 0) void load(); }, 60_000);
  return { changed, stop: () => { alive = false; clearInterval(every); } };
}
