import { it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, type Db } from '../src/db/db.js';
import { configuration, configurationText, showCommand, type Homes } from '../src/configuration.js';
import { parseToml } from '../src/toml.js';

const NOW = new Date(2026, 11, 10, 12).getTime();
const KEY = 'q8Zr2LmT0vXc7NwB4kYp9JdH6sFa1GuE';
let db: Db; let root: string; let homes: Homes; let project: string;
const write = (file: string, text: string | object) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof text === 'string' ? text : JSON.stringify(text));
};
const view = (p: string | null = project) => configuration(db, homes, p, NOW);
beforeEach(() => {
  db = openDb(':memory:');
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad cfg '));
  project = path.join(root, 'work');
  fs.mkdirSync(project);
  homes = { claude: path.join(root, 'claude'), claudeJson: path.join(root, 'claude.json'), codex: path.join(root, 'codex'), shared: path.join(root, 'agents') };
  db.prepare("INSERT INTO session (id, harness, key, start_ms, last_event_ms, prompts, project) VALUES ('claude:a', 'claude', 'a', ?, ?, 1, ?)").run(NOW, NOW, project);
});

it('is calm when nothing is there', () => {
  for (const h of view().harnesses) expect(h).toMatchObject({ found: false, problems: [], docs: [], servers: [], hooks: [], rules: [], plugins: [] });
});
it('lists what Claude Code has, for you and in the project', () => {
  write(path.join(homes.claude, 'CLAUDE.md'), 'Be brief.\nThanks.\n');
  write(path.join(homes.claude, 'skills', 'pdf', 'SKILL.md'), '---\nname: pdf\ndescription: >\n  Reads\n  PDF files\n---\nText');
  write(path.join(homes.claude, 'skills', 'empty', 'note.txt'), 'no skill');
  write(path.join(homes.claude, 'commands', 'git', 'sync.md'), 'Sync it');
  write(path.join(project, '.claude', 'agents', 'tester.md'), '---\ndescription: "Runs tests"\n---\n');
  write(path.join(homes.claude, 'settings.json'), { model: 'opus', permissions: { allow: ['Bash(ls)'] }, hooks: { Stop: [{ matcher: '*', hooks: [{ type: 'command', command: `run --token ${KEY}` }] }] } });
  write(path.join(project, '.claude', 'settings.local.json'), { model: 'haiku', permissions: { deny: ['WebFetch'] }, enabledPlugins: { 'a@b': false } });
  const h = view().harnesses[0]!;
  expect(h.docs.map((d) => [d.kind, d.name, d.description, d.scope])).toEqual([
    ['instructions', 'CLAUDE.md', '', 'you'], ['skill', 'pdf', 'Reads PDF files', 'you'], ['command', 'git/sync', '', 'you'], ['agent', 'tester', 'Runs tests', 'project']]);
  expect(h.docs[0]).toMatchObject({ lines: 2, tokens: 5 });
  // The narrowest file wins.
  expect(h.facts.find((f) => f.name === 'Model')!.value).toBe('haiku');
  expect(h.rules).toEqual([{ effect: 'allow', rule: 'Bash(ls)', scope: 'you' }, { effect: 'deny', rule: 'WebFetch', scope: 'local' }]);
  expect(h.plugins).toEqual([{ name: 'a@b', enabled: false, scope: 'local' }]);
  expect(view(null).harnesses[0]!.docs.some((d) => d.scope === 'project')).toBe(false);
});
it('never shows a key, wherever it stands', () => {
  write(homes.claudeJson, {
    mcpServers: { web: { type: 'http', url: `https://me:${KEY}@api.example.com/${KEY}/mcp?key=${KEY}`, headers: { Authorization: `Bearer ${KEY}` } } },
    projects: { [project.replaceAll('\\', '/')]: { mcpServers: { local: { command: 'npx', args: ['-y', 'server', KEY, `https://x.example/${KEY}`], env: { API_KEY: KEY } } }, disabledMcpServers: ['web'] } },
  });
  write(path.join(homes.claude, 'settings.json'), { env: { SECRET: KEY }, statusLine: { command: `line --api-key=${KEY}` }, permissions: { allow: [`Bash(curl -H "x: ${KEY}")`] } });
  write(path.join(homes.codex, 'config.toml'), `[mcp_servers.db]\ncommand = "db"\nargs = ["--password", "${KEY}"]\nbearer_token_env_var = "DB_TOKEN"\n[mcp_servers.db.env]\nPASS = "${KEY}"\n`);
  const v = view();
  expect(JSON.stringify(v)).not.toContain(KEY);
  expect(v.harnesses[0]!.servers).toMatchObject([
    { name: 'web', target: 'https://api.example.com/…', secrets: ['Authorization'], enabled: false, scope: 'you' },
    { name: 'local', type: 'stdio', secrets: ['API_KEY'], enabled: true, scope: 'local' }]);
  expect(v.harnesses[1]!.servers).toMatchObject([{ name: 'db', secrets: ['PASS', 'DB_TOKEN'] }]);
});
it('keeps ordinary commands readable', () => {
  for (const c of ['node C:/Users/me/projects/tool-server-2026/mcp/server.ts', 'npx -y @scope/some-long-package-name@1.2.3', 'C:\\Users\\me\\.agentdash\\bin\\hook2026version12345678.cmd stop']) expect(showCommand(c)).toBe(c);
});
it('counts the calls of a server by the name in the logs', () => {
  write(homes.claudeJson, { mcpServers: { 'my docs': { command: 'docs' }, idle: { command: 'idle' } } });
  const add = db.prepare("INSERT INTO step (session_id, key, type, tool, mcp_server, start_ms, result) VALUES ('claude:a', ?, 'mcp', 'find', 'my_docs', ?, 'ok')");
  add.run('1', NOW - 1000); add.run('2', NOW - 2000); add.run('3', NOW - 40 * 864e5);
  expect(view().harnesses[0]!.servers).toMatchObject([{ name: 'my docs', calls: 2, lastMs: NOW - 1000 }, { name: 'idle', calls: 0, lastMs: null }]);
});
it('says which file is broken, without quoting it', () => {
  write(path.join(homes.claude, 'settings.json'), `{"token": "${KEY}" oops`);
  write(path.join(homes.codex, 'config.toml'), `model = "x"\ntoken = ${KEY} !\n`);
  const [c, x] = view().harnesses;
  expect(c!.problems).toEqual([`${path.join(homes.claude, 'settings.json')}: it is not valid JSON`]);
  expect(x!.problems[0]).toContain('line 2');
  expect(JSON.stringify([c, x])).not.toContain(KEY);
});
it('opens only the files it lists, masked', () => {
  const file = path.join(homes.claude, 'CLAUDE.md');
  write(file, 'Use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 here');
  const settings = path.join(homes.claude, 'settings.json');
  write(settings, { env: { A: KEY } });
  expect(configurationText(db, homes, null, file, NOW)!.text).not.toContain('abcdefghijklmnop');
  for (const p of [settings, homes.claudeJson, path.join(homes.claude, 'x', '..', 'settings.json'), '']) expect(configurationText(db, homes, null, p, NOW)).toBeNull();
  // A file of a project agentdash does not know stays closed.
  const other = path.join(root, 'other', 'CLAUDE.md');
  write(other, 'hello');
  expect(configurationText(db, homes, path.dirname(other), other, NOW)).toBeNull();
  expect(view(path.dirname(other)).project).toBeNull();
});
it('reads the settings of Codex', () => {
  write(path.join(homes.codex, 'config.toml'), `model = "gpt-6"\napproval_policy = "never"\n[projects.'${project}']\ntrust_level = "trusted"\n[plugins."a@b"]\nenabled = false\n`);
  write(path.join(homes.codex, 'skills', '.system', 'maker', 'SKILL.md'), '---\ndescription: Makes\n---');
  write(path.join(project, 'AGENTS.md'), 'Rules');
  const h = view().harnesses[1]!;
  expect(h.facts.map((f) => f.value)).toEqual(['gpt-6', 'Default', 'never', 'Default', 'Trusted']);
  expect(h.plugins).toEqual([{ name: 'a@b', enabled: false, scope: 'you' }]);
  expect(h.docs.map((d) => [d.name, d.scope])).toEqual([['maker', 'built in'], ['AGENTS.md', 'project']]);
});

it('reads TOML as settings files use it', () => {
  const plain = (s: string) => JSON.parse(JSON.stringify(parseToml(s)));
  expect(plain('a = 1_000 # n\r\nb.c = "x\\ty\\u00e9"\n"d e" = \'C:\\dir\'\n[t."x.y"]\nl = [1, # one\n  "two",\n]\ni = { k = true, n = { z = -1.5 } }\n[[r]]\nn = 1\n[[r]]\nn = 2\n[r.s]\nq = 3\n'))
    .toEqual({ a: 1000, b: { c: 'x\tyé' }, 'd e': 'C:\\dir', t: { 'x.y': { l: [1, 'two'], i: { k: true, n: { z: -1.5 } } } }, r: [{ n: 1 }, { n: 2, s: { q: 3 } }] });
  expect(plain('a = """\none\n  two \\\n   three"""\nb = \'\'\'\nraw\\n\'\'\'\nd = 2026-12-10T10:00:00Z')).toEqual({ a: 'one\n  two three', b: 'raw\\n', d: '2026-12-10T10:00:00Z' });
  expect(plain('__proto__.x = 1')).toEqual(JSON.parse('{"__proto__": {"x": 1}}'));
  expect(({} as any).x).toBeUndefined();
  for (const bad of ['a', 'a = ', 'a = "x', 'a = [1', 'a = nope', '[t', 'a = 1 b = 2', 'a = {b = 1']) expect(() => parseToml(bad), bad).toThrow(/line 1/);
});
