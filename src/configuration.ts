import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Db } from './db/db.js';
import type { Harness } from './model/types.js';
import { maskSecrets } from './model/mask.js';
import { claudeHome, codexHome } from './setup/changes.js';
import { parseToml } from './toml.js';

/** Where the settings of both tools are. */
export interface Homes { claude: string; claudeJson: string; codex: string; shared: string }
export const homesOf = (env: NodeJS.ProcessEnv): Homes => ({
  claude: claudeHome(env),
  claudeJson: path.join(env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json'),
  codex: codexHome(env),
  shared: path.join(os.homedir(), '.agents'),
});

/** 'you' holds in every project, 'project' in the chosen one, 'local' in the chosen one and only for you. */
export type Scope = 'you' | 'project' | 'local' | 'built in';
export type DocKind = 'instructions' | 'skill' | 'agent' | 'command' | 'rules';
export interface ConfigDoc { kind: DocKind; name: string; description: string; path: string; scope: Scope; lines: number; /** Roughly, at four characters each. */ tokens: number }
export interface ConfigServer { name: string; scope: Scope; type: string; target: string; /** Names only, never the values. */ secrets: string[]; enabled: boolean; calls: number; lastMs: number | null }
export interface ConfigHook { event: string; matcher: string; run: string; scope: Scope }
export interface ConfigRule { effect: 'allow' | 'ask' | 'deny'; rule: string; scope: Scope }
export interface ConfigPlugin { name: string; enabled: boolean; scope: Scope }
export interface HarnessConfig {
  harness: Harness;
  home: string;
  found: boolean;
  /** Files that exist but could not be read. */
  problems: string[];
  facts: Array<{ name: string; value: string }>;
  docs: ConfigDoc[];
  servers: ConfigServer[];
  hooks: ConfigHook[];
  rules: ConfigRule[];
  plugins: ConfigPlugin[];
}
export interface Configuration { projects: string[]; project: string | null; /** The calls of a server are counted over this many days. */ days: number; harnesses: HarnessConfig[] }

const CALL_DAYS = 30;
const MAX_FILE = 1_000_000;
const MAX_TEXT = 200_000;
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A web address without what can hold a key: login, path and query. */
function siteOf(address: string): string {
  try {
    const u = new URL(address);
    return `${u.protocol}//${u.host}${u.pathname.length > 1 || u.search ? '/…' : ''}`;
  } catch {
    return '[masked]';
  }
}
/** A command line as it may be shown. Stricter than for logs: a setting is where keys live. */
export function showCommand(command: string): string {
  return maskSecrets(command)
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, siteOf)
    // A long word with letters and digits and no path in it is more likely a key than a name.
    .replace(/(?<![\w\\/.-])(?=[\w+=-]*\d)(?=[\w+=-]*[A-Za-z])[\w+=-]{24,}(?![\w\\/.-])/g, '[masked]');
}

function readFile(file: string, problems: string[]): string | null {
  try {
    const s = fs.statSync(file);
    if (!s.isFile()) return null;
    if (s.size > MAX_FILE && !file.endsWith('.claude.json')) throw new Error('it is too large');
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (!['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')) problems.push(`${file}: ${(e as Error).message}`);
    return null;
  }
}
function readData(file: string, problems: string[], parse: (s: string) => unknown = (s) => JSON.parse(s.replace(/^\uFEFF/, ''))): Obj {
  const raw = readFile(file, problems);
  if (raw === null || raw.trim() === '') return {};
  try {
    return obj(parse(raw));
  } catch (e) {
    // The message of JSON.parse quotes the file, which may hold a key.
    problems.push(`${file}: ${parse === parseToml ? (e as Error).message : 'it is not valid JSON'}`);
    return {};
  }
}

/** The description in the lines between --- at the top of a Markdown file. */
function describe(s: string): string {
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(s)?.[1];
  const m = head === undefined ? null : /^description:[ \t]*(.*(?:\r?\n[ \t]+.*)*)/m.exec(head);
  if (!m) return '';
  const words = m[1]!.replace(/^[|>][+-]?\d?[ \t]*(?=\r?\n)/, '').replace(/\s+/g, ' ').trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
  return maskSecrets(words.length > 300 ? `${words.slice(0, 299)}…` : words);
}

function names(dir: string): string[] {
  try { return fs.readdirSync(dir).filter((n) => !n.startsWith('.')).sort((a, b) => a.localeCompare(b)); } catch { return []; }
}

/** Collects the Markdown files of one tool. A file found twice counts once. */
class Docs {
  readonly all: ConfigDoc[] = [];
  constructor(private readonly problems: string[]) {}

  add(kind: DocKind, name: string, file: string, scope: Scope): void {
    if (this.all.some((d) => d.path === file)) return;
    const s = readFile(file, this.problems);
    if (s === null || s.trim() === '') return;
    this.all.push({ kind, name, description: kind === 'instructions' || kind === 'rules' ? '' : describe(s), path: file, scope, lines: s.trimEnd().split('\n').length, tokens: Math.ceil(s.length / 4) });
  }
  skills(dir: string, scope: Scope): void {
    for (const n of names(dir)) this.add('skill', n, path.join(dir, n, 'SKILL.md'), scope);
  }
  /** Every file with the ending, also in folders inside. */
  files(kind: DocKind, dir: string, scope: Scope, ending = '.md', under = '', depth = 0): void {
    for (const n of names(dir)) {
      if (n.endsWith(ending)) this.add(kind, under + n.slice(0, -ending.length), path.join(dir, n), scope);
      else if (depth < 3) this.files(kind, path.join(dir, n), scope, ending, `${under}${n}/`, depth + 1);
    }
  }
}

type Calls = (name: string) => { calls: number; lastMs: number | null };
/** How often the servers of a tool were called lately, by the name the logs use. */
function callsOf(db: Db, harness: Harness, now: number): Calls {
  const plain = (n: string) => n.replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();
  const rows = db.prepare(`SELECT x.mcp_server AS name, count(*) AS calls, max(x.start_ms) AS lastMs FROM step x JOIN session s ON s.id = x.session_id
      WHERE x.mcp_server IS NOT NULL AND s.harness = ? AND x.start_ms >= ? GROUP BY x.mcp_server`).all(harness, now - CALL_DAYS * 86_400_000) as Array<{ name: string; calls: number; lastMs: number }>;
  const by = new Map(rows.map((r) => [plain(r.name), { calls: r.calls, lastMs: r.lastMs }]));
  return (name) => by.get(plain(name)) ?? { calls: 0, lastMs: null };
}

function server(name: string, raw: unknown, scope: Scope, calls: Calls): ConfigServer {
  const c = obj(raw);
  const url = text(c.url);
  return {
    name, scope, type: text(c.type) || (url ? 'http' : 'stdio'),
    target: url ? siteOf(url) : showCommand([text(c.command), ...list(c.args).map(String)].join(' ').trim()),
    secrets: [...Object.keys(obj(c.env)), ...list(c.env_vars).filter((v): v is string => typeof v === 'string'), ...Object.keys(obj(c.headers)), ...Object.keys(obj(c.http_headers)), ...Object.keys(obj(c.env_http_headers)), text(c.bearer_token_env_var)].filter(Boolean),
    enabled: c.enabled !== false && c.disabled !== true, ...calls(name),
  };
}

function hooksOf(raw: unknown, scope: Scope): ConfigHook[] {
  return Object.entries(obj(raw)).flatMap(([event, groups]) => list(groups).flatMap((g) => list(obj(g).hooks).map((h): ConfigHook => {
    const c = obj(h);
    const windows = process.platform === 'win32' ? text(c.commandWindows) : '';
    return { event, matcher: text(obj(g).matcher), run: showCommand(windows || text(c.command)) || (c.url ? siteOf(text(c.url)) : text(c.type)), scope };
  })));
}

const same = (a: string, b: string) => {
  const plain = (p: string) => p.replaceAll('\\', '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? plain(a).toLowerCase() === plain(b).toLowerCase() : plain(a) === plain(b);
};

function claude(homes: Homes, project: string | null, calls: Calls): HarnessConfig {
  const problems: string[] = [];
  const docs = new Docs(problems);
  const home = homes.claude;
  docs.add('instructions', 'CLAUDE.md', path.join(home, 'CLAUDE.md'), 'you');
  const settings: Array<[Obj, Scope]> = [[readData(path.join(home, 'settings.json'), problems), 'you']];
  const state = readData(homes.claudeJson, problems);
  const servers = Object.entries(obj(state.mcpServers)).map(([n, s]) => server(n, s, 'you', calls));
  const folders: Array<[string, Scope]> = [[home, 'you']];
  if (project !== null) {
    const own = path.join(project, '.claude');
    docs.add('instructions', 'CLAUDE.md', path.join(project, 'CLAUDE.md'), 'project');
    docs.add('instructions', '.claude/CLAUDE.md', path.join(own, 'CLAUDE.md'), 'project');
    docs.add('instructions', 'CLAUDE.local.md', path.join(project, 'CLAUDE.local.md'), 'local');
    settings.push([readData(path.join(own, 'settings.json'), problems), 'project'], [readData(path.join(own, 'settings.local.json'), problems), 'local']);
    folders.push([own, 'project']);
    const kept = obj(Object.entries(obj(state.projects)).find(([p]) => same(p, project))?.[1]);
    const off = new Set([...list(kept.disabledMcpjsonServers), ...list(kept.disabledMcpServers)]);
    for (const [n, s] of Object.entries(obj(kept.mcpServers))) servers.push(server(n, s, 'local', calls));
    for (const [n, s] of Object.entries(obj(readData(path.join(project, '.mcp.json'), problems).mcpServers))) servers.push(server(n, s, 'project', calls));
    for (const s of servers) if (off.has(s.name)) s.enabled = false;
  }
  for (const [dir, scope] of folders) {
    docs.skills(path.join(dir, 'skills'), scope);
    docs.files('agent', path.join(dir, 'agents'), scope);
    docs.files('command', path.join(dir, 'commands'), scope);
    docs.files('rules', path.join(dir, 'rules'), scope);
  }
  /** The narrowest file that says something wins. */
  const last = (pick: (s: Obj) => unknown) => settings.map(([s]) => pick(s)).filter((v) => v !== undefined).at(-1);
  const mode = last((s) => obj(s.permissions).defaultMode);
  const days = last((s) => s.cleanupPeriodDays);
  const line = obj(last((s) => s.statusLine));
  return {
    harness: 'claude', home, found: fs.existsSync(home), problems, docs: docs.all, servers,
    facts: [
      { name: 'Model', value: text(last((s) => s.model)) || 'Chosen by Claude Code' },
      { name: 'Asks before it acts', value: { default: 'Yes', acceptEdits: 'Not for edits', plan: 'Plans first', auto: 'Auto mode', dontAsk: 'Refuses what is not allowed', bypassPermissions: 'Never' }[text(mode)] ?? (text(mode) || 'Yes') },
      { name: 'Keeps its history', value: `${typeof days === 'number' ? days : 30} days` },
      { name: 'Status line', value: text(line.command) ? showCommand(text(line.command)) : 'None' },
      ...(last((s) => s.disableAllHooks) === true ? [{ name: 'Hooks', value: 'All turned off' }] : []),
    ],
    hooks: settings.flatMap(([s, scope]) => hooksOf(s.hooks, scope)),
    rules: settings.flatMap(([s, scope]) => (['deny', 'ask', 'allow'] as const).flatMap((effect) => list(obj(s.permissions)[effect]).map((r) => ({ effect, rule: showCommand(String(r)), scope })))),
    plugins: settings.flatMap(([s, scope]) => Object.entries(obj(s.enabledPlugins)).map(([name, on]) => ({ name, enabled: on !== false, scope }))),
  };
}

function codex(homes: Homes, project: string | null, calls: Calls): HarnessConfig {
  const problems: string[] = [];
  const docs = new Docs(problems);
  const home = homes.codex;
  const configs: Array<[Obj, Scope]> = [[readData(path.join(home, 'config.toml'), problems, parseToml), 'you']];
  const hooks = hooksOf(readData(path.join(home, 'hooks.json'), problems).hooks, 'you');
  for (const n of ['AGENTS.override.md', 'AGENTS.md']) docs.add('instructions', n, path.join(home, n), 'you');
  docs.skills(path.join(homes.shared, 'skills'), 'you');
  docs.skills(path.join(home, 'skills'), 'you');
  docs.skills(path.join(home, 'skills', '.system'), 'built in');
  docs.files('command', path.join(home, 'prompts'), 'you');
  docs.files('rules', path.join(home, 'rules'), 'you', '.rules');
  if (project !== null) {
    const own = path.join(project, '.codex');
    for (const n of ['AGENTS.override.md', 'AGENTS.md']) docs.add('instructions', n, path.join(project, n), 'project');
    configs.push([readData(path.join(own, 'config.toml'), problems, parseToml), 'project']);
    hooks.push(...hooksOf(readData(path.join(own, 'hooks.json'), problems).hooks, 'project'));
    docs.skills(path.join(project, '.agents', 'skills'), 'project');
    docs.skills(path.join(own, 'skills'), 'project');
    docs.files('rules', path.join(own, 'rules'), 'project', '.rules');
  }
  const last = (key: string) => configs.map(([c]) => c[key]).filter((v) => v !== undefined).at(-1);
  const trust = Object.entries(obj(configs[0]![0].projects));
  const say = (v: unknown, or: string) => (typeof v === 'string' ? v : v === undefined ? or : 'Set in detail');
  return {
    harness: 'codex', home, found: fs.existsSync(home), problems, docs: docs.all,
    servers: configs.flatMap(([c, scope]) => Object.entries(obj(c.mcp_servers)).map(([n, s]) => server(n, s, scope, calls))),
    facts: [
      { name: 'Model', value: say(last('model'), 'Chosen by Codex') },
      { name: 'Reasoning', value: say(last('model_reasoning_effort'), 'Default') },
      { name: 'Asks before it acts', value: say(last('approval_policy'), 'Default') },
      { name: 'Sandbox', value: say(last('sandbox_mode'), 'Default') },
      project === null
        ? { name: 'Trusted folders', value: String(trust.filter(([, t]) => obj(t).trust_level === 'trusted').length) }
        : { name: 'This folder', value: obj(trust.find(([p]) => same(p, project))?.[1]).trust_level === 'trusted' ? 'Trusted' : 'Not marked as trusted' },
    ],
    hooks: [...hooks, ...configs.flatMap(([c, scope]) => hooksOf(Object.fromEntries(Object.entries(obj(c.hooks)).filter(([k]) => k !== 'state')), scope))],
    rules: [],
    plugins: configs.flatMap(([c, scope]) => Object.entries(obj(c.plugins)).map(([name, p]) => ({ name, enabled: obj(p).enabled !== false, scope }))),
  };
}

/** Projects with a session, whose folder still exists. */
function projectsOf(db: Db): string[] {
  return (db.prepare('SELECT DISTINCT project FROM session WHERE project IS NOT NULL').all() as Array<{ project: string }>)
    .map((r) => r.project).filter((p) => path.isAbsolute(p) && fs.existsSync(p)).sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
}

/** What both tools are set up with, for you and in one project. Only reads; a project agentdash has no session of is ignored. */
export function configuration(db: Db, homes: Homes, wanted: string | null, now: number): Configuration {
  const projects = projectsOf(db);
  const project = wanted !== null && projects.includes(wanted) ? wanted : null;
  return { projects, project, days: CALL_DAYS, harnesses: [claude(homes, project, callsOf(db, 'claude', now)), codex(homes, project, callsOf(db, 'codex', now))] };
}

/** The text of a file that configuration() lists, with secrets masked. Null for every other file. */
export function configurationText(db: Db, homes: Homes, wanted: string | null, file: string, now: number): { text: string; cut: boolean } | null {
  if (!configuration(db, homes, wanted, now).harnesses.some((h) => h.docs.some((d) => d.path === file))) return null;
  const s = maskSecrets(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  return { text: s.slice(0, MAX_TEXT), cut: s.length > MAX_TEXT };
}
