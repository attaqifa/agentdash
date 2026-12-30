import { it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from '../src/cli.js';
import { applyPlanned, planSetup, type SetupItem } from '../src/setup/changes.js';

let root: string; let env: NodeJS.ProcessEnv; let hooksFile: string; let settingsFile: string; let dataDir: string; let runners: string;
const read = (f: string) => fs.readFileSync(f, 'utf8');
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const plan = (items: SetupItem[], remove = false) => planSetup(items, { env, dataDir, node: NODE, remove });
const apply = (items: SetupItem[], remove = false) => plan(items, remove).map((p) => applyPlanned(p, path.join(dataDir, 'backups')));
const hooks = () => JSON.parse(read(hooksFile).replace(/^\uFEFF/, '')).hooks as Record<string, any[]>;
async function cli(args: string[], answers: string[] | null = null) {
  const out: string[] = []; const err: string[] = []; const asked: string[] = [];
  const code = await runCli(['setup', ...args], { out: (s) => out.push(s), err: (s) => err.push(s), env, runners,
    ...(answers ? { ask: async (q: string) => { asked.push(q); return answers.shift() ?? ''; } } : {}) });
  return { code, out: out.join(''), err: err.join(''), asked };
}
const group = (c: string) => ({ hooks: [{ type: 'command', command: c, timeout: 5 }] });
const USER = { hooks: { SessionStart: [group('herdr start')], UserPromptSubmit: [group('herdr prompt')], PostToolUse: [{ matcher: '*', ...group('studio') }],
  PostToolUseFailure: [group('studio fail')], Stop: [group('herdr stop')] } };
const CONFIG = 'notify = ["x"]\r\n[hooks.state]\r\n';

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad set '));
  dataDir = path.join(root, 'data');
  env = { AGENTDASH_HOME: dataDir, CLAUDE_CONFIG_DIR: path.join(root, 'claude'), CODEX_HOME: path.join(root, 'codex'), XDG_DATA_HOME: path.join(root, 'xdg') };
  runners = path.join(root, 'runners');
  for (const d of [dataDir, env.CLAUDE_CONFIG_DIR!, env.CODEX_HOME!, runners]) fs.mkdirSync(d);
  fs.writeFileSync(path.join(runners, 'hook.js'), '// hook v1');
  fs.writeFileSync(path.join(runners, 'statusline.js'), '// line v1');
  hooksFile = path.join(env.CODEX_HOME!, 'hooks.json');
  settingsFile = path.join(env.CLAUDE_CONFIG_DIR!, 'settings.json');
  fs.writeFileSync(hooksFile, JSON.stringify(USER, null, 2));
  fs.writeFileSync(path.join(env.CODEX_HOME!, 'config.toml'), CONFIG);
});

it('appends after every existing group, which keeps its place and content', () => {
  apply(['codex-hooks']);
  const h = hooks();
  for (const [event, groups] of Object.entries(USER.hooks)) expect(h[event]!.slice(0, groups.length)).toEqual(groups);
  expect(h.PostToolUseFailure).toHaveLength(1);
  expect(h.PreToolUse).toBeUndefined();
  const bin = `${dataDir.replaceAll('\\', '/')}/bin/hook.mjs`;
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'PostToolUse', 'Stop']) {
    expect(h[event]!.at(-1)).toEqual({ hooks: [{ type: 'command', command: `"C:/Program Files/nodejs/node.exe" "${bin}" codex`,
      commandWindows: `& "C:/Program Files/nodejs/node.exe" "${bin}" codex`, timeout: 10, async: true }] });
  }
  expect(h.Interrupt!.at(-1).hooks[0]).toMatchObject({ timeout: 3, async: true });
  expect(h.SessionEnd!.at(-1).hooks[0].timeout).toBe(3);
  expect(h.SessionEnd!.at(-1).hooks[0].async).toBeUndefined();
});
it('changes nothing the second time', () => {
  apply(['codex-hooks', 'claude-retention']);
  expect(plan(['codex-hooks', 'claude-retention'])).toEqual([]);
});
it.each([
  ['two spaces', JSON.stringify(USER, null, 2)],
  ['four spaces, CRLF, BOM', '\uFEFF' + JSON.stringify(USER, null, 4).replaceAll('\n', '\r\n') + '\r\n'],
  ['tabs', JSON.stringify(USER, null, '\t') + '\n'],
  ['one line', JSON.stringify(USER)],
  ['formatted by hand', '{ "hooks": {\n  "Stop": [ { "hooks": [ {"type":"command", "command":"a \\"]}\\" b"} ] } ],\n  "x": [1,\n 2] }, "other": null }'],
])('gives back the original bytes on --remove: %s', (_n, text) => {
  fs.writeFileSync(hooksFile, text);
  apply(['codex-hooks']);
  const after = read(hooksFile);
  expect(after).not.toBe(text);
  expect(after.startsWith('\uFEFF')).toBe(text.startsWith('\uFEFF'));
  if (text.includes('\r\n')) expect(after.replaceAll('\r\n', '')).not.toContain('\n');
  if (text.includes('\r\n')) expect(after).toContain('\r\n            {\r\n');
  apply(['codex-hooks'], true);
  expect(read(hooksFile)).toBe(text);
});
it('creates hooks.json when Codex has none', () => {
  fs.rmSync(hooksFile);
  expect(apply(['codex-hooks'])).toEqual(['']);
  expect(Object.keys(hooks())).toHaveLength(7);
});
it('replaces its own entry in place when the command changed', () => {
  apply(['codex-hooks']);
  const [p] = planSetup(['codex-hooks'], { env, dataDir, node: '/new/node' });
  applyPlanned(p!, path.join(dataDir, 'backups'));
  expect(hooks().Stop).toHaveLength(2);
  expect(hooks().Stop![1].hooks[0].command).toContain('/new/node');
});
it.each([['broken', '{ "hooks": '], ['a comment', '{ // mine\n "hooks": {} }'], ['an odd shape', '{"hooks": []}'], ['an odd event', '{"hooks": {"Stop": {}}}']])(
  'refuses a file with %s and leaves it alone', async (_n, text) => {
    fs.writeFileSync(hooksFile, text);
    const r = await cli(['--codex-hooks', '--yes']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('hooks.json');
    expect(read(hooksFile)).toBe(text);
  });
it('refuses a file that is not UTF-8', async () => {
  const bytes = Buffer.from('\uFEFF' + JSON.stringify(USER), 'utf16le');
  fs.writeFileSync(hooksFile, bytes);
  expect((await cli(['--codex-hooks', '--yes'])).code).toBe(1);
  expect(fs.readFileSync(hooksFile).equals(bytes)).toBe(true);
});
it('writes nothing when the file changed after the diff was shown', () => {
  const [p] = plan(['codex-hooks']);
  fs.appendFileSync(hooksFile, '\n');
  const now = read(hooksFile);
  expect(() => applyPlanned(p!, path.join(dataDir, 'backups'))).toThrow(/changed/);
  expect(read(hooksFile)).toBe(now);
});
it('backs the file up first', () => {
  const before = read(hooksFile);
  const [backup] = apply(['codex-hooks']);
  expect(path.dirname(backup!)).toBe(path.join(dataDir, 'backups'));
  expect(read(backup!)).toBe(before);
  expect(fs.readdirSync(env.CODEX_HOME!).sort()).toEqual(['config.toml', 'hooks.json']);
});
it('raises the retention, and never lowers it', () => {
  apply(['claude-retention']);
  expect(JSON.parse(read(settingsFile))).toEqual({ cleanupPeriodDays: 365 });
  fs.writeFileSync(settingsFile, '{"cleanupPeriodDays": 30, "a": 1}');
  apply(['claude-retention']);
  expect(read(settingsFile)).toBe('{"cleanupPeriodDays": 365, "a": 1}');
  fs.writeFileSync(settingsFile, '{"cleanupPeriodDays": 9999}');
  expect(plan(['claude-retention'])).toEqual([]);
});
it('shows a diff of the changed lines only, with secrets masked', () => {
  fs.writeFileSync(settingsFile, JSON.stringify({ env: { API_TOKEN: 'abc123secretvalue' }, z: 1 }, null, 2));
  const { diff } = plan(['claude-retention'])[0]!;
  expect(diff).toContain('+  "cleanupPeriodDays": 365');
  expect(diff).not.toContain('abc123secretvalue');
  expect(diff.split('\n').filter((l) => /^[+-][^+-]/.test(l))).toHaveLength(3);
});

it('installs with --yes, copies the script, and says how to trust it', async () => {
  const r = await cli(['--codex-hooks', '--yes']);
  expect(r).toMatchObject({ code: 0, err: '' });
  expect(read(path.join(dataDir, 'bin', 'hook.mjs'))).toBe('// hook v1');
  expect(r.out).toContain('+');
  expect(r.out).toContain('Codex skips these hooks until you trust them: open /hooks in the Codex CLI, or Settings > Hooks in the desktop app.');
  expect((await cli(['--codex-hooks', '--yes'])).out).toContain('nothing to change');
});
it('writes nothing with --dry-run, or without a terminal and --yes', async () => {
  const before = read(hooksFile);
  for (const args of [['--codex-hooks', '--dry-run'], ['--codex-hooks', '--dry-run', '--yes'], ['--codex-hooks'], []]) {
    const r = await cli(args);
    expect(r.code).toBe(0);
    expect(r.out).toContain('hook.mjs');
    expect(r.out).toContain('Nothing was written');
  }
  expect(read(hooksFile)).toBe(before);
  expect(fs.existsSync(settingsFile)).toBe(false);
  expect(fs.readdirSync(dataDir)).toEqual([]);
});
it('asks about each item on its own, with only Codex hooks as a default yes', async () => {
  const r = await cli([], ['', '', '']);
  expect(r.asked.length).toBeGreaterThanOrEqual(2);
  expect(r.asked[0]).toContain('[Y/n]');
  for (const q of r.asked.slice(1)) expect(q).toContain('[y/N]');
  expect(hooks().Interrupt).toHaveLength(1);
  expect(fs.existsSync(settingsFile)).toBe(false);
  expect((await cli(['--claude-retention'], ['y'])).code).toBe(0);
  expect(JSON.parse(read(settingsFile)).cleanupPeriodDays).toBe(365);
});
it('a plain --yes installs only the default', async () => {
  await cli(['--yes']);
  expect(hooks().Interrupt).toHaveLength(1);
  expect(fs.existsSync(settingsFile)).toBe(false);
});
it('removes only its own entries, keeps the retention, and warns about hooks added later', async () => {
  await cli(['--codex-hooks', '--claude-retention', '--yes']);
  const j = JSON.parse(read(hooksFile));
  j.hooks.Stop.push(group('later'));
  fs.writeFileSync(hooksFile, JSON.stringify(j, null, 2));
  const r = await cli(['--remove', '--yes']);
  expect(r.code).toBe(0);
  expect(hooks()).toEqual({ ...USER.hooks, Stop: [...USER.hooks.Stop, group('later')] });
  expect(r.out).toContain('Stop');
  expect(r.out).toContain('trust');
  expect(r.out).toContain('cleanupPeriodDays');
  expect(JSON.parse(read(settingsFile)).cleanupPeriodDays).toBe(365);
});
it('never touches config.toml', async () => {
  for (const a of [['--yes'], ['--codex-hooks', '--yes'], ['--remove', '--yes'], ['--dry-run']]) await cli(a);
  expect(read(path.join(env.CODEX_HOME!, 'config.toml'))).toBe(CONFIG);
});
it('skips Codex when it is not installed, and rejects unknown options', async () => {
  fs.rmSync(env.CODEX_HOME!, { recursive: true });
  const r = await cli(['--codex-hooks', '--yes']);
  expect(r.out).toContain('Codex was not found');
  expect(fs.existsSync(env.CODEX_HOME!)).toBe(false);
  expect((await cli(['--nope'])).code).toBe(2);
});
it('starts Windows system programs by their full path only', () => {
  const files = fs.readdirSync(path.join(import.meta.dirname, '../src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  expect(files.length).toBeGreaterThan(20);
  for (const f of files) expect(fs.readFileSync(path.join(import.meta.dirname, '../src', f), 'utf8'), f).not.toMatch(/(?<!system32)[([]\s*['"`](powershell|cmd)(\.exe)?['"`]/);
});
