/** Turns the steps of a session into chapters, and describes them in plain words. No drawing of its own. */
import { base, esc, plural } from './lib.js';

const ICON = {
  edit: 'M3 13l.7-3L10.5 3.2l2.3 2.3L6 12.3z', read: 'M4 2h5l3 3v9H4zM6 8h4M6 11h4', command: 'M3 4l4 4-4 4M8.5 12H13', check: 'M3 8.5l3.2 3.2L13 5',
  bad: 'M4 4l8 8M12 4l-8 8', browser: 'M2 3h12v10H2zM2 6h12', web: 'M8 2a6 6 0 100 12A6 6 0 008 2zM2 8h12M8 2c-4 4-4 8 0 12c4-4 4-8 0-12',
  tool: 'M8 2l6 6-6 6-6-6z', subagent: 'M4 2v12M4 6c0 3 8 1 8 5v3', you: 'M8 2.5a2.7 2.7 0 100 5.4 2.7 2.7 0 000-5.4zM3 14c0-5 10-5 10 0',
  dot: 'M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z', close: 'M4 4l8 8M12 4l-8 8', down: 'M4 6l4 4 4-4', up: 'M4 10l4-4 4 4', prev: 'M10 3L5 8l5 5', next: 'M6 3l5 5-5 5',
};
export const icon = (k) => `<svg class="i k-${k}" viewBox="0 0 16 16" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;

const FAMILY = { test: 'tests', types: 'type check', lint: 'lint', build: 'build' };
export const CHECK = { test: 'Tests', types: 'Type check', lint: 'Lint', build: 'Build' };
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** A rough length of time, for places without room for seconds. */
export function short(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

/* ---------- words for one step ---------- */

export const kindClass = (x) => (x.kind === 'check' && x.result === 'failed' ? 'bad' : x.kind);
export const toolName = (x) => (x.tool || 'a tool').split(/__|\./).pop().replace(/_/g, ' ');
const NOT_PROGRAMS = /^(break|continue|pwd|printf|read|test|timeout|cd|echo|head|tail|do|done|then|fi|if|for|while|else|set|export|true|sleep|wc|sort|Select-Object|exit|import|const|from|let|var|return|throw|function|try|catch|print|foreach|_|\W*)$/i;
/** The programs a command without a label runs, such as "Ran grep and sed". */
function programs(command) {
  const out = [];
  const bare = (command ?? '').replace(/@(['"])[\s\S]*?\1@/g, '_').replace(/<<-?\s*['"]?(\w+)[\s\S]*?\n\1/g, '').replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '_');
  for (const part of bare.split(/\|\||&&|[;|\n]/)) {
    if (/^\s*\$?\w+\s*=/.test(part) && !/^\s*(?:\w+=\S*\s+)+[a-z]/i.test(part)) continue; // sets a variable
    const w = part.trim().replace(/^(?:\w+=\S*\s+)+/, '').replace(/^timeout\s+\S+\s+/, '').match(/^&?\s*([\w./\\:-]+)(?:\s+(\w[\w-]*))?/);
    if (!w) continue;
    let n = base(w[1]).replace(/\.(exe|cmd|ps1)$/i, '');
    if (NOT_PROGRAMS.test(n) || !/^[a-z]/i.test(n)) continue;
    if (/^(git|npm|npx|gh|pnpm|cargo|docker|uv)$/.test(n) && w[2]) n += ` ${w[2]}`;
    if (!out.includes(n)) out.push(n);
  }
  return out.length ? `Ran ${out.slice(0, 3).join(', ')}` : 'Ran a command';
}
const LOOKS = /^(cat|sed|grep|rg|head|tail|less|ls|wc|find|tree|Get-Content|Get-ChildItem|Select-String|git (status|diff|log|show|ls-files|branch))$/i;
/** A command that only looks at files says which ones, such as "Looked at a.js and 2 more". */
function looked(x) {
  const ran = programs(x.command);
  if (!ran.startsWith('Ran ') || !ran.slice(4).split(', ').every((n) => LOOKS.test(n)) || /\bsed\s+(?:-\w+\s+)*-i|(?:^|[^0-9&>])>\s*[^&\s]/.test(x.command)) return [];
  return [...new Set([...x.command.replace(/"[^"]*[\s|\\(][^"]*"|'[^']*'/g, ' ').matchAll(/[\w@.\/:\\-]*\w\.(?!tmp)[a-z][a-z0-9]{0,5}(?![\w(])/gi)].map((m) => base(m[0])))];
}
export const nameOf = (x) => ((x.kind === 'edit' || x.kind === 'read') && x.files.length ? x.files.map((f) => base(f.path)).slice(0, 2).join(', ')
  : x.label || (x.command ?? '').split('\n')[0].replace(/^cd\s+("[^"]*"|\S+)\s*(;|&&)\s*/, '') || toolName(x));
/** One step in plain words. */
export function plain(x) {
  if (!x.wants) return told(x);
  const [verb, rest] = told(x).split(/ (.*)/s);
  const word = { Ran: 'run', Edited: 'edit', Read: 'read', Opened: 'open' }[verb];
  return word && rest ? `Wants to ${word} ${rest}` : `Wants your OK: ${told(x)}`;
}
function told(x) {
  if (x.kind === 'edit') return `Edited ${nameOf(x)}`;
  if (x.kind === 'read' && x.files.length) return `Read ${nameOf(x)}`;
  if (x.info?.did) return x.info.did.replace(/(?:localhost|127\.0\.0\.1):\d+(?=\/)/, '');
  if (x.kind === 'read') return nameOf(x);
  if (x.label) return x.label;
  if (x.kind === 'browser') return `Browser: ${toolName(x)}`;
  if (x.kind === 'check') return `Ran ${FAMILY[x.family]}`;
  if (x.kind === 'command') {
    const files = looked(x);
    return files.length ? `Looked at ${list(files)}` : programs(x.command);
  }
  return cap(toolName(x));
}
/** What the agent does while a step runs, as HTML. */
export function doing(x) {
  if (x.kind === 'edit' || x.kind === 'read') return `is ${x.kind === 'edit' ? 'editing' : 'reading'} <code>${esc(nameOf(x))}</code>`;
  if (x.kind === 'check') return `is running ${FAMILY[x.family]}`;
  if (x.kind === 'browser' && x.info?.pages) return `is checking <code>${esc(pageOf(x.info.pages[0]))}</code>`;
  return { command: 'is running a command', browser: 'is using the browser', web: 'is searching the web', subagent: 'is waiting for a subagent' }[x.kind] ?? `is using ${esc(toolName(x))}`;
}

/* ---------- from steps to chapters ---------- */

/** The files a step changed, with an edit tool or by a command. */
export const changesOf = (x) => (x.kind === 'edit' && x.result === 'failed' ? [] : x.files.filter((f) => f.op !== 'read'));
/** The checks one step ran, each as if it had its own step. */
export const checksIn = (x) => (x.kind !== 'check' ? [] : x.checks ? x.checks.map(([family, result]) => ({ ...x, family, result })) : [x]);
/** The latest finished run of every kind of check. */
export function checksOf(steps, T) {
  const m = new Map();
  for (const x of steps) if (x.e <= T) for (const c of checksIn(x)) if (c.result !== 'none') m.set(c.family, c);
  return m;
}
/** How a check went, with its numbers where the output had them. */
export function checkWord(x) {
  const bad = x.result === 'failed';
  if (x.family !== 'test') return `${CHECK[x.family]} ${bad ? 'failed' : 'passed'}`;
  const n = bad ? x.info?.failed : x.info?.passed;
  return n ? `${plural(n, 'test')} ${bad ? 'failed' : 'passed'}` : `Tests ${bad ? 'failed' : 'passed'}`;
}
/** A page of a local server needs no host. */
const pageOf = (p) => p.replace(/^(?:localhost|127\.0\.0\.1|\[::1\]):\d+(?=\/)/, '');
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])/;
const list = (names) => (names.length < 3 ? names.join(' and ') : `${names[0]} and ${names.length - 1} more`);

/** What a chapter came to: its title. Taken from what was done, not from what the agent said about it. */
export function outcome(steps) {
  if (steps.every((x) => x.wants)) return plain(steps[0]);
  steps = steps.filter((x) => !x.wants);
  const lines = new Map();
  for (const x of steps) for (const f of changesOf(x)) lines.set(base(f.path), (lines.get(base(f.path)) ?? 0) + (f.added ?? 0) + (f.removed ?? 0));
  const names = [...lines].sort((a, b) => b[1] - a[1]).map((f) => f[0]);
  const ran = (re) => steps.some((x) => x.command && x.result !== 'failed' && re.test(x.command));
  if (ran(/\bgh pr create\b/)) return 'Opened a pull request';
  if (ran(/(?:^|[;&|\n]\s*)git (?:-\S+ \S+ )*commit\b/)) return names.length ? `Changed and committed ${list(names)}` : 'Committed the changes';
  if (names.length) return `Changed ${list(names)}`;
  const agent = steps.find((x) => x.kind === 'subagent');
  if (agent) return `Sent a subagent: ${agent.label ?? 'its own task'}`;
  const by = new Map();
  for (const x of steps) by.set(x.kind, [...(by.get(x.kind) ?? []), x]);
  const [kind, most] = [...by].sort((a, b) => b[1].length - a[1].length)[0];
  const long = (l) => l.reduce((a, b) => (Math.min(b.e, 1e15) - b.t > Math.min(a.e, 1e15) - a.t ? b : a));
  if (kind === 'check') return `Ran the ${list([...new Set(most.map((x) => FAMILY[x.family]))])}`;
  if (kind === 'browser') {
    const pages = [...new Set(most.flatMap((x) => x.info?.pages ?? []))];
    if (!pages.length) return most.length === 1 ? plain(most[0]) : 'Worked in the browser';
    return `${LOCAL.test(pages[0]) ? 'Checked' : 'Visited'} ${pages.length > 2 ? plural(pages.length, 'page') : list(pages.map(pageOf))}`;
  }
  if (kind === 'read') {
    const files = [...new Set(most.flatMap((x) => x.files.map((f) => base(f.path))))];
    return files.length ? `Read ${list(files)}` : plain(most[0]);
  }
  if (kind === 'command') {
    const files = most.some((x) => x.label) ? [] : [...new Set(most.flatMap(looked))];
    if (files.length) return `Looked at ${list(files)}`;
  }
  if (kind === 'command') return plain(long(most.some((x) => x.label) ? most.filter((x) => x.label) : most));
  return plain(long(most));
}

/** Long chapters, and those without a title, are cut where the agent moves on to another piece of work. */
function split(c, steps) {
  const out = [];
  const long = !c.title || steps.length > 24;
  let cur = [];
  let since = 0;
  const flush = () => {
    if (!cur.length) return;
    out.push({ seq: c.seq, steps: cur, say: out.length ? '' : c.say || c.title });
    cur = [];
    since = 0;
  };
  for (const x of steps) {
    const last = cur.at(-1);
    if (long && cur.length >= 6 && ((x.kind === 'edit' && since >= 5) || (last.kind === 'check' && last.result === 'ok' && x.kind !== 'check') || cur.length >= 24)) flush();
    cur.push(x);
    since = x.kind === 'edit' ? 0 : since + 1;
  }
  flush();
  return out;
}

const themeOf = (steps) => (steps.some((x) => changesOf(x).length) ? 'edit' : steps.every((x) => x.kind === 'check') ? 'check' : 'look');
const failing = (steps) => steps.some((x) => x.kind === 'check' && x.result === 'failed');
/** Small pieces of the same work become one chapter: the agent talks more often than it turns to something else. */
function join(chapters) {
  const out = [];
  for (const c of chapters) {
    const p = out.at(-1);
    if (p && p.seq === c.seq && p.steps.length + c.steps.length <= 24 && !failing(p.steps) && !failing(c.steps)) {
      const [a, b] = [themeOf(p.steps), themeOf(c.steps)];
      const files = new Set(p.steps.flatMap((x) => changesOf(x).map((f) => f.path)));
      const same = a === 'edit' && b === 'edit' && c.steps.some((x) => changesOf(x).some((f) => files.has(f.path)));
      if ((a === 'look' && b === 'look') || (a === 'look' && b === 'edit' && p.steps.length <= 2) || (a === 'edit' && b === 'check') || same) {
        out[out.length - 1] = { ...p, steps: [...p.steps, ...c.steps], say: [p.say, c.say].filter(Boolean).join('\n') };
        continue;
      }
    }
    out.push(c);
  }
  return out;
}

/** Splits [from, to) into kinds of work. What no step covers is the agent thinking. */
export function timeSplit(steps, from, to) {
  const out = { think: 0 };
  let at = from;
  for (const x of [...steps].sort((a, b) => a.t - b.t)) {
    const s = Math.max(at, Math.min(x.t, to));
    const e = Math.min(x.e, to);
    out.think += s - at;
    at = s;
    if (e <= s) continue;
    const k = x.tool === 'AskUserQuestion' || x.wants ? 'you' : ['web', 'tool'].includes(x.kind) ? 'tool' : x.e <= to ? kindClass(x) : x.kind;
    out[k] = (out[k] ?? 0) + e - s;
    at = e;
  }
  out.think += Math.max(0, to - at);
  return out;
}

/**
 * Prepares what the API sent for drawing. `working` is true while the last prompt is being worked on;
 * its running steps then last until `now`. `changes` are files that commands changed, from git. All times stay in epoch milliseconds.
 */
export function prepare(flow, { harness, working = false, wait = null, now = Date.now(), changes = [] }) {
  const lastSeq = flow.prompts.at(-1)?.seq;
  const steps = flow.steps.map((x) => {
    const running = x.endMs === null && working && x.promptSeq === lastSeq;
    // A step without an end in a session that stopped never got a result.
    return { ...x, t: x.startMs, running, e: running ? Infinity : Math.max(x.startMs, x.endMs ?? x.startMs), result: running ? 'running' : x.endMs === null ? 'none' : x.result };
  });
  // Of the open steps it is the newest that asks for an OK.
  const asking = wait === 'permission' ? steps.findLast((x) => x.running && x.kind !== 'subagent') : null;
  if (asking) asking.wants = true;
  const byKey = new Map(steps.map((x) => [x.key, x]));
  for (const c of changes) {
    const x = byKey.get(c.stepKey);
    if (x) x.files = [...x.files, { path: c.path, op: 'edit', script: true, shared: c.shared }];
  }
  const kids = new Map();
  for (const x of steps) {
    if (!x.agentKey) continue;
    let up = byKey.get(x.parentStepKey);
    for (let i = 0; up?.agentKey && i < 9; i++) up = byKey.get(up.parentStepKey); // a subagent's own subagent
    if (up) kids.set(up, [...(kids.get(up) ?? []), x]);
  }
  const chapters = join(flow.chapters.flatMap((c) => split(c, c.keys.map((k) => byKey.get(k)))));
  // A failed check stays open until the same kind of check passes. Other failed commands are only marked.
  let seq = null;
  let open = new Set();
  let subs = 0;
  for (const c of chapters) {
    if (c.seq !== seq) { seq = c.seq; open = new Set(); }
    c.id = `c${c.steps[0].key}`; // stays the same while the session grows
    c.title = outcome(c.steps);
    c.t = c.steps[0].t;
    c.e = Math.max(...c.steps.map((x) => x.e));
    c.low = open.size > 0;
    for (const x of c.steps) {
      x.chapter = c;
      for (const k of checksIn(x)) if (k.result === 'failed') open.add(k.family); else if (k.result === 'ok') open.delete(k.family);
    }
    c.open = [...open];
    c.subs = c.steps.filter((x) => kids.has(x)).map((x, j) => ({ id: `${c.id}s${j}`, host: c, step: x, title: x.label || `Subagent ${++subs}`, steps: kids.get(x) }));
    for (const u of c.subs) for (const x of u.steps) { x.chapter = c; x.sub = u; }
  }
  for (const c of chapters) {
    const broke = c.steps.flatMap(checksIn).filter((k) => k.result === 'failed').map((k) => k.family);
    c.fixed = broke.length > 0 && !chapters.findLast((z) => z.seq === c.seq).open.some((f) => broke.includes(f));
  }
  const prompts = flow.prompts.map((p, i) => {
    const own = chapters.filter((c) => c.seq === p.seq);
    const next = flow.prompts[i + 1];
    let e = working && !next ? Infinity : Math.max(p.startMs, p.endMs ?? 0, p.answer?.at ?? 0, ...own.map((c) => c.e));
    if (next) e = Math.min(e, next.startMs);
    return { ...p, t: p.startMs, e, chapters: own, text: p.text.replace(/\[\$?([\w-]+)\]\([^)]*\)/g, '$1') || 'Prompt without text' };
  });
  return { harness, working, now, prompts, chapters, steps, byKey, plan: flow.plan ?? null, main: steps.filter((x) => x.chapter && !x.sub), units: new Map(chapters.flatMap((c) => [c, ...c.subs]).map((u) => [u.id, u])) };
}

/* ---------- words and small pictures for one chapter ---------- */

export const sum = (steps, k) => steps.reduce((n, x) => n + x[k], 0);
export const barHeight = (x) => (x.kind === 'edit' ? Math.min(42, 14 + Math.sqrt(x.linesAdded + x.linesRemoved) * 2.5) : { check: 30, command: 18, read: 11 }[x.kind] ?? 8);
/** `tall` says that the height of an edit means something. */
export const legend = (tall) => `${[['edit', tall ? 'Edit, taller means more lines' : 'Edit'], ['read', 'Read'], ['command', 'Command'], ['check', 'Check passed'], ['bad', 'Check failed'], ['tool', 'Browser, web, other tools']].map((k) => `<span><i class="k-${k[0]}"></i>${k[1]}</span>`).join('')}`;
