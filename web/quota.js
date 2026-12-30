/** The quota at the foot of the sidebar. An old reading is shown as old, never as the current state. */
import { day, dur, esc, gauge, hhmm, mark, NAME, titleOf } from './lib.js';

const SPAN = { five_hour: '5-hour window', seven_day: 'week' };
const when = (t) => (day(t) === 'Today' ? hhmm(t) : `${day(t)} ${hhmm(t)}`);

/** What is known of a window that has reset: that it was full, or when it was last read. */
const past = (w, window) => (w.wasFull ? `${window === 'five_hour' ? '5-hour' : 'weekly'} limit reached ${when(w.observedAt)}, reset since.` : `last read ${when(w.observedAt)}, reset since.`);
const upper = (s) => s[0].toUpperCase() + s.slice(1);
const newest = (l) => l.reduce((a, b) => (b.w.observedAt > a.w.observedAt ? b : a));

function line(w, window) {
  const passed = w.elapsedFraction === null ? null : w.elapsedFraction * 100;
  const tip = [w.limitHit ? 'Limit reached.' : `${Math.round(w.usedPct)}% of the ${SPAN[window]} used${passed === null ? '' : `, ${Math.round(passed)}% of its time passed (the upright line)`}.`,
    w.resetsAt ? `Resets ${when(w.resetsAt)}.` : '', w.projection ? `At this pace you reach the limit at ${hhmm(w.projection.hitsAt)}.` : '',
    `Read ${dur(w.ageMs)} ago.`].filter(Boolean).join('\n');
  return `<span class="${w.stale ? 'old' : ''}">${window === 'five_hour' ? '5 hours' : 'Week'}</span>${gauge(w.usedPct, passed, tip)}<b class="${w.usedPct >= 90 || w.projection ? 'bad' : ''}">${Math.round(w.usedPct)}%</b>`;
}

export function quotaHtml(strip) {
  if (!strip) return '';
  const known = strip.map((h) => [h, Object.entries(h.windows).filter((w) => w[1] && w[1].usedPct !== null)]).filter((h) => h[1].length);
  const last = Math.max(0, ...strip.flatMap((h) => Object.values(h.windows)).map((w) => w?.observedAt ?? 0));
  if (!known.length) {
    const gone = strip.flatMap((h) => Object.entries(h.windows).filter((w) => w[1]).map(([k, w]) => ({ h: h.harness, k, w })));
    const n = gone.length ? newest(gone) : null;
    return `<h2>Quota</h2><p>${n ? (n.w.wasFull ? `${NAME[n.h]}: ${past(n.w, n.k)}` : upper(past(n.w, n.k))) : 'Never read yet.'} <a href="#/settings?part=connections">Connect</a></p>`;
  }
  const stale = known.every((h) => h[1].every((w) => w[1].stale));
  return `<h2>Quota</h2>${known.map(([h, w]) => `<div class="q1"><span class="who">${mark(h.harness)}${NAME[h.harness]}</span>${w.map(([k, v]) => line(v, k)).join('')}</div>`).join('')}${stale ? `<p>Last read ${when(last)}. <a href="#/settings?part=connections">Connect live quota</a></p>` : ''}`;
}

const pct = (n) => (n < 1 ? 'under 1%' : `${Math.round(n)}%`);
/** Which sessions used a window most, in one sentence. */
function users(u, before) {
  if (!u?.top.length) return '';
  const list = (x) => x?.top.map((s) => s.id).sort().join();
  if (before && list(before) === list(u)) return `<small class="users" data-tip="${esc(u.top.map((s) => `${titleOf(s)} ${pct(s.pct)}`).join('\n'))}">Used by the same sessions.</small>`;
  const rest = [u.others >= 0.5 ? `, other sessions ${pct(u.others)}` : '', u.elsewhere >= 0.5 ? `, the web or another computer ${pct(u.elsewhere)}` : ''].join('');
  return `<small class="users" data-tip="An estimate: every rise of the quota is split by the tokens that the sessions used during it.">Used by ${u.top.map((s) => `<a href="#/s/${encodeURIComponent(s.id)}">${esc(titleOf(s))}</a> ${pct(s.pct)}`).join(', ')}${rest}.</small>`;
}

/** The quota on the first page: every window with its reset, and when it runs out if it goes on like this. */
export function quotaPanel(strip, use = []) {
  const rows = strip.flatMap((h) => Object.entries(h.windows).filter((w) => w[1]).map(([k, w]) => ({ h: h.harness, k, w })));
  if (!rows.length) return '<h2>Quota</h2><p class="empty">Never read yet. <a href="#/settings?part=connections">Connect it in Settings</a></p>';
  // A window that has reset has no number any more, so one quiet line tells what was known last.
  const known = rows.filter((r) => r.w.usedPct !== null);
  const gone = Object.keys(NAME).map((h) => rows.filter((r) => r.h === h && r.w.usedPct === null)).filter((l) => l.length).map((l) => {
    const n = newest(l);
    const partly = known.some((r) => r.h === n.h) && !n.w.wasFull;
    return `${NAME[n.h]}${partly ? `, ${n.k === 'five_hour' ? '5 hours' : 'week'}` : ''}: ${past(n.w, n.k)}`;
  });
  return `<h2>Quota</h2>${known.map(({ h, k, w }, i) => {
    const useOf = (r) => use.find((u) => u.harness === r?.h && u.window === r.k);
    const above = known[i - 1]?.h === h ? useOf(known[i - 1]) : null;
    const head = `<span>${mark(h)}${NAME[h]}, ${k === 'five_hour' ? '5 hours' : 'week'}</span>`;
    const passed = w.elapsedFraction === null ? null : w.elapsedFraction * 100;
    const say = w.limitHit ? '<span class="bad">Limit reached.</span>' : w.projection ? `<span class="bad">Runs out around ${when(w.projection.hitsAt)} at this pace.</span>` : '';
    return `<div class="q2 ${w.stale ? 'old' : ''}"><div>${head}<b class="${w.usedPct >= 90 || w.projection ? 'bad' : ''}">${Math.round(w.usedPct)}% used</b></div>${gauge(w.usedPct, passed, passed === null ? '' : `${Math.round(passed)}% of the time has passed (the upright line)`)}<small>${say} ${w.resetsAt ? `Resets ${when(w.resetsAt)}.` : ''}${w.stale ? ` Read ${dur(w.ageMs)} ago.` : ''}</small>${users(useOf({ h, k }), above)}</div>`;
  }).join('')}${gone.length ? `<p class="meta">${known.length ? '' : 'No current reading. '}${gone.join(' ')}</p>` : ''}${rows.every((r) => r.w.stale || r.w.usedPct === null) ? '<p class="meta"><a href="#/settings?part=connections">Connect live quota</a></p>' : ''}`;
}
