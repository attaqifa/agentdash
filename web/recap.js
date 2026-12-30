/** A day or a week in short: what got done, what was left hanging, and what held it up. */
import { $, api, big, copy, day, dur, esc, fail, hhmm, lines, mark, plural, projectName, put, resumeCommand, resumeName, saved, titleOf, well } from './lib.js';
import { followReading, reading } from './live.js';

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
    <div class="period"><h2 id="period">Adding up your logs</h2><button class="btn" id="older">Earlier</button><button class="btn" id="newer">Later</button><button class="btn" id="text" disabled>Copy as text</button></div><div id="recap"></div>`;
  const press = () => {
    for (const b of el.querySelectorAll('#range button')) b.setAttribute('aria-pressed', b.dataset.r === range);
    $('#newer', el).disabled = back === 0;
  };
  press();

  function numbers() {
    const { total: t, before: b } = r;
    const partial = !!reading(); // half of the logs say nothing about the time before
    const was = r.running ? (r.range === 'day' ? 'by this time the day before' : 'by this time the week before') : r.range === 'day' ? 'the day before' : 'the week before';
    const cell = (label, value, prior) => `<div><dt>${label}</dt><dd>${value}</dd>${partial ? '' : `<small>${prior} before</small>`}</div>`;
    return `<section class="sheet"><dl class="nums six">${[
      cell('Agent work', t.activeMs ? dur(t.activeMs) : 'None', b.activeMs ? dur(b.activeMs) : 'none'),
      cell('Sessions', t.sessions, b.sessions), cell('Prompts', t.prompts, b.prompts), cell('Commits', t.commits, b.commits),
      cell('Test runs', `${t.testsRun}${t.testsFailed ? ` <span class="bad small">${t.testsFailed} failed</span>` : ''}`, b.testsRun),
      cell('Tokens', big(t.tokens), big(b.tokens)),
    ].join('')}</dl><p class="meta">${partial ? 'The comparison with the time before follows when all logs are read.' : `Before: ${was}.`}</p></section>`;
  }

  function session(s) {
    const facts = [
      s.commitCount > s.commits.length ? plural(s.commitCount, 'commit') : '',
      lines(s.linesAdded, s.linesRemoved),
      s.testsFailed ? `<span class="bad">${s.testsFailed} of ${s.testsRun} test runs failed</span>` : s.testsRun ? `${plural(s.testsRun, 'test run')} passed` : '',
    ].filter(Boolean).map((f) => `<span>${f}</span>`).join('');
    return `<li><div class="top">${name(s)}${facts ? `<div class="facts">${facts}</div>` : ''}</div>${s.commits.length ? `<ul class="commits">${s.commits.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}</li>`;
  }
  function done() {
    if (!r.projects.length) return `<section class="sheet"><h2>What got done</h2><p class="empty">No agent worked ${range === 'day' ? 'on this day' : 'in this week'}.</p></section>`;
    // A project in which nothing changed is only named.
    const made = r.projects.filter((p) => p.sessions.some((s) => s.commitCount || s.linesAdded || s.linesRemoved));
    const rest = r.projects.filter((p) => !made.includes(p));
    return `<section class="sheet"><h2>What got done</h2><p class="meta">Commit messages come from the commands of the agents.</p>${made.map((p) => {
      const key = p.project ?? '';
      const shown = all.has(key) ? p.sessions : p.sessions.slice(0, FEW);
      const sum = (k) => p.sessions.reduce((n, s) => n + s[k], 0);
      const facts = [plural(p.sessions.length, 'session'), sum('commitCount') ? plural(sum('commitCount'), 'commit') : '', added(sum('linesAdded')) && `${added(sum('linesAdded'))} lines`].filter(Boolean).join(', ');
      return `<div class="rproj"><h3 data-tip="${esc(key)}">${esc(projectName(p.project))}<small>${facts}</small></h3><ul>${shown.map(session).join('')}</ul>${p.sessions.length > FEW ? `<button class="lnk" data-all="${esc(key)}" data-k="a${esc(key)}">${all.has(key) ? 'Show fewer' : `Show all ${p.sessions.length} sessions`}</button>` : ''}</div>`;
    }).join('')}${rest.length ? `<p class="rproj">${made.length ? 'Also at work, without a change to files' : 'No files were changed. Agents were at work'} in ${rest.map((p) => `${p.project ? `<a href="#/sessions?project=${encodeURIComponent(p.project)}">${esc(projectName(p.project))}</a>` : 'no project'} (${plural(p.sessions.length, 'session')})`).join(', ')}.</p>` : ''}</section>`;
  }
  const hanging = () => `<section class="sheet" id="left"><h2>Unfinished work</h2><p class="meta">Closed sessions that stopped before they were done and were not picked up again.</p>${r.hanging.length ? `<ul class="lefts">${(allLeft ? r.hanging : r.hanging.slice(0, FEW_LEFT)).map((s) => `<li><div class="who">${name(s)}<small>${esc(projectName(s.project))}, ${day(s.lastEventMs)} ${hhmm(s.lastEventMs)}</small></div><div class="gist"><strong class="${s.reasons.includes('tests_failed') ? 'bad' : ''}">${reasonsOf(s)}</strong>${s.prompt ? `<small>${esc(s.prompt)}</small>` : ''}</div><div class="do"><button class="btn" data-k="c${esc(s.id)}" data-copy="${esc(resumeCommand(s))}" data-tip="${esc(resumeCommand(s))}">${resumeName(s)}</button></div></li>`).join('')}</ul>${r.hanging.length > FEW_LEFT ? `<button class="lnk" data-left data-k="left">${allLeft ? 'Show fewer' : `Show all ${r.hanging.length}`}</button>` : ''}` : '<p class="empty">Nothing was left unfinished.</p>'}</section>`;
  function waits() {
    const { blockedMs, answers, answersMs, medianMs } = r.waits;
    return `<section class="sheet"><h2>Time agents waited for you</h2><dl class="facts2">
      <div><dt>Blocked on a question or your OK</dt><dd>${blockedMs === null ? '<span class="muted">Not known</span>' : blockedMs ? dur(blockedMs) : 'None'}</dd><small>${blockedMs === null ? 'agentdash did not see any session live in this time.' : 'Only while agentdash was running.'}</small></div>
      <div><dt>From an answer to your next prompt</dt><dd>${answers ? `${dur(medianMs)} as a rule` : '<span class="muted">No follow-up</span>'}</dd><small>${answers ? `${dur(answersMs)} in all, over ${plural(answers, 'answer')}. ` : ''}Breaks over two hours do not count.</small></div></dl></section>`;
  }
  const tooLong = () => (r.tooLong.length ? `<section class="sheet"><h2>Worth splitting up</h2><p class="meta">The memory of these conversations filled up again and again. Each time the agent sums up what came before and loses detail. A new session per task costs less quota.</p><ul class="plain">${r.tooLong.map((s) => `<li>${name(s)}<span>filled up ${s.compactions} times</span></li>`).join('')}</ul></section>` : '');

  function draw() {
    if (!r || !alive) return;
    put($('#period', el), esc(called(r)));
    $('#text', el).disabled = !r.projects.length || !!reading(); // no half report in someone's chat
    put($('#recap', el), `${numbers()}${done()}${hanging()}<div class="duo">${waits()}${tooLong()}</div>`);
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
    else if (b.id === 'older') go(back + 1);
    else if (b.id === 'newer') go(back - 1);
    else if (b.dataset.r && b.dataset.r !== range) { range = b.dataset.r; saved.set('recap', range); go(0); }
    else if (b.dataset.left !== undefined) { allLeft = !allLeft; draw(); }
    else if (b.dataset.all !== undefined) { if (!all.delete(b.dataset.all)) all.add(b.dataset.all); draw(); }
  };
  void load();
  const changed = followReading($('#reading', el), load);
  // A finished period changes only when a session in it goes on; the one that runs is read again every minute.
  const every = setInterval(() => { if (back === 0) void load(); }, 60_000);
  return { changed, stop: () => { alive = false; clearInterval(every); } };
}
