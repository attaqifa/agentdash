/** The conversation of a session with the work in between: what was said, and what was done before the next words. */
import { dur, esc, hhmm, lines, plural } from './lib.js';
import { checksOf, checkWord, icon, kindClass, outcome, plain, short, sum } from './chapters.js';
import { answerHtml } from './evidence.js';

const LONG = 6000;
/** The newest work is open by itself, unless it is so long that it would push the answer away. */
const SHORT = 12;
function row(x, t, step) {
  const run = x.e > t;
  const end = x.wants ? '' : run ? 'running' : x.result === 'failed' ? '<em class="bad">failed</em>' : x.kind === 'check' && x.result === 'ok' ? '<em class="good">passed</em>' : lines(x.linesAdded, x.linesRemoved) || (x.e - x.t >= 1000 ? short(x.e - x.t) : '');
  return `<button data-go="${esc(x.key)}" data-k="t${esc(x.key)}" ${x.key === step ? 'aria-current="step"' : ''}>${icon(run && x.kind === 'check' ? 'command' : kindClass(x))}<span>${esc(plain(x))}</span><small>${end}</small></button>`;
}
/** The steps between two messages, as one line that opens. A few steps are simply shown. */
function work(steps, t, step, open, newest) {
  const body = steps.map((x) => row(x, t, step)).join('');
  if (steps.length < 4) return `<div class="did">${body}</div>`;
  const id = steps[0].key;
  const checks = [...checksOf(steps, t).values()];
  const wrong = checks.find((x) => x.result === 'failed') ?? checks[0];
  const end = Math.min(t, Math.max(...steps.map((x) => x.e)));
  const facts = [plural(steps.length, 'step'), dur(end - steps[0].t), wrong ? `<em class="${wrong.result === 'failed' ? 'bad' : 'good'}">${checkWord(wrong)}</em>` : ''].filter(Boolean).join(', ');
  return `<details class="did" data-did="${esc(id)}" ${(open.get(id) ?? (newest && steps.length <= SHORT)) || steps.some((x) => x.key === step) ? 'open' : ''}><summary>${icon('next')}<span>${esc(outcome(steps))}</span><small>${facts} ${lines(sum(steps, 'linesAdded'), sum(steps, 'linesRemoved'))}</small></summary>${body}</details>`;
}

/** `t` is the moment on screen, `open` tells by the first step of a group whether the user opened or closed it. */
export function talkHtml(S, messages, { who, t, step, open }) {
  const said = messages.messages.filter((m) => m.at === null || m.at <= t);
  const steps = S.main.filter((x) => x.t <= t);
  if (!said.length && !steps.length) return `<p class="empty">${messages.sourceMissing ? 'The log of this session is gone, so only its steps are left.' : 'Nothing was said yet.'}</p>`;
  const out = [];
  let k = 0;
  const cut = messages.total > messages.messages.length;
  // Work before the oldest message that was read belongs to messages that are not here.
  if (cut) while (k < steps.length && steps[k].t < (said[0]?.at ?? 0)) k++;
  if (cut) out.push(`<p class="meta">The newest ${messages.messages.length} of ${messages.total.toLocaleString('en-US')} messages.</p>`);
  const upTo = (at) => {
    const from = k;
    while (k < steps.length && steps[k].t < at) k++;
    if (k > from) out.push(work(steps.slice(from, k), t, step, open, k === steps.length));
  };
  for (const m of said) {
    if (m.at !== null) upTo(m.at);
    out.push(`<article class="say ${m.role === 'user' ? 'mine' : ''}"><small>${m.role === 'user' ? 'You' : who}${m.at ? `, ${hhmm(m.at)}` : ''}</small><div class="answer">${answerHtml(m.text.length > LONG ? `${m.text.slice(0, LONG)}…` : m.text)}</div></article>`);
  }
  upTo(Infinity);
  return out.join('');
}
