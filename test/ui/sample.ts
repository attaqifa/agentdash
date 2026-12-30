import path from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

/** Made-up logs and settings, dated from today backwards. Nothing in here comes from a real session. */
export function writeSample(home: string): void {
  const claude = path.join(home, '.claude');
  const logs = path.join(claude, 'projects', 'C--work-shop');
  const put = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
  const usage = { input_tokens: 4000, output_tokens: 900, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 500 };

  function session(n: number, daysAgo: number, project: string, title: string, work: Array<[tool: string, input: object, output: string, extra?: object]>, answer: string | null) {
    const id = `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;
    const start = new Date();
    start.setDate(start.getDate() - daysAgo);
    start.setHours(10, 0, 0, 0);
    let i = 0;
    const lines: string[] = [];
    const add = (o: object) => lines.push(JSON.stringify({ uuid: `${n}-${i}`, timestamp: new Date(start.getTime() + i++ * 60_000).toISOString(), sessionId: id, cwd: `C:\\work\\${project}`, ...o }));
    const says = (content: object[], stop?: string) => add({ type: 'assistant', message: { id: `m-${n}-${i}`, model: 'claude-sonnet-4-5', content, ...(stop ? { stop_reason: stop } : {}), usage } });
    add({ type: 'user', turnOrigin: 'human', message: { role: 'user', content: title } });
    work.forEach(([name, input, output, extra], k) => {
      says([{ type: 'tool_use', id: `t-${n}-${k}`, name, input }]);
      add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t-${n}-${k}`, content: output }] }, ...extra });
    });
    if (answer) says([{ type: 'text', text: answer }], 'end_turn');
    else add({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
    put(path.join(logs, `${id}.jsonl`), lines.join('\n') + '\n');
  }
  const edit = (file: string): [string, object, string, object] => ['Edit', { file_path: file }, 'done',
    { toolUseResult: { filePath: file, structuredPatch: [{ newStart: 4, lines: [' x', '-old', '+new', '+more'] }] } }];
  const passed: [string, object, string] = ['Bash', { command: 'npm test' }, ' Tests  11 passed (11)'];
  const failed: [string, object, string] = ['Bash', { command: 'npm test' }, ' Tests  2 failed | 9 passed (11)'];
  const commit = (m: string): [string, object, string] => ['Bash', { command: `git commit -m "${m}"` }, `[main abc1234] ${m}`];

  session(1, 1, 'shop', 'Fix the login page', [edit('C:\\work\\shop\\login.ts'), failed, edit('C:\\work\\shop\\login.ts'), passed, commit('Keep people logged in')], 'The login works again.');
  session(2, 1, 'shop', 'Move the prices to a table', [edit('C:\\work\\shop\\prices.ts')], null);
  session(3, 2, 'blog', 'Write the about page', [['mcp__calendar__list', {}, '3 events'], edit('C:\\work\\blog\\about.md'), commit('Add an about page')], 'The page is there.');
  for (let d = 3; d < 12; d++) session(d + 1, d, d % 2 ? 'shop' : 'a-project-with-a-rather-long-name-that-does-not-fit', `Task of ${d} days ago`, [['Read', { file_path: 'a.ts' }, 'text'], passed], 'Done.');

  put(path.join(claude, 'CLAUDE.md'), '# How I work\n\nKeep changes small.\n');
  put(path.join(claude, 'skills', 'release-notes', 'SKILL.md'), `---\nname: release-notes\ndescription: Writes the notes for a release. ${'Use it when a version is about to go out and the changes need a summary. '.repeat(5)}\n---\n\nStart with what people notice.\n`);
  put(path.join(claude, 'settings.json'), JSON.stringify({
    model: 'sonnet',
    hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node greet.js' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node look.js' }] }] },
    permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'] },
  }));
  put(path.join(claude, '.claude.json'), JSON.stringify({ mcpServers: { calendar: { type: 'http', url: 'https://calendar.example/mcp' } } }));
  // Rates from an earlier day, so that no test asks the internet for them.
  put(path.join(home, '.agentdash', 'rates.json'), JSON.stringify({ base: 'USD', date: '2026-12-01', fetchedAt: 0, rates: { EUR: 0.9, IDR: 18_000, SGD: 1.3 } }));
  put(path.join(home, '.agentdash', 'prices.json'), JSON.stringify({ 'claude-sonnet-4-5': { input: 3, output: 15, cacheRead: 0.3, cacheWrite5m: 3.75, cacheWrite1h: 6 } }));
  mkdirSync(path.join(home, '.codex'), { recursive: true });
}
