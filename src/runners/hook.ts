// Run by a coding agent's hook, from a copy in agentdash's folder: node <data folder>/bin/hook.mjs <harness>
// It imports only Node built-ins, prints nothing, and always exits 0, so it can never disturb the agent.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAX_STDIN = 16 * 1024 * 1024;
const MAX_SPOOL = 2000;
const POST_MS = 1000;

// A copy of the patterns in src/model/mask.ts; a test keeps the two equal.
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{0,20000}?-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|(?:(?:\s|\\[rn])*(?:\d+[\u2192\t:])?[+\- ]?[A-Za-z0-9+/=]{16,})*)/g;
const PATTERNS: Array<[RegExp, string]> = [
  [PRIVATE_KEY, '[masked]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, '[masked]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[masked]'],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g, '[masked]'],
  [/\bAIza[A-Za-z0-9_-]{35}/g, '[masked]'],
  [/\bBearer\s+[A-Za-z0-9._~+\/=-]+/g, 'Bearer [masked]'],
  [/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '[masked]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[masked]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[masked]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[masked]'],
  [/\bBasic\s+[A-Za-z0-9+\/=]{8,}/g, 'Basic [masked]'],
  [/(:\/\/[^\s:@\/]+:)[^\s@\/]+@/g, '$1[masked]@'],
  [/(\s-u\s+[^\s:]+:)\S+/g, '$1[masked]'],
  [/(--?[A-Za-z0-9_-]*(?:key|token|secret|password|passwd|pwd)(?:=|\s+))("[^"]*"|'[^']*'|[^\s&"'-][^\s&"']*)/gi, '$1[masked]'],
  [/\b([A-Za-z0-9_.-]*(?:key|token|secret|password|passwd|pwd))(["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s&"']+)/gi, '$1$2[masked]'],
];

function maskSecrets(s: string): string {
  let out = s;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

const home = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readJson(name: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(fs.readFileSync(path.join(home, name), 'utf8'));
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function readStdin(): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += (c as Buffer).length;
    if (size > MAX_STDIN) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v.slice(0, 200) : undefined);

/** Keeps an allow-list of fields. Prompts, replies and tool output never leave this process. */
function pick(harness: string, at: number, p: Record<string, unknown>): Record<string, unknown> | null {
  const event = text(p.hook_event_name);
  const sessionId = text(p.session_id);
  if (!event || !sessionId) return null;
  const e: Record<string, unknown> = { v: 1, harness, at, event, sessionId };
  const optional = { turnId: text(p.turn_id), tool: text(p.tool_name), source: text(p.source), reason: text(p.reason) };
  for (const [k, v] of Object.entries(optional)) if (v !== undefined) e[k] = v;
  if (event === 'PermissionRequest') {
    const c = (p.tool_input as Record<string, unknown> | null | undefined)?.command;
    const command = Array.isArray(c) ? c.join(' ') : c;
    if (typeof command === 'string') e.command = maskSecrets(command).slice(0, 500);
  }
  return e;
}

function post(event: unknown): Promise<boolean> {
  const config = readJson('config.json');
  const port = Number(readJson('run.json').port ?? config.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || typeof config.token !== 'string') return Promise.resolve(false);
  return new Promise((resolve) => {
    const body = JSON.stringify(event);
    const req = http.request({
      host: '127.0.0.1', port, path: '/api/hook', method: 'POST',
      headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (res) => { res.resume(); resolve(res.statusCode === 204); });
    const timer = setTimeout(() => { req.destroy(); resolve(false); }, POST_MS);
    req.on('close', () => clearTimeout(timer));
    req.on('error', () => resolve(false));
    req.end(body);
  });
}

function spool(event: { at?: unknown }): void {
  const dir = path.join(home, 'spool');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.readdirSync(dir).length >= MAX_SPOOL) return;
  const name = path.join(dir, `${event.at}-${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
  fs.writeFileSync(`${name}.tmp`, JSON.stringify(event), { mode: 0o600 });
  fs.renameSync(`${name}.tmp`, `${name}.json`);
}

/** By full path: a bare name would first be looked up in the current folder, which may be a cloned project. */
const POWERSHELL = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(err ? '' : stdout));
  });
}

/** The pid of the agent that started this hook, found by walking up the parents. */
async function agentPid(harness: string): Promise<number | null> {
  const isAgent = (name: string) => path.basename(name.trim()).toLowerCase().startsWith(harness);
  if (process.platform === 'win32') {
    const script = `$p = ${process.ppid}; for ($i = 0; $i -lt 8 -and $p; $i++) { `
      + `$x = Get-CimInstance Win32_Process -Filter "ProcessId=$p" -Property ProcessId, ParentProcessId, Name; if (-not $x) { break }; `
      + `"$($x.ProcessId) $($x.Name)"; $p = $x.ParentProcessId }`;
    const out = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
    for (const line of out.split(/\r?\n/)) {
      const m = /^(\d+) (.+)$/.exec(line);
      if (m && isAgent(m[2]!)) return Number(m[1]);
    }
    return null;
  }
  let pid = process.ppid;
  for (let i = 0; i < 8 && pid > 1; i++) {
    const m = /^\s*(\d+)\s+(.+)$/.exec(await run('ps', ['-o', 'ppid=,comm=', '-p', String(pid)]));
    if (!m) return null;
    if (isAgent(m[2]!)) return pid;
    pid = Number(m[1]);
  }
  return null;
}

async function main(): Promise<void> {
  const at = Date.now();
  const harness = process.argv[2] ?? '';
  const raw = await readStdin();
  if (raw === null) return;
  const payload: unknown = JSON.parse(raw);
  if (typeof payload !== 'object' || payload === null) return;
  const event = pick(harness, at, payload as Record<string, unknown>);
  if (!event) return;
  const sent = await post(event);
  // The lookup takes about a second on Windows, so the event goes first and the pid follows.
  if (event.event === 'SessionStart' || event.event === 'UserPromptSubmit') {
    const pid = await agentPid(harness);
    if (pid !== null) {
      event.pid = pid;
      if (sent && (await post(event))) return;
    }
  }
  if (!sent) spool(event);
}

main().catch(() => {}).finally(() => process.exit(0));
