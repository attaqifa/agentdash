/** Where time, tokens and quota went. Every chart has the same numbers as a table. */
import { $, api, big, day, dur, esc, fail, fold, gauge, hhmm, keepFolds, mark, modelName, NAME, num, plural, projectName, put, rateNote, saved, table, usd, versus, well, work } from './lib.js';
import { followReading, reading } from './live.js';
import { morph, redraw } from './motion.js';
import { yearFigure } from './year.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const short = (d) => new Date(`${d}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const legend = (a) => `<div class="key">${a.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</div>`;
/** The agents a chart is about. OpenCode is only named when it was used, in a chart of this range. */
const agentsOf = (days) => Object.keys(NAME).filter((h) => h !== 'opencode' || days.some((d) => d.activeMs[h] || d.tokens[h]));
const colour = (h) => `var(--${h})`;
const legendOf = (list) => legend(list.map((h) => [colour(h), NAME[h]]));
const all = (o) => Object.values(o).reduce((n, v) => n + v, 0);

/** A round step that gives two to four lines. */
function ticks(max, units) {
  const step = units.find((u) => max / u <= 4) ?? units.at(-1) * Math.ceil(max / units.at(-1) / 4);
  const out = [];
  for (let v = 0; v <= max; v += step) out.push(v);
  return out;
}

/** Stacked bars per day: Claude below, the others on top. */
function bars(days, key, W, fmt, units, tip, label) {
  const H = 210;
  const L = 44;
  const floor = H - 24;
  const max = Math.max(units[0], ...days.map((d) => all(d[key])));
  const y = (v) => (v / max) * (floor - 12);
  const step = (W - L) / days.length;
  const w = Math.min(24, Math.max(2, step - 3));
  const every = Math.ceil(days.length / Math.max(2, Math.floor((W - L) / 70)));
  return `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(label)}">${ticks(max, units).map((v) => `<g class="move" data-key="t${v}" style="transform:translateY(${floor - y(v)}px)"><path class="grid" d="M${L} 0H${W}"/><text x="0" y="4">${fmt(v)}</text></g>`).join('')}${days.map((d, i) => {
    const X = L + i * step + (step - w) / 2;
    let top = floor;
    const parts = Object.keys(NAME).filter((h) => d[key][h] > 0).map((h) => {
      const b = y(d[key][h]);
      const height = top === floor ? b : Math.max(1, b - 2); // a gap above the part below
      top -= b;
      return `<rect data-key="${h}" x="${X}" y="${top}" width="${w}" height="${height}" rx="1.500" fill="${colour(h)}"/>`;
    });
    return `<g data-key="${d.day}"><g class="bars" data-in="up">${parts.join('')}</g><rect class="hit" x="${L + i * step}" y="0" width="${step}" height="${floor}" data-tip="${esc(tip(d))}"/>${i % every === 0 ? `<text class="move" style="transform:translateX(${X}px)" y="${H - 4}">${short(d.day)}</text>` : ''}</g>`;
  }).join('')}</svg>`;
}

/** The used share of each 5-hour window, only where a reading exists. */
function quotaChart(u, h, W) {
  const H = 116;
  const L = 44;
  const floor = H - 22;
  const span = u.to - u.from;
  const x = (t) => L + ((t - u.from) / span) * (W - L);
  const y = (p) => floor - (p / 100) * (floor - 6);
  const windows = [];
  for (const q of u.quota.filter((r) => r.harness === h)) {
    const w = windows.at(-1);
    if (w && Math.abs(w.reset - q.resetsAt) < 60_000) w.r.push(q); else windows.push({ reset: q.resetsAt, r: [q] });
  }
  let o = [0, 50, 100].map((p) => `<path class="grid" d="M${L} ${y(p)}H${W}"/><text x="0" y="${y(p) + 4}">${p}%</text>`).join('');
  for (const w of windows) {
    const a = x(Math.max(u.from, w.reset - 5 * 3600e3));
    const b = x(Math.min(u.to, w.reset));
    const top = Math.max(...w.r.map((r) => r.pct));
    const from = `${day(w.reset - 5 * 3600e3)} ${hhmm(w.reset - 5 * 3600e3)}`;
    o += `<rect class="win" data-in="up" data-key="w${Math.round(w.reset / 6e4)}" x="${a}" y="${y(top)}" width="${Math.max(1.5, b - a - 1)}" height="${floor - y(top)}" rx="1" fill="var(--${h})" opacity="${top >= 90 ? 1 : 0.62}"/><rect class="hit" data-key="h${Math.round(w.reset / 6e4)}" x="${a}" y="0" width="${Math.max(4, b - a)}" height="${floor}" data-tip="Window from ${from}\nHighest reading ${Math.round(top)}%, from ${plural(w.r.length, 'reading')}"/>`;
    w.row = [`${NAME[h]}, ${from}`, `${Math.round(top)}%`, w.r.length];
  }
  const n = Math.max(2, Math.min(6, Math.floor((W - L) / 90)));
  for (let i = 0; i < n; i++) { const t = u.from + (span * i) / n; o += `<text x="${x(t)}" y="${H - 4}">${new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</text>`; }
  if (!windows.length) o += `<text x="${L + 12}" y="${y(50) - 6}">No reading of ${NAME[h]} in this range</text>`;
  const high = windows.length ? `${plural(windows.length, 'window')} with a reading, the highest at ${Math.round(Math.max(...windows.flatMap((w) => w.r.map((r) => r.pct))))}%` : 'no reading in this range';
  return { top: windows.length ? Math.max(...windows.flatMap((w) => w.r.map((r) => r.pct))) : null, svg: `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${NAME[h]}: ${high}.">${o}</svg>`, rows: windows.map((w) => w.row).reverse() };
}

/** The totals of the range, each next to what it was in the same time before. */
function totals(a, days) {
  const { total: t } = a;
  const b = reading() ? null : a.before; // half of the logs say nothing about the time before
  const rate = (s) => (s.testsRun ? Math.round((s.testsFailed / s.testsRun) * 100) : null);
  const cell = (name, value, was) => `<div><dt>${name}</dt><dd>${value}</dd>${b ? `<small>${was}</small>` : ''}</div>`;
  const items = [['Agent work', 'activeMs', 'work', work], ['Sessions', 'sessions'], ['Your prompts', 'prompts'], ['Commits', 'commits']];
  return `<dl class="nums six">${items.map(([name, k, f, write]) => cell(name, num(t[k], f), b && versus(t[k], b[k], write))).join('')}${cell('Failed test runs', rate(t) === null ? 'No tests' : `${rate(t)}%`, b && (rate(b) === null ? 'no tests before' : rate(t) === null ? `${rate(b)}% before` : versus(rate(t), rate(b), (v) => `${v}%`)))}</dl><p class="meta">${b ? `Compared with the ${days} days before these.` : reading() ? 'The comparison with the days before follows when all logs are read.' : `Your logs do not go back far enough to compare with the ${days} days before.`}</p>`;
}

/** Some MCP servers only have a number for a name: connectors of the claude.ai account. */
const serverName = (n) => (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(n) ? `<span title="${n}">claude.ai connector ${n.slice(0, 8)}</span>` : esc(n));
function toolTable(list, first, name) {
  const top = list.slice(0, 12);
  return `<div class="scroll"><table class="rows tools"><thead><tr><th>${first}</th><th class="num">Calls</th><th class="num">Failed</th><th class="num" data-tip="Half of the calls were faster">Usual time</th></tr></thead><tbody>${top.map((t) => `<tr data-key="${first} ${t.harness} ${esc(t.name)}"><td class="w">${mark(t.harness)}${name(t.name)}</td><td class="num">${num(t.calls)}</td><td class="num">${t.failed ? `${t.failed.toLocaleString('en-US')} <span class="muted">(${Math.max(1, Math.round((t.failed / t.calls) * 100))}%)</span>` : '<span class="muted">None</span>'}</td><td class="num">${t.medianMs === null ? '<span class="muted">Unknown</span>' : t.medianMs < 1000 ? '&lt; 1s' : dur(t.medianMs)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">None in this range.</td></tr>'}</tbody></table></div>${list.length > top.length ? `<p>and ${list.length - top.length} used less</p>` : ''}`;
}

export function usageScreen(el) {
  let days = Number(saved.get('days', '14'));
  let u = null;
  let more = null; // totals and tools, which take longer to add up
  let year = null;
  let run = 0;
  let alive = true;
  el.innerHTML = `<div class="pagehead"><h1>Usage</h1><div class="seg" id="range" role="group" aria-label="Range">${[7, 14, 30, 90].map((d) => `<button data-d="${d}">${d} days</button>`).join('')}</div><a class="btn" id="csv" download data-tip="One line per day of this range, for a spreadsheet">Export as CSV</a></div><p class="reading" id="reading" hidden></p><p class="trouble" id="fail" hidden></p><p class="lede" id="lede">Adding up your logs</p><section class="sheet" id="totals" aria-label="Totals" hidden></section><div class="charts" id="charts"></div>`;
  const press = () => { for (const b of el.querySelectorAll('#range button')) b.setAttribute('aria-pressed', Number(b.dataset.d) === days); $('#csv', el).href = `/api/export/days.csv?days=${days}`; };
  press();
  keepFolds(el);

  function draw() {
    if (!u || !alive) return;
    const box = $('#charts', el);
    const full = box.clientWidth;
    const pad = innerWidth <= 640 ? 30 : 42;
    const one = innerWidth <= 1240; // one column
    const col = (n) => Math.floor(one ? full - pad : ((full - 220) / 12) * n + 20 * (n - 1) - pad);
    const half = Math.floor(one ? full - pad : (full - pad - 32) / 2); // inside a fold
    const sum = (f) => u.days.reduce((n, d) => n + f(d), 0);
    const agents = agentsOf(u.days);
    const names = agents.map((h) => NAME[h]);
    const both = (k) => sum((d) => all(d[k]));
    const list = (k, write) => agents.map((h) => `${NAME[h]} ${write(sum((d) => d[k][h]))}`).join(', ').replace(/, ([^,]*)$/, ' and $1');
    const active = both('activeMs');
    const top = u.projects[0];
    morph($('#lede', el), active ? `In the last ${days} days your agents worked <b>${work(active)}</b>${top?.activeMs ? `, most of it in <b>${esc(projectName(top.project))}</b> (${work(top.activeMs)})` : ''}. They changed ${num(sum((d) => d.linesAdded) + sum((d) => d.linesRemoved))} lines.` : `No agent worked in the last ${days} days.`);
    const H = 3600e3;
    let o = `<figure class="c7"><h2>Work per day</h2><p>Hours in which an agent was busy. Two agents at the same time count twice.</p>${legendOf(agents)}${bars(u.days, 'activeMs', col(7), (v) => `${v / H}h`, [H, 2 * H, 3 * H, 6 * H, 12 * H, 24 * H], (d) => `${short(d.day)}\n${agents.map((h) => `${NAME[h]} ${work(d.activeMs[h])}\n`).join('')}${plural(d.prompts, 'prompt')}, ${plural(d.testsRun, 'test run')}, ${d.testsFailed} failed`, `Agent work per day: ${list('activeMs', work)} in ${days} days.`)}${table(['Day', ...names, 'Prompts', 'Lines', 'Tests failed'], [...u.days].reverse().map((d) => [short(d.day), ...agents.map((h) => work(d.activeMs[h])), d.prompts, `+${d.linesAdded} -${d.linesRemoved}`, `${d.testsFailed} of ${d.testsRun}`]), 'Work per day')}</figure>`;
    const mx = Math.max(1, ...u.projects.map((p) => p.activeMs));
    const pname = (p) => (p.project ? `<a class="linkb" href="#/sessions?project=${encodeURIComponent(p.project)}" title="${esc(p.project)}">${esc(projectName(p.project))}</a>` : 'No project');
    const bar = (p) => `<td class="barc"><i data-in="right" style="width:${(p.activeMs / mx) * 100}%"></i></td>`;
    o += `<figure class="c5"><h2>Most work went into</h2><p>Projects by hours of agent work.</p><table class="rows top5"><thead class="vh"><tr><th>Project</th><th></th><th>Work</th></tr></thead><tbody>${u.projects.slice(0, 6).map((p) => `<tr data-key="t ${esc(p.project)}"><td>${pname(p)}</td>${bar(p)}<td class="num">${num(p.activeMs, 'work')}</td></tr>`).join('') || '<tr><td class="empty" colspan="3">No project in this range.</td></tr>'}</tbody></table></figure>`;
    // Everything else is closed: its line says what is in it.
    const priced = u.pricedUsd ? `, worth ${usd(u.pricedUsd)} at list price` : '';
    const cache = more && more.cached !== null ? ` ${Math.round(more.cached * 100)}% of what they read was read before and came from a cache, which costs less.` : '';
    let f = fold('tokens', 'coins', 'Tokens and cost', `${big(both('tokens'))} tokens${priced}`, `<p class="meta">Tokens are the pieces of text the models read and write; your quota is counted in them.${cache}</p><div class="in2"><figure><h3>Tokens per day</h3>${legendOf(agents)}${bars(u.days, 'tokens', half, (v) => (v ? `${v / 1e6}M` : '0'), [1e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8], (d) => `${short(d.day)}\n${agents.map((h) => `${NAME[h]} ${big(d.tokens[h])}`).join('\n')}`, `Tokens per day: ${list('tokens', big)} in ${days} days.`)}${table(['Day', ...names], [...u.days].reverse().map((d) => [short(d.day), ...agents.map((h) => big(d.tokens[h]))]), 'Tokens per day')}</figure><figure><h3>By model</h3><p>What these tokens cost at list price. With a subscription you do not pay this.${rateNote()}</p><div class="scroll"><table class="rows"><thead><tr><th>Model</th><th class="num">Tokens</th><th class="num">List price</th></tr></thead><tbody>${u.models.slice(0, 10).map((m) => `<tr data-key="m ${m.harness} ${esc(m.model)}"><td title="${esc(m.model)}">${mark(m.harness)}${esc(modelName(m.model))}</td><td class="num">${num(m.tokens, 'big')}</td><td class="num">${m.usd === null ? '<span class="muted">Not known</span>' : num(m.usd, 'usd')}</td></tr>`).join('')}<tr class="total"><td>Together</td><td class="num">${num(both('tokens'), 'big')}</td><td class="num">${num(u.pricedUsd, 'usd')}</td></tr></tbody></table></div>${u.unpriced.length ? `<p>Without ${esc(u.unpriced.map(modelName).join(', '))}.</p>` : ''}</figure></div>`, both('tokens') ? `<span class="share">${agents.map((h) => `<i style="flex:${sum((d) => d.tokens[h])};background:${colour(h)}"></i>`).join('')}</span>` : '');
    const [a, b] = ['claude', 'codex'].map((h) => quotaChart(u, h, full - pad));
    const high = [['Claude', a.top], ['Codex', b.top]].filter((x) => x[1] !== null);
    const most = Math.max(0, ...high.map((x) => x[1]));
    f += fold('quota', 'gauge', 'Quota', high.length ? `Highest: ${high.map(([n, v]) => `${n} ${Math.round(v)}%`).join(', ')} of a 5-hour limit` : 'Not known in this range', `<figure><p>Your plan allows a certain amount every 5 hours. Each bar is one such window, and its height is how much of it was used. Gaps are times without a reading.</p>${legendOf(['claude'])}${a.svg}${legendOf(['codex'])}${b.svg}${table(['5 hours from', 'Highest', 'Readings'], [...a.rows, ...b.rows], 'Quota')}</figure>`, high.length ? gauge(most, null, '') : '');
    if (more) {
      const t1 = more.tools[0];
      const tm = t1?.calls ?? 1;
      f += fold('tools', 'tool', 'Tools and MCP servers', t1 ? `${esc(t1.name)} was used most, ${plural(t1.calls, 'time')}` : 'None used in this range', `<p class="meta">What the agents used to do their work, how often it failed, and how long it took.</p><div class="in2"><figure><h3>Built-in tools</h3>${toolTable(more.tools, 'Tool', esc)}</figure><figure><h3>MCP servers</h3><p>Tools you connected yourself. All tools of a server together.</p>${toolTable(more.servers, 'Server', serverName)}</figure></div>`, `<span class="mini3">${more.tools.slice(0, 3).map((t) => `<i style="width:${Math.max(4, (t.calls / tm) * 100)}%"></i>`).join('')}</span>`);
    }
    const wide = full - pad;
    const cw = (wide - 36) / 24;
    const mh = Math.max(1, ...u.heat.flat());
    const peak = u.heat.flat().indexOf(mh);
    const busiest = peak < 0 ? '' : `${DAYS[Math.floor(peak / 24)]} at ${String(peak % 24).padStart(2, '0')}:00`;
    const dm = Math.max(1, ...u.days.map((d) => all(d.activeMs)));
    const heat = `<figure><h3>By hour of the week</h3><p>The last ${days} days. The stronger the shade, the more minutes of work.</p><svg viewBox="0 0 ${wide} 196" height="196" role="img" aria-label="Minutes of agent work for every hour of the week.${busiest ? ` The most is on ${busiest}, ${plural(mh, 'minute')}.` : ''}">${u.heat.map((r, d) => `<text x="0" y="${d * 25 + 16}">${DAYS[d]}</text>${r.map((v, h) => `<rect class="cell" data-in="fade" x="${36 + h * cw}" y="${d * 25}" width="${Math.max(1, cw - 2)}" height="23" rx="2" fill="color-mix(in srgb,var(--ink) ${v ? Math.round(10 + (v / mh) * 78) : 3}%,var(--land))" data-tip="${DAYS[d]} ${String(h).padStart(2, '0')}:00\n${plural(v, 'minute')}"/>`).join('')}`).join('')}${[0, 6, 12, 18].map((h) => `<text x="${36 + h * cw}" y="191">${String(h).padStart(2, '0')}:00</text>`).join('')}</svg>${table(['Day', ...Array.from({ length: 24 }, (_, h) => h)], u.heat.map((r, d) => [DAYS[d], ...r]), 'When agents work')}</figure>`;
    f += fold('when', 'calendar', 'When agents work', `${busiest ? `Busiest hour: ${busiest}` : 'No work in this range'}${year?.streak > 1 ? `; ${year.streak} days in a row now` : ''}`, `${year ? yearFigure(year, full - pad, table) : ''}${heat}`, `<span class="cells">${u.days.slice(-14).map((d) => `<i style="opacity:${(0.12 + (0.88 * all(d.activeMs)) / dm).toFixed(2)}"></i>`).join('')}</span>`);
    f += fold('projects', 'folder', 'All projects in detail', plural(u.projects.length, 'project'), `<div class="scroll"><table class="rows"><thead><tr><th>Project</th><th></th><th class="num">Work</th><th class="num">Sessions</th><th class="num">Lines changed</th><th class="num">Tokens</th></tr></thead><tbody>${u.projects.map((p) => `<tr data-key="p ${esc(p.project)}"><td>${pname(p)}</td>${bar(p)}<td class="num">${num(p.activeMs, 'work')}</td><td class="num">${num(p.sessions)}</td><td class="num">${p.linesAdded || p.linesRemoved ? `+${big(p.linesAdded)}${p.linesRemoved ? ` -${big(p.linesRemoved)}` : ''}` : 'None'}</td><td class="num">${num(p.tokens, 'big')}</td></tr>`).join('')}</tbody></table></div>`);
    o += `<section class="c12 sheet folds" aria-label="More about this time">${f}</section>`;
    if (more) {
      $('#totals', el).hidden = false;
      morph($('#totals', el), totals(more, days));
    }
    redraw(box, o);
  }
  /** The charts first, then what takes longer. The year changes slowly, so it is asked for only now and then. */
  let ticks1 = 0;
  async function load(all = true) {
    const mine = ++run;
    const get = async (path, use) => { const v = await api(path); if (!alive || mine !== run) return false; use(v); draw(); return true; };
    try {
      if (!(await get(`/api/usage?days=${days}`, (v) => { u = v; }))) return;
      if (!all) { if (more) well($('#fail', el)); return; }
      if (!(await get(`/api/analytics?days=${days}`, (v) => { more = v; }))) return;
      if (await get('/api/year', (v) => { year = v; })) well($('#fail', el));
    } catch (e) {
      if (!alive || mine !== run) return;
      if (!u) $('#lede', el).textContent = '';
      fail($('#fail', el), u ? 'Some of the numbers could not be loaded.' : 'The numbers could not be loaded.', e, load);
    }
  }
  $('#range', el).onclick = (e) => { const b = e.target.closest('button'); if (b) { days = Number(b.dataset.d); saved.set('days', b.dataset.d); more = null; press(); void load(); } };
  void load();
  const changed = followReading($('#reading', el), load);
  // Totals over days do not need every step; a refresh a minute is enough.
  const every = setInterval(() => void load(++ticks1 % 5 === 0 || !year), 60_000);
  return { changed, resize: draw, stop: () => { alive = false; clearInterval(every); } };
}
