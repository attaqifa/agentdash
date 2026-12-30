/** The open sessions, as the server last told. The sidebar and the main screen read the same copy. */
import { api, esc, put, resting, sessionPath, stateWord } from './lib.js';
import { cap, doing, prepare } from './chapters.js';

export const BUSY = ['running', 'permission', 'input'];
const ORDER = ['permission', 'input', 'running', 'your_turn', 'idle'];
let view = null;
/** The current prompt of every session as phases. Kept until the next answer from the server. */
let flows = new Map();
const changes = new Map(); // files that commands changed, by session

export const now = () => view;
export function setView(v) { view = v; flows = new Map(); }
/** How far the first walk over the logs is, or null. Until it is done, every list and total is too short. */
export const reading = () => view?.reading ?? null;
/** Says above the totals that they are not final yet, and how far it is. */
export function drawReading(el) {
  const r = reading();
  el.hidden = !r;
  put(el, r ? `Still reading your logs, ${r.done.toLocaleString('en-US')} of ${r.total.toLocaleString('en-US')} files. The totals and lists below are incomplete until this is done.` : '');
}
/** For a screen of totals: keeps the notice right, loads again now and then during the walk, and once more when it ends. */
export function followReading(el, load) {
  let was = !!reading();
  let last = Date.now();
  drawReading(el);
  return () => {
    const is = !!reading();
    drawReading(el);
    if (is !== was || (is && Date.now() - last > 15_000)) { last = Date.now(); void load(); }
    was = is;
  };
}
export const find = (id) => [...(view?.sessions ?? []), ...(view?.ended ?? [])].find((s) => s.id === id);
/** A terminal that was opened but never used is not shown. */
const used = () => (view?.sessions ?? []).filter((s) => s.prompts > 0 || s.steps > 0);
export const awake = () => used().filter((s) => !resting(s)).sort((a, b) => ORDER.indexOf(a.status.kind) - ORDER.indexOf(b.status.kind));
export const quiet = () => used().filter(resting).sort((a, b) => b.status.sinceMs - a.status.sinceMs);

export function flowOf(s) {
  if (!flows.has(s.id)) {
    const p = s.prompt;
    const prompts = p ? [{ seq: p.seq, startMs: p.startMs ?? 0, endMs: null, text: p.firstLine ?? '', interrupted: false, answer: null }] : [];
    flows.set(s.id, prepare({ prompts, steps: p?.steps ?? [], chapters: p?.chapters ?? [], plan: p?.plan }, { harness: s.harness, working: BUSY.includes(s.status?.kind), wait: s.status?.kind, changes: changes.get(s.id) }));
  }
  return flows.get(s.id);
}

/** Sessions that cannot go on without the user. */
export const BLOCKED = ['permission', 'input'];
/** The question an agent asks, from its log. The status alone only says that there is one. */
export function asked(steps, detail) {
  const did = steps.findLast((x) => x.tool === 'AskUserQuestion' && x.running)?.info?.did;
  return did?.replace(/^Asked you: ?/, '') || (detail?.includes('?') ? detail : null);
}

/** What an agent does right now, in a few words, as HTML. */
export function words(s) {
  const { kind, detail } = s.status;
  if (kind === 'permission' && detail) return `Wants to run <code>${esc(detail)}</code>`;
  if (kind === 'input') { const q = asked(flowOf(s).main, detail); return q ? `Asks: ${esc(q)}` : 'Has a question for you'; }
  if (s.status.kind !== 'running') return stateWord(s);
  const x = flowOf(s).main.at(-1);
  return x?.running ? cap(doing(x).replace(/^is /, '')) : 'Thinking';
}

/** Files that commands changed, which no edit tool reports. Asked after the first drawing, since git takes a moment. True when something is new. */
export async function loadChanges() {
  const got = await Promise.all(awake().filter((s) => s.prompt).map(async (s) => [s.id, await api(sessionPath(s.id, '/changes')).catch(() => [])]));
  let news = false;
  for (const [id, l] of got) {
    if (JSON.stringify(l) === JSON.stringify(changes.get(id) ?? [])) continue;
    changes.set(id, l);
    flows.delete(id);
    news = true;
  }
  return news;
}
