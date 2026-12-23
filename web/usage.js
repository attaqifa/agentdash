/** Where time, tokens and quota went. Every chart has the same numbers as a table. */
import { $, api, big, day, dur, esc, hhmm, mark, modelName, NAME, num, plural, projectName, put, saved } from './lib.js';
import { morph, redraw } from './motion.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const short = (d) => new Date(`${d}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const table = (head, rows) => `<details><summary>Show as a table</summary><div class="scroll"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
const legend = (a) => `<div class="key">${a.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('')}</div>`;
const HARNESS = [['var(--claude)', 'Claude'], ['var(--codex)', 'Codex']];

/** A round step that gives two to four lines. */
function ticks(max, units) {
  const step = units.find((u) => max / u <= 4) ?? units.at(-1) * Math.ceil(max / units.at(-1) / 4);
  const out = [];
  for (let v = 0; v <= max; v += step) out.push(v);
  return out;
}

/** Stacked bars per day: Claude below, Codex on top. */
function bars(days, key, W, fmt, units, tip) {
  const H = 210;
  const L = 44;
  const floor = H - 24;
  const max = Math.max(units[0], ...days.map((d) => d[key].claude + d[key].codex));
  const y = (v) => (v / max) * (floor - 12);
  const step = (W - L) / days.length;
  const w = Math.min(24, Math.max(2, step - 3));
  const every = Math.ceil(days.length / Math.max(2, Math.floor((W - L) / 70)));
  return `<svg viewBox="0 0 ${W} ${H}" height="${H}">${ticks(max, units).map((v) => `<g class="move" data-key="t${v}" style="transform:translateY(${floor - y(v)}px)"><path class="grid" d="M${L} 0H${W}"/><text x="0" y="4">${fmt(v)}</text></g>`).join('')}${days.map((d, i) => {
    const X = L + i * step + (step - w) / 2;
    const a = y(d[key].claude);
    const b = y(d[key].codex);
    return `<g data-key="${d.day}"><g class="bars" data-in="up">${a > 0 ? `<rect data-key="a" x="${X}" y="${floor - a}" width="${w}" height="${a}" rx="1.500" fill="var(--claude)"/>` : ''}${b > 0 ? `<rect data-key="b" x="${X}" y="${floor - a - b}" width="${w}" height="${Math.max(1, b - (a > 0 ? 2 : 0))}" rx="1.500" fill="var(--codex)"/>` : ''}</g><rect class="hit" x="${L + i * step}" y="0" width="${step}" height="${floor}" data-tip="${esc(tip(d))}"/>${i % every === 0 ? `<text class="move" style="transform:translateX(${X}px)" y="${H - 4}">${short(d.day)}</text>` : ''}</g>`;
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
  return { svg: `<svg viewBox="0 0 ${W} ${H}" height="${H}">${o}</svg>`, rows: windows.map((w) => w.row).reverse() };
}

export function usageScreen(el) {
  let days = Number(saved.get('days', '14'));
  let u = null;
  let alive = true;
  el.innerHTML = `<div class="pagehead"><h1>Usage</h1><div class="seg" id="range" role="group" aria-label="Range">${[7, 14, 30, 90].map((d) => `<button data-d="${d}">${d} days</button>`).join('')}</div></div><p class="lede" id="lede">Adding up your logs</p><div class="charts" id="charts"></div>`;
  const press = () => { for (const b of el.querySelectorAll('#range button')) b.setAttribute('aria-pressed', Number(b.dataset.d) === days); };
  press();

  function draw() {
    if (!u || !alive) return;
    const box = $('#charts', el);
    const full = box.clientWidth;
    const col = (n) => (innerWidth <= 1180 ? full : Math.floor(((full - 440) / 12) * n + 40 * (n - 1)));
    const sum = (f) => u.days.reduce((n, d) => n + f(d), 0);
    const both = (k) => sum((d) => d[k].claude + d[k].codex);
    const active = both('activeMs');
    const top = u.projects[0];
    const runs = sum((d) => d.testsRun);
    const failed = sum((d) => d.testsFailed);
    morph($('#lede', el), active ? `In the last ${days} days your agents worked <b>${active < 36e5 ? num(active, 'dur') : `${num(Math.round(active / 36e5))} hours`}</b> in ${plural(u.sessions, 'session')}${top?.activeMs ? `, most of it in <b>${esc(projectName(top.project))}</b> (${dur(top.activeMs)})` : ''}. They changed ${num(sum((d) => d.linesAdded) + sum((d) => d.linesRemoved))} lines, and ${runs ? `${failed} of ${plural(runs, 'test run')} failed` : 'ran no tests'}.` : `No agent worked in the last ${days} days.`);
    const H = 3600e3;
    let o = `<figure class="c7"><h2>Agent work per day</h2><p>Hours in which an agent was busy. Two agents at once count twice.</p>${legend(HARNESS)}${bars(u.days, 'activeMs', col(7), (v) => `${v / H}h`, [H, 2 * H, 3 * H, 6 * H, 12 * H], (d) => `${short(d.day)}\nClaude ${dur(d.activeMs.claude)}\nCodex ${dur(d.activeMs.codex)}\n${plural(d.prompts, 'prompt')}, ${plural(d.testsRun, 'test run')}, ${d.testsFailed} failed`)}${table(['Day', 'Claude', 'Codex', 'Prompts', 'Lines', 'Tests failed'], [...u.days].reverse().map((d) => [short(d.day), dur(d.activeMs.claude), dur(d.activeMs.codex), d.prompts, `+${d.linesAdded} -${d.linesRemoved}`, `${d.testsFailed} of ${d.testsRun}`]))}</figure>`;
    o += `<figure class="c5"><h2>Tokens per day</h2><p>Input, output and cache together.</p>${legend(HARNESS)}${bars(u.days, 'tokens', col(5), (v) => (v ? `${v / 1e6}M` : '0'), [1e6, 5e6, 1e7, 2.5e7, 5e7, 1e8, 2.5e8], (d) => `${short(d.day)}\nClaude ${big(d.tokens.claude)}\nCodex ${big(d.tokens.codex)}`)}${table(['Day', 'Claude', 'Codex'], [...u.days].reverse().map((d) => [short(d.day), big(d.tokens.claude), big(d.tokens.codex)]))}</figure>`;
    const mx = Math.max(1, ...u.projects.map((p) => p.activeMs));
    o += `<figure class="c7"><h2>Projects</h2><p>By hours of agent work.</p><div class="scroll"><table class="rows"><thead><tr><th>Project</th><th></th><th class="num">Work</th><th class="num">Sessions</th><th class="num">Lines</th><th class="num">Tokens</th></tr></thead><tbody>${u.projects.slice(0, 10).map((p) => `<tr data-key="p ${esc(p.project)}"><td>${p.project ? `<a class="linkb" href="#/sessions?project=${encodeURIComponent(p.project)}" title="${esc(p.project)}">${esc(projectName(p.project))}</a>` : 'No project'}</td><td class="barc"><i data-in="right" style="width:${(p.activeMs / mx) * 100}%"></i></td><td class="num">${num(p.activeMs, 'dur')}</td><td class="num">${num(p.sessions)}</td><td class="num">${p.linesAdded || p.linesRemoved ? `+${big(p.linesAdded)}${p.linesRemoved ? ` -${big(p.linesRemoved)}` : ''}` : 'None'}</td><td class="num">${num(p.tokens, 'big')}</td></tr>`).join('')}</tbody></table></div>${u.projects.length > 10 ? `<p>and ${u.projects.length - 10} smaller ones</p>` : ''}</figure>`;
    const W5 = col(5);
    const cw = (W5 - 36) / 24;
    const mh = Math.max(1, ...u.heat.flat());
    o += `<figure class="c5"><h2>When agents work</h2><p>The stronger the colour, the more minutes.</p><svg viewBox="0 0 ${W5} 196" height="196">${u.heat.map((r, d) => `<text x="0" y="${d * 25 + 16}">${DAYS[d]}</text>${r.map((v, h) => `<rect class="cell" data-in="fade" x="${36 + h * cw}" y="${d * 25}" width="${Math.max(1, cw - 2)}" height="23" rx="2" fill="color-mix(in srgb,var(--ink) ${v ? Math.round(10 + (v / mh) * 78) : 3}%,var(--land))" data-tip="${DAYS[d]} ${String(h).padStart(2, '0')}:00\n${plural(v, 'minute')}"/>`).join('')}`).join('')}${[0, 6, 12, 18].map((h) => `<text x="${36 + h * cw}" y="191">${String(h).padStart(2, '0')}:00</text>`).join('')}</svg>${table(['Day', ...Array.from({ length: 24 }, (_, h) => h)], u.heat.map((r, d) => [DAYS[d], ...r]))}</figure>`;
    const W7 = col(7);
    const [a, b] = ['claude', 'codex'].map((h) => quotaChart(u, h, W7));
    o += `<figure class="c7"><h2>5-hour quota</h2><p>The highest reading in each window. A gap means nothing was read, not that nothing was used.</p>${legend([HARNESS[0]])}${a.svg}${legend([HARNESS[1]])}${b.svg}${table(['Window', 'Highest', 'Readings'], [...a.rows, ...b.rows])}</figure>`;
    o += `<figure class="c5"><h2>Models</h2><p>API value is the list price of the tokens. A subscription does not charge this.</p><div class="scroll"><table class="rows"><thead><tr><th>Model</th><th class="num">Tokens</th><th class="num">API value</th></tr></thead><tbody>${u.models.slice(0, 10).map((m) => `<tr data-key="m ${m.harness} ${esc(m.model)}"><td title="${esc(m.model)}">${mark(m.harness)}${esc(modelName(m.model))}</td><td class="num">${num(m.tokens, 'big')}</td><td class="num">${m.usd === null ? '<span class="muted">No public price</span>' : num(m.usd, 'usd')}</td></tr>`).join('')}<tr class="total"><td>Together</td><td class="num">${num(both('tokens'), 'big')}</td><td class="num">${num(u.pricedUsd, 'usd')}</td></tr></tbody></table></div>${u.unpriced.length ? `<p>Without ${esc(u.unpriced.map(modelName).join(', '))}.</p>` : ''}</figure>`;
    if (u.failing.length) o += `<figure class="c12"><h2>Commands that kept failing</h2><p>The exact same command, failed more than once.</p><div class="scroll"><table class="rows"><thead><tr><th>Command</th><th class="num">Failed</th><th class="num">Runs</th><th class="num">Sessions</th></tr></thead><tbody>${u.failing.map((f) => `<tr data-key="f ${esc(f.command)}"><td class="w"><a class="linkb mono" href="#/sessions?q=${encodeURIComponent(f.command.split('\n')[0].slice(0, 60))}" data-tip="${esc(f.command)}">${esc((f.label ?? f.command.split('\n')[0]).slice(0, 110))}</a></td><td class="num bad">${f.failed}</td><td class="num">${f.runs}</td><td class="num">${f.sessions}</td></tr>`).join('')}</tbody></table></div></figure>`;
    redraw(box, o);
  }
  async function load() {
    try { const v = await api(`/api/usage?days=${days}`); if (alive) { u = v; draw(); } } catch (e) { put($('#lede', el), esc(e.message)); }
  }
  $('#range', el).onclick = (e) => { const b = e.target.closest('button'); if (b) { days = Number(b.dataset.d); saved.set('days', b.dataset.d); press(); void load(); } };
  void load();
  // Totals over days do not need every step; a refresh a minute is enough.
  const every = setInterval(load, 60_000);
  return { resize: draw, stop: () => { alive = false; clearInterval(every); } };
}
