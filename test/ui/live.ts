import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const MIN = 60_000;
export const QUESTION = 'Which layout do you want for the archive page, one long list by year or one group per tag with the newest post first?';
export const liveId = (n: number): string => `claude:9000000${n}-1111-4111-8111-111111111111`;

type Step = [tool: string, input: object, result: string | null];
const sh = (command: string, result: string | null): Step => ['Bash', { command }, result];
const PASS = sh('npm test', ' Tests  48 passed (48)');
const FAIL = sh('npm test', ' Tests  3 failed | 45 passed (48)');

/** Open sessions, each with an idle process of its own: one waits for an OK, one asks something, one works and one has answered. Returns what stops the processes. */
export function writeLive(home: string): () => void {
  const now = Date.now();
  const claude = path.join(home, '.claude');
  const running: ChildProcess[] = [];
  const put = (file: string, text: string): void => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };

  function session(n: number, project: string, title: string, steps: Step[], answer: string | null, state: { status: string; waitingFor?: string }): void {
    const sessionId = liveId(n).slice('claude:'.length);
    const from = now - 30 * MIN;
    const log: string[] = [];
    const add = (o: object): void => { log.push(JSON.stringify({ uuid: `l${n}-${log.length}`, timestamp: new Date(from + log.length * MIN).toISOString(), sessionId, cwd: `C:\\work\\${project}`, gitBranch: 'main', ...o })); };
    const says = (content: object[], more = {}): void => add({ type: 'assistant', message: { id: `lm${n}-${log.length}`, model: 'claude-sonnet-4-5', content, ...more, usage: { input_tokens: 3000, output_tokens: 1200 } } });
    add({ type: 'user', turnOrigin: 'human', message: { role: 'user', content: title } });
    steps.forEach(([name, input, result], k) => {
      says([{ type: 'tool_use', id: `lt${n}-${k}`, name, input }]);
      if (result !== null) add({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `lt${n}-${k}`, content: result }] } });
    });
    if (answer) says([{ type: 'text', text: answer }], { stop_reason: 'end_turn' });
    put(path.join(claude, 'projects', `C--work-${project}`, `${sessionId}.jsonl`), `${log.join('\n')}\n`);
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e6)'], { stdio: 'ignore' });
    running.push(child);
    put(path.join(claude, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId, statusUpdatedAt: now - 3 * MIN, updatedAt: now, ...state }));
  }

  session(1, 'shop', 'Add tax to the checkout', [FAIL, PASS, sh('git push origin main', null)], null, { status: 'waiting', waitingFor: 'permission prompt' });
  session(2, 'blog', 'Rework the archive', [['Read', { file_path: 'C:\\work\\blog\\archive.md' }, 'text'], ['AskUserQuestion', { questions: [{ question: QUESTION }] }, null]], null, { status: 'waiting', waitingFor: 'question' });
  session(3, 'import', 'Make the import faster', [PASS, sh('node bench.js', null)], null, { status: 'busy' });
  session(4, 'docs', 'Rewrite the guide', [PASS, PASS, PASS, PASS, FAIL], 'The guide is rewritten.', { status: 'idle' });
  return () => { for (const c of running) c.kill(); };
}
