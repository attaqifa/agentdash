import { it, expect } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { maskSecrets, firstLine } from '../src/model/mask.js';
import { isTestCommand, isGitCommit, codexCommandText } from '../src/model/commands.js';
import { runsInOf } from '../src/model/runs-in.js';
import { resolveRepo } from '../src/model/repo.js';
import { measured } from '../src/model/provenance.js';

it('masks secrets and leaves ordinary text alone', () => {
  expect(maskSecrets('curl -H "Authorization: Bearer abc.def-1" x')).toBe('curl -H "Authorization: Bearer [masked]" x');
  expect(maskSecrets('export OPENAI_API_KEY=sk-proj-abcdef123456')).toBe('export OPENAI_API_KEY=[masked]');
  expect(maskSecrets('use sk-ant-abcdefgh1234 now')).toBe('use [masked] now');
  expect(maskSecrets('ghp_' + 'a'.repeat(36))).toBe('[masked]');
  expect(maskSecrets('AKIAABCDEFGHIJKLMNOP')).toBe('[masked]');
  expect(maskSecrets('password=hunter2\nIt fails')).toBe('password=[masked]\nIt fails');
  expect(maskSecrets('git commit -m "fix keyboard focus"')).toBe('git commit -m "fix keyboard focus"');
  expect(maskSecrets('npm test')).toBe('npm test');
});
it('takes a masked first line of at most 80 characters', () => {
  expect(firstLine('\n  Fix the login bug, password=hunter2\nIt fails')).toBe('Fix the login bug, password=[masked]');
  expect(firstLine('a'.repeat(100))).toHaveLength(80);
});
it.each(['npm test','npm run test:unit','pnpm test','yarn test','bun test','npx vitest run','vitest','jest --ci','pytest -q',
  'python -m pytest','go test ./...','cargo test','dotnet test','mvn test','./gradlew test','rspec','phpunit','deno test',
  'node --test','cd app && npm test','CI=1 npm test'])('%s is a test command', (c) => expect(isTestCommand(c)).toBe(true));
it.each(['npm install','git status','echo test','cat test.txt','npm run build'])('%s is not', (c) => expect(isTestCommand(c)).toBe(false));
it('detects git commits', () => {
  expect(isGitCommit('git commit -m "wip"')).toBe(true);
  expect(isGitCommit('git -C repo commit --amend')).toBe(true);
  expect(isGitCommit('git add . && git commit -m x')).toBe(true);
  expect(isGitCommit('git status')).toBe(false);
  expect(isGitCommit('echo git commit')).toBe(false);
});
it('shows the script for shell argv', () => {
  expect(codexCommandText(['bash', '-lc', 'cat src/server.ts'])).toBe('cat src/server.ts');
  expect(codexCommandText(['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command', 'Get-ChildItem'])).toBe('Get-ChildItem');
  expect(codexCommandText(['git', 'status'])).toBe('git status');
  expect(codexCommandText('ls -la')).toBe('ls -la');
});
it('maps where a session runs', () => {
  expect(runsInOf('claude', 'claude-desktop')).toBe('desktop');
  expect(runsInOf('claude', 'cli')).toBe('terminal');
  expect(runsInOf('codex', 'Codex Desktop')).toBe('desktop');
  expect(runsInOf('codex', 'orca_desktop')).toBe('orca');
  expect(runsInOf('codex', 'something-new')).toBe('other');
});
it('resolves a repo and a worktree', async () => {
  const d = await mkdtemp(path.join(os.tmpdir(), 'ad-'));
  await mkdir(path.join(d, 'repo/.git/worktrees/wt'), { recursive: true });
  await writeFile(path.join(d, 'repo/.git/worktrees/wt/commondir'), '../..\n');
  await mkdir(path.join(d, 'repo/src'), { recursive: true });
  await mkdir(path.join(d, 'wt'), { recursive: true });
  await writeFile(path.join(d, 'wt/.git'), `gitdir: ${path.join(d, 'repo/.git/worktrees/wt')}\n`);
  expect(resolveRepo(path.join(d, 'repo/src'))).toEqual({ root: path.join(d, 'repo'), worktree: null });
  expect(resolveRepo(path.join(d, 'wt'))).toEqual({ root: path.join(d, 'repo'), worktree: path.join(d, 'wt') });
  expect(resolveRepo(path.join(d, 'nope'))).toBeNull();
});
it('marks values by field and harness', () => {
  expect(measured('contextFill', 'claude', 0.1).mark).toBe('computed');
  expect(measured('contextFill', 'codex', 0.1).mark).toBe('recorded');
  expect(measured('apiValueUsd', 'codex', null)).toMatchObject({ value: null, mark: 'not_recorded' });
});
it('masks secrets in JSON keys, CLI flags, Basic auth, URLs and curl -u', () => {
  const cases: Array<[string, string]> = [
    [`curl -d '{"password":"hunter2"}'`, 'hunter2'],
    ['{"api_key": "abc123xyz"}', 'abc123xyz'],
    ['mysql --password hunter2', 'hunter2'],
    ['tool --token=tok999abc', 'tok999abc'],
    ['curl -u admin:hunter2 https://x', 'hunter2'],
    ['Authorization: Basic dXNlcjpodW50ZXIy', 'dXNlcjpodW50ZXIy'],
    ['psql postgres://u:hunter2@db/x', 'hunter2'],
  ];
  for (const [input, secret] of cases) expect(maskSecrets(input), input).not.toContain(secret);
  expect(maskSecrets('git status && npm test')).toBe('git status && npm test');
});
it('says that API value uses base-tier list prices', () => {
  expect(measured('apiValueUsd', 'claude', 1).origin).toContain('long-prompt tiers are not applied');
});
