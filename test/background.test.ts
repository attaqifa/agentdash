import { it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { runCli } from '../src/cli.js';
import { running } from '../src/background.js';
import { autostartState, startupFile, startupScript } from '../src/setup/autostart.js';
import { planSetup } from '../src/setup/changes.js';

let root: string; let env: NodeJS.ProcessEnv; let bin: string; let startup: string;
async function cli(args: string[], answers: string[] | null = null) {
  const out: string[] = []; const err: string[] = [];
  const code = await runCli(args, { out: (s) => out.push(s), err: (s) => err.push(s), env, bin, ...(answers ? { ask: async () => answers.shift() ?? '' } : {}) });
  return { code, out: out.join(''), err: err.join('') };
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad bg '));
  startup = path.join(root, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  fs.mkdirSync(startup, { recursive: true });
  env = { AGENTDASH_HOME: path.join(root, 'data'), APPDATA: root };
  fs.mkdirSync(env.AGENTDASH_HOME!);
  bin = path.join(root, 'bin.js');
  fs.writeFileSync(bin, '');
});
const answer = (pid: number) => new Promise<http.Server>((ok) => {
  const s = http.createServer((q, r) => { r.statusCode = q.headers.authorization === 'Bearer secret' ? 200 : 401; r.end(JSON.stringify({ pid })); }).listen(0, '127.0.0.1', () => ok(s));
});
const claim = (port: number, pid: number) => {
  fs.writeFileSync(path.join(env.AGENTDASH_HOME!, 'run.json'), JSON.stringify({ port, pid }));
  fs.writeFileSync(path.join(env.AGENTDASH_HOME!, 'config.json'), JSON.stringify({ token: 'secret' }));
};

it('finds the agentdash that runs, and only that one', async () => {
  const dir = env.AGENTDASH_HOME!;
  expect(await running(dir)).toBeNull();
  const s = await answer(4242);
  const { port } = s.address() as AddressInfo;
  claim(port, 4242);
  expect(await running(dir)).toEqual({ port, pid: 4242, url: `http://127.0.0.1:${port}/?token=secret` });
  const again = await cli(['--background', '--no-open']);
  expect(again).toMatchObject({ code: 0 });
  expect(again.out).toContain('is running in the background');
  // Another program took over the port or the number of the process.
  claim(port, 4243);
  expect(await running(dir)).toBeNull();
  expect(await cli(['stop'])).toMatchObject({ code: 1, out: 'agentdash is not running.\n' });
  s.close();
});
it('writes a startup file that survives odd paths', () => {
  const s = startupScript({ AGENTDASH_HOME: 'D:\\100% me' }, 'C:\\Program Files\\node.exe', 'D:\\a%b\\bin.js');
  expect(s).toContain('set "AGENTDASH_HOME=D:\\100%% me"\r\n');
  expect(s).toContain('"C:\\Program Files\\node.exe" "D:\\a%%b\\bin.js" start --background --no-open\r\n');
});
it.runIf(process.platform === 'win32')('starts at login after a yes, and stops after another', async () => {
  const file = path.join(startup, 'agentdash.cmd');
  expect(autostartState(env)).toEqual({ supported: true, enabled: false });
  await cli(['setup', '--autostart'], ['n']);
  expect(fs.existsSync(file)).toBe(false);
  const on = await cli(['setup', '--autostart'], ['y']);
  expect(on.code).toBe(0);
  expect(fs.readFileSync(file, 'utf8')).toContain(bin);
  expect(autostartState(env).enabled).toBe(true);
  expect((await cli(['setup', '--autostart'], [])).out).not.toContain('Saved');
  const off = await cli(['setup', '--autostart', '--remove'], ['y']);
  expect(off.out).toContain('Deleted');
  expect(fs.existsSync(file)).toBe(false);
});
it.runIf(process.platform === 'win32')('does not start a copy that npx throws away', () => {
  expect(() => planSetup(['autostart'], { env, dataDir: env.AGENTDASH_HOME!, node: 'node', bin: 'C:\\cache\\_npx\\1\\bin.js' })).toThrow(/npx/);
});
it('knows no startup folder where there is none', () => {
  expect(startupFile({})).toBeNull();
  expect(autostartState({})).toEqual({ supported: false, enabled: false });
});
