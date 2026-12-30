/** The sidebar: every open session and what it does, on every screen. */
import { $, dur, esc, isSeen, keyed, NAME, plural, projectName, put, saved, titleOf } from './lib.js';
import { awake, now, quiet, words } from './live.js';

const el = $('#fleet');
let open = saved.get('quiet', '') === '1';
el.innerHTML = '<h2>Open now</h2><div class="rows1"></div><p class="none" hidden>No agent is open. Start Claude Code, Codex or OpenCode anywhere on this computer and it shows up here.</p><button class="morebtn" type="button" aria-expanded="false" hidden></button><div class="rows1 old" hidden></div>';
const [list, rest] = el.querySelectorAll('.rows1');
const more = $('.morebtn', el);
let here = '';

const row = (s, dim) => {
  const { kind, sinceMs } = s.status;
  const seen = isSeen(s);
  return {
    id: s.id, tag: 'a', href: `#/s/${encodeURIComponent(s.id)}`, cls: `rs ${s.harness} ${dim ? 'idle' : kind} ${seen ? 'seen' : ''}`, current: s.id === here,
    tip: `${titleOf(s)}\n${NAME[s.harness]} in ${projectName(s.project)}`,
    html: `<i class="st"></i><span class="t">${esc(titleOf(s))}</span><time data-since="${sinceMs}">${dur(Date.now() - sinceMs)}</time><small>${dim ? esc(projectName(s.project)) : words(s)}</small>`,
  };
};

/** `id` is the session on screen, if any. */
export function drawRail(id = here) {
  here = id;
  if (!now()) return;
  const a = awake();
  const q = quiet();
  keyed(list, a.map((s) => row(s, false)));
  $('.none', el).hidden = a.length + q.length > 0;
  more.hidden = !q.length;
  put(more, `${open ? 'Hide' : 'Show'} ${plural(q.length, 'quiet session')}`);
  more.setAttribute('aria-expanded', open);
  rest.hidden = !open || !q.length;
  keyed(rest, open ? q.map((s) => row(s, true)) : []);
}
more.onclick = () => { open = !open; saved.set('quiet', open ? '1' : ''); drawRail(); };
