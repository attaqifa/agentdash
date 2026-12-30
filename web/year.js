/** The last year as one square per day, and the days in a row with agent work. */
import { big, plural, work as hours } from './lib.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const date = (d, o) => new Date(`${d}T12:00`).toLocaleDateString('en-GB', o);
const LEFT = 34;

/** `y` is what /api/year says, `W` the width in pixels. A narrow window shows only the latest weeks. */
export function yearFigure(y, W, table) {
  const weeks = Array.from({ length: Math.ceil(y.days.length / 7) }, (_, i) => y.days.slice(i * 7, i * 7 + 7));
  const n = Math.max(4, Math.min(weeks.length, Math.floor((W - LEFT) / 12)));
  const shown = weeks.slice(-n);
  const step = Math.min(22, (W - LEFT) / n);
  const size = step - 3;
  // One very long day must not make all the others pale.
  const work = shown.flat().map((d) => d.activeMs).filter(Boolean).sort((a, b) => a - b);
  const full = work[Math.floor((work.length - 1) * 0.9)] ?? 1;
  const shade = (d) => (d.activeMs ? Math.round(14 + Math.min(1, d.activeMs / full) * 74) : 4);
  let month = '';
  let free = 0;
  const cells = shown.map((w, i) => {
    const x = LEFT + i * step;
    const m = date(w[0].day, { month: 'short' });
    const label = m !== month && x >= free && x < W - 24;
    if (label) free = x + 34;
    month = m;
    return `${label ? `<text x="${x}" y="11">${m}</text>` : ''}${w.map((d, k) => {
      const none = y.since === null || d.day < y.since;
      return `<rect class="cell" x="${x}" y="${20 + k * step}" width="${size}" height="${size}" rx="2.500" ${none ? 'fill="none" stroke="var(--line)"' : `fill="color-mix(in srgb,var(--ink) ${shade(d)}%,var(--land))"`} data-tip="${date(d.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}\n${none ? 'Before your first log' : d.activeMs ? `${hours(d.activeMs)} of agent work\n${plural(d.prompts, 'prompt')}, ${big(d.tokens)} tokens` : 'No agent work'}"/>`;
    }).join('')}`;
  }).join('');
  const H = Math.ceil(20 + 7 * step);
  const facts = y.worked ? `Agents worked on ${plural(y.worked, 'day')}. The longest run was ${plural(y.best, 'day')} in a row${y.streak ? `, and the current one is at ${y.streak}` : ''}.` : 'No agent work yet.';
  return `<figure><h3>${n < weeks.length ? `The last ${n} weeks` : 'The last year'}</h3><p>${facts} The stronger the shade, the more work that day.</p><svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${facts}">${[0, 2, 4, 6].map((k) => `<text x="0" y="${20 + k * step + size * 0.78}">${DAYS[k]}</text>`).join('')}${cells}</svg>${table(['Day', 'Work', 'Prompts', 'Tokens'], y.days.filter((d) => d.activeMs || d.prompts).reverse().map((d) => [date(d.day, { day: 'numeric', month: 'short', year: 'numeric' }), hours(d.activeMs), d.prompts, big(d.tokens)]), 'Agent work per day in the last year')}</figure>`;
}
