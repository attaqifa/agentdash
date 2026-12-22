// Claude Code's status line, run from a copy in agentdash's folder: node <data folder>/bin/statusline.mjs
// It imports only Node built-ins and always exits 0. The line is printed before anything is sent.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAX_SPOOL = 2000;
const POST_MS = 1000;
const WRAPPED_MS = 2000;
const SPOOL_EVERY_MS = 5 * 60_000;
const FIVE_HOURS_MS = 5 * 3_600_000;

const home = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null ? (v as Obj) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function readJson(name: string): Obj {
  try { return obj(JSON.parse(fs.readFileSync(path.join(home, name), 'utf8'))); } catch { return {}; }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

interface Reading { usedPct: number; resetsAt: number }

function reading(v: unknown): Reading | null {
  const usedPct = num(obj(v).used_percentage);
  const resets = num(obj(v).resets_at);
  return usedPct === null || resets === null ? null : { usedPct, resetsAt: resets * 1000 };
}

function line(input: Obj, five: Reading | null, seven: Reading | null, now: number): string {
  const parts: string[] = [];
  if (five) {
    const elapsed = 1 - (five.resetsAt - now) / FIVE_HOURS_MS;
    const d = new Date(five.resetsAt);
    const at = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    parts.push(`5h ${Math.round(five.usedPct)}%${five.usedPct / 100 > elapsed ? '!' : ''} (resets ${at})`);
  }
  if (seven) parts.push(`week ${Math.round(seven.usedPct)}%`);
  const context = num(obj(input.context_window).used_percentage);
  if (context !== null) parts.push(`context ${Math.round(context)}%`);
  const cost = num(obj(input.cost).total_cost_usd);
  if (cost !== null) parts.push(`API value $${cost.toFixed(2)}`);
  return parts.join('  ');
}

/** By full path: a bare name would first be looked up in the current folder, which may be a cloned project. */
const POWERSHELL = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** The output of the status line that was there before, or '' when it fails or takes too long. */
function wrapped(stdin: string): Promise<string> {
  const command = obj(readJson('statusline-original.json').value).command;
  if (typeof command !== 'string' || command === '') return Promise.resolve('');
  // The same shell Claude Code uses: Git Bash on Windows when it is there, else PowerShell.
  const [file, args] = process.platform !== 'win32' ? ['sh', ['-c', command]]
    : process.env.MSYSTEM ? ['bash', ['-c', command]]
    : [POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', command]];
  const env = { ...process.env };
  // Keeps Windows from starting a bash.exe that lies in the current folder. The command itself gets the environment unchanged.
  process.env.NoDefaultCurrentDirectoryInExePath = '1';
  return new Promise((resolve) => {
    const child = spawn(file as string, args as string[], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env });
    let out = '';
    const timer = setTimeout(() => { child.kill(); resolve(''); }, WRAPPED_MS);
    child.stdout.on('data', (d) => { out += d; });
    child.stdin.on('error', () => {});
    child.on('error', () => { clearTimeout(timer); resolve(''); });
    child.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? out.replace(/\s+$/, '') : ''); });
    child.stdin.end(stdin);
  });
}

function post(event: unknown): Promise<boolean> {
  const config = readJson('config.json');
  const port = Number(readJson('run.json').port ?? config.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535 || typeof config.token !== 'string') return Promise.resolve(false);
  return new Promise((resolve) => {
    const body = JSON.stringify(event);
    const req = http.request({
      host: '127.0.0.1', port, path: '/api/statusline', method: 'POST',
      headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (res) => { res.resume(); resolve(res.statusCode === 204); });
    const timer = setTimeout(() => { req.destroy(); resolve(false); }, POST_MS);
    req.on('close', () => clearTimeout(timer));
    req.on('error', () => resolve(false));
    req.end(body);
  });
}

/** Keeps one reading per 5 minutes, so status lines never crowd out hook events. */
function spool(event: Obj, at: number): void {
  const dir = path.join(home, 'spool');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `statusline-${Math.floor(at / SPOOL_EVERY_MS)}.json`);
  if (!fs.existsSync(file) && fs.readdirSync(dir).length >= MAX_SPOOL) return;
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(event), { mode: 0o600 });
  fs.renameSync(temp, file);
}

async function main(): Promise<void> {
  const at = Date.now();
  const raw = await readStdin();
  const before = await wrapped(raw);
  let input: Obj = {};
  try { input = obj(JSON.parse(raw)); } catch { /* print only the wrapped line */ }
  const limits = obj(input.rate_limits);
  const five = reading(limits.five_hour);
  const seven = reading(limits.seven_day);
  const text = [before, line(input, five, seven, at)].filter((s) => s !== '').join('\n');
  if (text !== '') await new Promise<void>((ok) => { process.stdout.write(text + '\n', () => ok()); });
  if ((!five && !seven) || typeof input.session_id !== 'string') return;
  const event = { v: 1, kind: 'statusline', at, sessionId: input.session_id, ...(five ? { fiveHour: five } : {}), ...(seven ? { sevenDay: seven } : {}) };
  if (!(await post(event))) spool(event, at);
}

main().catch(() => {}).finally(() => process.exit(0));
