import { firstLine, maskSecrets } from '../model/mask.js';
import { reportsTestFailure } from '../model/commands.js';
import type { Harness } from '../model/types.js';
import { opencodeOutput } from '../adapters/opencode/parse.js';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What a step did and how it went, beyond what the index holds. Read from the log, never guessed. */
export interface StepInfo {
  /** In words, for tools whose name alone says little. */
  did?: string;
  /** Pages opened in a browser, without their query. */
  pages?: string[];
  passed?: number;
  failed?: number;
  /** The line of the output that says what went wrong. */
  error?: string;
  /** The output reports type errors, whatever the exit code of the pipeline was. */
  broken?: true;
  /** It was only started: the log does not say how it went. */
  background?: true;
}

/** Longer lines hold pictures or whole files, not facts. */
const MAX_LINE = 2_000_000;
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`;
const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** An address without its query, which can hold tokens. */
export function pageName(url: string): string {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) && !/^localhost:/i.test(url) ? url : `http://${url}`);
    if (u.protocol === 'file:') return maskSecrets(decodeURIComponent(u.pathname.split('/').pop() ?? ''));
    if (!/^https?:$/.test(u.protocol)) return '';
    // An id says nothing to a reader.
    const place = decodeURIComponent(`${u.pathname === '/' && !u.hash ? '' : u.pathname}${u.hash.split('?')[0]}`).replace(/[^/]*[0-9a-f]{8}-?[0-9a-f-]{12,}[^/]*/gi, '…');
    return maskSecrets(u.host + place).slice(0, 70);
  } catch {
    return '';
  }
}

function browserFacts(actions: Array<{ name: string; input: Obj }>): StepInfo {
  const pages: string[] = [];
  const n = { screenshot: 0, click: 0, script: 0, text: 0 };
  for (const { name, input } of actions) {
    if (/navigate$|preview_start$/.test(name) && str(input.url)) {
      const p = pageName(str(input.url));
      if (p && !/^(back|forward)$/.test(p) && !pages.includes(p)) pages.push(p);
    } else if (/javascript_tool$/.test(name)) n.script++;
    else if (/get_page_text$|read_page$|find$/.test(name)) n.text++;
    else if (/screenshot|zoom/.test(str(input.action))) n.screenshot++;
    else if (/click/.test(str(input.action))) n.click++;
  }
  const rest = [n.click && plural(n.click, 'click'), n.screenshot && plural(n.screenshot, 'screenshot'), n.script && plural(n.script, 'script'), n.text && !pages.length && 'read the page'].filter(Boolean);
  const words = [...(pages.length ? [`Opened ${pages[0]}${pages.length > 1 ? ` and ${pages.length - 1} more` : ''}`] : []), ...rest].join(', ');
  return { ...(words ? { did: cap(words) } : {}), ...(pages.length ? { pages: pages.slice(0, 20) } : {}) };
}

/** What a call was asked to do. */
export function callFacts(tool: string, input: Obj): StepInfo {
  const short = tool.split('__').pop() ?? tool;
  const say = (words: string, what: string): StepInfo => (what ? { did: `${words} ${firstLine(what, 90)}` } : {});
  if (short === 'browser_batch' && Array.isArray(input.actions)) {
    return browserFacts(input.actions.filter(isObj).map((a) => ({ name: str(a.name), input: isObj(a.input) ? a.input : {} })));
  }
  if (/^(navigate|preview_start|javascript_tool|get_page_text|read_page|find)$/.test(short) || (short === 'computer' && /Browser|chrome/.test(tool))) {
    const why = str(input.action_summary);
    return why ? { did: firstLine(why, 90) } : browserFacts([{ name: short, input }]);
  }
  switch (short) {
    case 'resize_window': return { did: input.width ? `Set the window to ${Number(input.width)} by ${Number(input.height)}` : 'Reset the window size' };
    case 'read_console_messages': return { did: 'Read the browser console' };
    case 'read_network_requests': return { did: 'Read the network requests' };
    case 'Grep': return say('Searched the code for', str(input.pattern));
    case 'Glob': return say('Looked for files', str(input.pattern));
    case 'WebSearch': return say('Searched the web for', str(input.query));
    case 'WebFetch': return say('Opened', pageName(str(input.url)));
    case 'Skill': return say('Loaded the skill', str(input.skill));
    case 'AskUserQuestion': {
      // The whole question: it is what the user has to answer.
      const question = str(input.questions?.[0]?.question);
      return question ? { did: `Asked you: ${firstLine(question, 400)}` } : {};
    }
    case 'SendUserFile': return { did: 'Sent you a file' };
    default: return /computer-use/.test(tool) ? { did: 'Worked on the desktop' } : {};
  }
}

/** Passed and failed tests from a runner's own summary. Null when there is none. */
export function countTests(text: string): { passed: number; failed: number } | null {
  const read = (parts: string[]): { passed: number; failed: number } | null => {
    const out = { passed: 0, failed: 0 };
    let seen = false;
    for (const p of parts) {
      for (const [, n, w] of p.matchAll(/(\d+) (passed|failed|errors?)\b/g)) { seen = true; out[w === 'passed' ? 'passed' : 'failed'] += Number(n); }
    }
    return seen ? out : null;
  };
  const all = (re: RegExp): string[] => [...text.matchAll(re)].map((m) => m[0]);
  const node = { p: /^(?:#|ℹ) pass (\d+)/m.exec(text), f: /^(?:#|ℹ) fail (\d+)/m.exec(text) };
  if (node.p && node.f) return { passed: Number(node.p[1]), failed: Number(node.f[1]) };
  return read(all(/^\s*Tests:?\s+\d+ .*$/gm).slice(-1)) // vitest, jest
    ?? read(all(/^test result: .*$/gm)) // cargo
    ?? read(all(/^=*\s*\d+ (?:passed|failed|errors?)\b.* in [\d.]+s.*$/gm).slice(-1)) // pytest
    ?? read(all(/^\s+\d+ (?:passed|failed)\b.*$/gm)); // playwright
}

/** A line of a file that a command printed. Words like "fail" in it are not a message. */
const isCode = (l: string): boolean => /[{};,]$|^[-+.#@<}\])]|=>|\bvar\(--|^\d+[\t:|-]|^(?:const|let|var|import|export|return|function|if|for)\b/.test(l);

/** The line that names the problem, without the exit code around it. Empty when no line does. */
export function errorLine(text: string): string {
  if (/^The user (?:doesn't want to proceed|declined this tool call)/.test(text.trim())) return 'You declined this step';
  const all = text.split('\n');
  // Python names the problem last, below the calls that led to it.
  const trace = all.findIndex((l) => l.startsWith('Traceback ('));
  const last = trace < 0 ? undefined : all.slice(trace + 1).find((l) => /^\S/.test(l));
  if (last) return firstLine(last, 180);
  const lines = text.replace(/<\/?tool_use_error>/g, '').split('\n').map((l) => l.trim()).filter((l) => l && !/^Exit code \d+$/.test(l));
  const said = lines.filter((l) => !isCode(l));
  const hit = lines.find((l) => /error TS\d+/.test(l))
    ?? said.find((l) => /^(?:FAIL|×|✗|✖)\s|\b\w*(?:Error|Exception)\b\s*:|^error\b|^fatal:/i.test(l))
    ?? said.find((l) => /\b(?:fail(?:ed|ure)?|cannot|could not|not found|no such|denied|refused|rejected|timed out|unexpected|invalid)\b/i.test(l))
    // A long output without such a line is a listing, and its first line explains nothing.
    ?? (lines.length <= 5 ? said[0] : undefined) ?? '';
  return firstLine(hit.endsWith(':') ? `${hit} ${lines[lines.indexOf(hit) + 1] ?? ''}` : hit, 180);
}

const ANSI = /\u001b\[[0-9;]*m/g;
/** How a call went. `bad` is the harness's own verdict. */
export function resultFacts(output: string, bad: boolean): StepInfo {
  // The start names the error, the end holds the summary.
  const text = (output.length > 60_000 ? `${output.slice(0, 30_000)}\n${output.slice(-30_000)}` : output).replace(ANSI, '');
  if (/^Command running in background with ID/.test(text)) return { background: true };
  const out: StepInfo = {};
  const n = countTests(text);
  if (n) Object.assign(out, n);
  if (/\berror TS\d+:/.test(text)) out.broken = true;
  if (bad || out.broken || reportsTestFailure(text)) {
    const e = errorLine(text);
    if (e) out.error = e;
  }
  return out;
}

const textOf = (c: unknown): string => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (isObj(x) ? str(x.text) : '')).join('\n') : '');

/** OpenCode's names for tools that callFacts knows. */
const OPENCODE_TOOLS: Record<string, string> = { grep: 'Grep', glob: 'Glob', websearch: 'WebSearch', webfetch: 'WebFetch', skill: 'Skill', question: 'AskUserQuestion' };
const SIGNS: Record<Harness, string[]> = { claude: ['"tool_use'], codex: ['CommandExecution', 'McpToolCall'], opencode: ['"kind":"tool"', '"kind":"shell"'] };

/** Adds what one log line tells about steps to `facts`, by step key. */
export function addFacts(facts: Map<string, StepInfo>, harness: Harness, line: string): void {
  if (line.length > MAX_LINE || !SIGNS[harness].some((s) => line.includes(s))) return;
  const add = (key: unknown, info: StepInfo): void => {
    if (typeof key === 'string' && Object.keys(info).length > 0) facts.set(key, { ...facts.get(key), ...info });
  };
  let o: Obj;
  try { o = JSON.parse(line); } catch { return; }
  if (!isObj(o)) return;
  if (harness === 'opencode') {
    const d = o.data;
    if (!isObj(d)) return;
    if (o.type === 'message' && o.kind === 'shell') {
      if (d.status !== 'running') add(o.id, resultFacts(str(d.output?.output), d.status !== 'exited' || d.exit !== 0));
    } else if (o.type === 'part' && o.kind === 'tool' && isObj(d.state)) {
      const { status, metadata } = d.state;
      const failed = status === 'error' || (metadata?.exit ?? 0) !== 0;
      const done = status === 'completed' || status === 'error';
      add(o.id, {
        ...callFacts(OPENCODE_TOOLS[str(d.name)] ?? str(d.name), isObj(d.state.input) ? { skill: d.state.input.name, ...d.state.input } : {}),
        ...(done && (failed || d.name === 'shell') ? resultFacts(opencodeOutput(d.state), failed) : {}),
      });
    }
    return;
  }
  if (harness === 'claude') {
    for (const c of Array.isArray(o.message?.content) ? o.message.content : []) {
      if (!isObj(c)) continue;
      if (c.type === 'tool_use') add(c.id, callFacts(str(c.name), isObj(c.input) ? c.input : {}));
      else if (c.type === 'tool_result') add(c.tool_use_id, resultFacts(textOf(c.content), c.is_error === true));
    }
    return;
  }
  const it = o.payload?.item;
  if (o.payload?.type !== 'item_completed' || !isObj(it)) return;
  if (it.type === 'CommandExecution') add(it.id, resultFacts(str(it.aggregated_output), it.status !== 'completed' || (it.exit_code ?? 0) !== 0));
  else if (it.type === 'McpToolCall') {
    let args: unknown = it.arguments;
    if (typeof args === 'string') try { args = JSON.parse(args); } catch { args = {}; }
    add(it.id, { ...callFacts(str(it.tool), isObj(args) ? args : {}), ...(it.status === 'completed' ? {} : resultFacts(textOf(it.result?.content) || str(it.error?.message ?? it.error), true)) });
  }
}
