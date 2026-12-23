/** The open sessions, as the server last told. The sidebar and the main screen read the same copy. */
import { api, isSeen, resting, sessionPath } from './lib.js';
import { cap, doing, prepare } from './chapters.js';

export const BUSY = ['running', 'permission', 'input'];
const ORDER = ['permission', 'input', 'running', 'your_turn', 'idle'];
let view = null;
/** The current prompt of every session as phases. Kept until the next answer from the server. */
let flows = new Map();
const changes = new Map(); // files that commands changed, by session

export const now = () => view;
export function setView(v) { view = v; flows = new Map(); }
export const find = (id) => [...(view?.sessions ?? []), ...(view?.ended ?? [])].find((s) => s.id === id);
/** A terminal that was opened but never used is not shown. */
const used = () => (view?.sessions ?? []).filter((s) => s.prompts > 0 || s.steps > 0);
export const awake = () => used().filter((s) => !resting(s)).sort((a, b) => ORDER.indexOf(a.status.kind) - ORDER.indexOf(b.status.kind));
export const quiet = () => used().filter(resting).sort((a, b) => b.status.sinceMs - a.status.sinceMs);

export function flowOf(s) {
  if (!flows.has(s.id)) {
    const p = s.prompt;
    const prompts = p ? [{ seq: p.seq, startMs: p.startMs ?? 0, endMs: null, text: p.firstLine ?? '', interrupted: false, answer: null }] : [];
    flows.set(s.id, prepare({ prompts, steps: p?.steps ?? [], chapters: p?.chapters ?? [], plan: p?.plan }, { harness: s.harness, working: BUSY.includes(s.status?.kind), changes: changes.get(s.id) }));
  }
  return flows.get(s.id);
}

/** What an agent does right now, in a few words, as HTML. */
export function words(s) {
  const { kind } = s.status;
  if (kind === 'permission') return 'Needs your OK';
  if (kind === 'input') return 'Asks you something';
  if (kind === 'your_turn') return isSeen(s) ? 'Answer read' : 'Answer ready';
  if (kind === 'idle') return 'Nothing new';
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
