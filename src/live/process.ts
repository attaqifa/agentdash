import { execFile } from 'node:child_process';
import { system32 } from '../win.js';

export interface Proc {
  pid: number;
  ppid: number;
  name: string;
  startMs: number;
  /** The command line, only for telling agentdash's own hooks apart. Never stored. */
  cmd: string;
}

/** What the process list said about one pid, and when. */
export interface ProcInfo { name: string; startMs: number; listedAt: number }

const START_SLACK_MS = 10_000;

/** A Claude binary can be named after its version, and both harnesses can run on node. */
const runsHarness = (name: string, harness: string) =>
  name.toLowerCase().includes(harness) || /^node/i.test(name) || (harness === 'claude' && /^\d+\.\d+\.\d+/.test(name));

/**
 * False when the pid now belongs to something other than the session that reported at `at`:
 * another program, or a process started later. Unknown, or listed before that report, counts as belonging.
 */
export function belongsTo(info: ProcInfo | undefined, harness: string, at: number): boolean {
  if (!info) return true;
  if (info.startMs > at + START_SLACK_MS) return false;
  return runsHarness(info.name, harness) || info.listedAt < at;
}

/** True when the list is too old to judge this pid: something else had it, and a newer report came since. */
export function needsListing(info: ProcInfo | undefined, harness: string, at: number): boolean {
  return !info || (info.listedAt < at && !runsHarness(info.name, harness));
}

/** True when a process with this pid exists. A process we may not signal still exists. */
export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

const WIN_SCRIPT = `[Console]::OutputEncoding = [Text.Encoding]::UTF8
$epoch = [DateTime]::new(1970, 1, 1, 0, 0, 0, [DateTimeKind]::Utc)
ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CreationDate, CommandLine | ForEach-Object {
  $start = 0
  if ($_.CreationDate) { $start = [long]($_.CreationDate.ToUniversalTime() - $epoch).TotalMilliseconds }
  @{ pid = $_.ProcessId; ppid = $_.ParentProcessId; name = $_.Name; startMs = $start; cmd = [string]$_.CommandLine }
})`;

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 10_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } },
      (err, stdout) => resolve(err ? '' : stdout));
  });
}

/** Every running process, or [] when the system will not say. */
export async function listProcesses(): Promise<Proc[]> {
  if (process.platform === 'win32') {
    const out = await run(system32('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(WIN_SCRIPT, 'utf16le').toString('base64')]);
    try {
      const list: unknown = JSON.parse(out);
      return Array.isArray(list) ? (list as Proc[]) : [];
    } catch {
      return [];
    }
  }
  // lstart is five words: "Tue Dec 22 10:00:00 2026".
  const [names, lines] = await Promise.all([run('ps', ['-axo', 'pid=,comm=']), run('ps', ['-axo', 'pid=,ppid=,lstart=,args='])]);
  const nameOf = new Map<number, string>();
  for (const l of names.split('\n')) {
    const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(l);
    if (m) nameOf.set(Number(m[1]), m[2]!.split('/').pop()!);
  }
  const procs: Proc[] = [];
  for (const l of lines.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(l);
    if (m) procs.push({ pid: Number(m[1]), ppid: Number(m[2]), name: nameOf.get(Number(m[1])) ?? '', startMs: Date.parse(m[3]!) || 0, cmd: m[4]! });
  }
  return procs;
}
