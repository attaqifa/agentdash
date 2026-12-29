/** The quota at the foot of the sidebar. An old reading is shown as old, never as the current state. */
import { day, dur, gauge, hhmm, mark, NAME } from './lib.js';

const SPAN = { five_hour: '5-hour window', seven_day: 'week' };
const when = (t) => (day(t) === 'Today' ? hhmm(t) : `${day(t)} ${hhmm(t)}`);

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
  if (!known.length) return `<h2>Quota</h2><p>${last ? `Last read ${when(last)}, reset since.` : 'Never read yet.'} <a href="#/settings">Connect</a></p>`;
  const stale = known.every((h) => h[1].every((w) => w[1].stale));
  return `<h2>Quota</h2>${known.map(([h, w]) => `<div class="q1"><span class="who">${mark(h.harness)}${NAME[h.harness]}</span>${w.map(([k, v]) => line(v, k)).join('')}</div>`).join('')}${stale ? `<p>Last read ${when(last)}. <a href="#/settings">Connect live quota</a></p>` : ''}`;
}

/** The quota on the first page: every window with its reset, and when it runs out if it goes on like this. */
export function quotaPanel(strip) {
  const rows = strip.flatMap((h) => Object.entries(h.windows).filter((w) => w[1]).map(([k, w]) => ({ h: h.harness, k, w })));
  if (!rows.length) return '<h2>Quota</h2><p class="empty">Never read yet. <a href="#/settings">Connect it in Settings</a></p>';
  return `<h2>Quota</h2>${rows.map(({ h, k, w }) => {
    const head = `<span>${mark(h)}${NAME[h]}, ${k === 'five_hour' ? '5 hours' : 'week'}</span>`;
    if (w.usedPct === null) return `<div class="q2"><div>${head}<b class="muted">Reset</b></div><small>Reset since the last reading, ${when(w.observedAt)}.</small></div>`;
    const passed = w.elapsedFraction === null ? null : w.elapsedFraction * 100;
    const say = w.limitHit ? '<span class="bad">Limit reached.</span>' : w.projection ? `<span class="bad">Runs out around ${when(w.projection.hitsAt)} at this pace.</span>` : '';
    return `<div class="q2 ${w.stale ? 'old' : ''}"><div>${head}<b class="${w.usedPct >= 90 || w.projection ? 'bad' : ''}">${Math.round(w.usedPct)}% used</b></div>${gauge(w.usedPct, passed, passed === null ? '' : `${Math.round(passed)}% of the time has passed (the upright line)`)}<small>${say} ${w.resetsAt ? `Resets ${when(w.resetsAt)}.` : ''}${w.stale ? ` Read ${dur(w.ageMs)} ago.` : ''}</small></div>`;
  }).join('')}${rows.every((r) => r.w.stale) ? '<p class="meta"><a href="#/settings">Connect live quota</a></p>' : ''}`;
}
