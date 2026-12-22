// Starts agentdash on made-up sessions, for development and screenshots. Nothing here is real, and your own
// ~/.claude, ~/.codex and ~/.agentdash are never touched.
//   npm run demo                 (npm run demo -- --live keeps one session working)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp, openBrowser } from '../dist/app.js';

const args = process.argv.slice(2);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agentdash-demo-'));
const homes = { claude: path.join(root, 'claude'), codex: path.join(root, 'codex'), data: path.join(root, 'data') };
for (const d of Object.values(homes)) fs.mkdirSync(d, { recursive: true });

const MIN = 60_000;
const NOW = Date.now();
let seed = 7;
const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const between = (a, b) => Math.round(a + rnd() * (b - a));
const pick = (list) => list[Math.floor(rnd() * list.length)];
const uuid = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(n * 7919).padStart(12, '0')}`;
const iso = (t) => new Date(t).toISOString();

/** Used share of each quota window. The five-hour one rises through the day. */
const quota = {
  claude: { five: (t) => 21 + ((t - (NOW - 150 * MIN)) / (150 * MIN)) * 41, week: 38, fiveReset: NOW + 118 * MIN, weekReset: NOW + 3.4 * 1440 * MIN },
  codex: { five: (t) => 9 + ((t - (NOW - 200 * MIN)) / (200 * MIN)) * 16, week: 12, fiveReset: NOW + 96 * MIN, weekReset: NOW + 5.1 * 1440 * MIN },
};

/** Writes one Claude Code log. Every method moves the clock forward. */
class Claude {
  constructor(o) {
    Object.assign(this, { branch: 'main', model: 'claude-opus-5-5', entry: 'claude-desktop', context: 24_000, n: 0, sub: null }, o);
    this.id = uuid(this.no);
    this.dir = path.join(homes.claude, 'projects', this.cwd.replace(/[^A-Za-z0-9]/g, '-'));
    this.file = path.join(this.dir, `${this.id}.jsonl`);
    fs.mkdirSync(this.dir, { recursive: true });
    if (this.title) this.write({ type: 'ai-title', aiTitle: this.title });
  }
  key() { return `${this.no}-${++this.n}`; }
  at(f) { return `${this.cwd}\\${f.replaceAll('/', '\\')}`; }
  write(o, file = this.file) {
    const line = { uuid: `u-${this.key()}`, timestamp: iso(this.t), sessionId: this.id, cwd: this.cwd, gitBranch: this.branch,
      version: '2.1.352', entrypoint: this.entry, isSidechain: !!this.sub, ...o };
    fs.appendFileSync(file, JSON.stringify(line) + '\n');
  }
  assistant(content, stop = 'tool_use') {
    const grown = between(400, 2600);
    const usage = { input_tokens: between(3, 40), cache_read_input_tokens: this.context, output_tokens: between(80, 1400),
      cache_creation: { ephemeral_5m_input_tokens: grown, ephemeral_1h_input_tokens: 0 } };
    this.write({ type: 'assistant', message: { id: `msg_${this.key()}`, role: 'assistant', model: this.model, stop_reason: stop, content: [content], usage } }, this.sub?.file);
    if (!this.sub) this.context += grown;
  }
  prompt(text) {
    this.t += 2000;
    this.write({ type: 'user', turnOrigin: 'human', message: { role: 'user', content: text } });
    return this;
  }
  say(text, last = false) {
    this.t += between(3000, 14_000);
    this.assistant({ type: 'text', text }, last ? 'end_turn' : null);
    return this;
  }
  /** `ms` null leaves the step running. */
  tool(name, input, ms, result, extra, failed = false) {
    this.t += between(1500, 6000);
    const id = `toolu_${this.key()}`;
    this.assistant({ type: 'tool_use', id, name, input });
    if (ms === null) return this;
    this.t += ms;
    this.result(id, result, extra, failed);
    return this;
  }
  result(id, content, extra, failed = false) {
    this.write({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(failed ? { is_error: true } : {}) }] },
      toolUseResult: extra }, this.sub?.file);
  }
  read(f, text = '1\texport {};') { return this.tool('Read', { file_path: this.at(f) }, between(80, 700), text, { type: 'text' }); }
  search(pattern) { return this.tool('Grep', { pattern }, between(200, 900), 'src/index.ts:4', { mode: 'content' }); }
  edit(f, lines, from = 12) {
    const patch = { oldStart: from, oldLines: lines.filter((l) => l[0] !== '+').length, newStart: from, newLines: lines.filter((l) => l[0] !== '-').length, lines };
    return this.tool('Edit', { file_path: this.at(f), old_string: 'a', new_string: 'b' }, between(90, 400), 'Updated.', { filePath: this.at(f), structuredPatch: [patch] });
  }
  create(f, text) {
    return this.tool('Write', { file_path: this.at(f), content: text }, between(90, 400), 'Created.', { type: 'create', filePath: this.at(f), content: text });
  }
  run(command, out, ms = between(900, 9000), code = 0) {
    if (code === 0) return this.tool('Bash', { command }, ms, out, { stdout: out, stderr: '' });
    return this.tool('Bash', { command }, ms, `Exit code ${code}\n${out}`, `Error: Exit code ${code}\n${out}`, true);
  }
  agent(task, work, answer) {
    this.t += 2000;
    const id = `toolu_${this.key()}`;
    const agentId = `a${this.key().replace('-', 'f')}`;
    this.assistant({ type: 'tool_use', id, name: 'Agent', input: { description: task, prompt: task, subagent_type: 'Explore' } });
    const dir = path.join(this.dir, this.id, 'subagents');
    fs.mkdirSync(dir, { recursive: true });
    this.sub = { file: path.join(dir, `agent-${agentId}.jsonl`) };
    this.write({ type: 'user', message: { role: 'user', content: task } }, this.sub.file);
    work(this);
    this.say(answer);
    this.sub = null;
    this.t += 800;
    this.result(id, [{ type: 'text', text: answer }], { agentId, status: 'completed' });
    return this;
  }
  compact() {
    this.t += 4000;
    this.write({ type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: this.context, postTokens: 31_000, durationMs: 21_000 } });
    this.context = 31_000;
    this.t += 21_000;
    return this;
  }
  limits() {
    const q = quota.claude;
    const limits = [{ kind: 'session', percent: Math.max(1, Math.round(q.five(this.t))), resets_at: iso(q.fiveReset) }, { kind: 'weekly_all', percent: q.week, resets_at: iso(q.weekReset) }];
    this.write({ type: 'system', subtype: 'local_command', usageReport: { rate_limits: { limits } } });
    return this;
  }
  rest(minutes) { this.t += minutes * MIN; return this; }
  stop() {
    this.t += 2500;
    this.write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
    return this;
  }
}

/** Writes one Codex rollout with the same methods. */
class Codex {
  constructor(o) {
    Object.assign(this, { branch: 'main', model: 'gpt-6.2-sol', originator: 'codex-tui', context: 14_000, total: { i: 0, c: 0, o: 0, r: 0 }, n: 0 }, o);
    this.id = `019b${uuid(this.no).slice(4)}`;
    const d = new Date(this.t);
    const two = (n) => String(n).padStart(2, '0');
    const dir = path.join(homes.codex, 'sessions', String(d.getFullYear()), two(d.getMonth() + 1), two(d.getDate()));
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `rollout-${iso(this.t).slice(0, 19).replaceAll(':', '-')}-${this.id}.jsonl`);
    this.write('session_meta', { id: this.id, cwd: this.cwd, originator: this.originator, cli_version: '0.176.0', git: { branch: this.branch } });
    this.write('turn_context', { cwd: this.cwd, model: this.model });
  }
  write(type, payload) { fs.appendFileSync(this.file, JSON.stringify({ timestamp: iso(this.t), type, payload }) + '\n'); }
  item(item, ms = 0) {
    const start = this.t;
    this.t += ms;
    this.write('event_msg', { type: 'item_completed', started_at_ms: start, completed_at_ms: this.t, item: { id: `it_${this.no}_${++this.n}`, ...item } });
    return this;
  }
  tokens() {
    const input = this.context + between(200, 1800);
    const out = between(90, 1200);
    const s = this.total;
    s.i += input; s.c += Math.round(input * 0.86); s.o += out; s.r += Math.round(out * 0.4);
    this.context = input;
    const q = quota.codex;
    const secs = (ms) => Math.round(ms / 1000);
    this.write('event_msg', { type: 'token_count',
      info: { total_token_usage: { input_tokens: s.i, cached_input_tokens: s.c, output_tokens: s.o, reasoning_output_tokens: s.r },
        last_token_usage: { total_tokens: input + out }, model_context_window: 258_400 },
      rate_limits: { primary: { used_percent: Math.max(1, Math.round(q.five(this.t))), window_minutes: 300, resets_at: secs(q.fiveReset) },
        secondary: { used_percent: q.week, window_minutes: 10080, resets_at: secs(q.weekReset) } } });
    return this;
  }
  prompt(text) { this.t += 2000; return this.item({ type: 'UserMessage', content: [{ type: 'text', text }] }); }
  say(text, last = false) {
    this.t += between(3000, 12_000);
    this.item({ type: 'AgentMessage', phase: last ? 'final_answer' : 'commentary', content: [{ type: 'Text', text }] }).tokens();
    if (last) this.write('event_msg', { type: 'task_complete' });
    return this;
  }
  shell(command, out, ms, code, parsed) {
    this.t += between(1500, 7000);
    return this.item({ type: 'CommandExecution', command: ['bash', '-lc', command], cwd: this.cwd, exit_code: code,
      status: code ? 'failed' : 'completed', aggregated_output: out, parsed_cmd: parsed }, ms).tokens();
  }
  read(f, text = 'export {};') { return this.shell(`sed -n '1,220p' ${f}`, text, between(60, 500), 0, [{ type: 'read', path: f }]); }
  search(pattern) { return this.shell(`rg -n "${pattern}" src`, 'src/index.ts:4', between(60, 500), 0, [{ type: 'search', query: pattern }]); }
  run(command, out, ms = between(900, 9000), code = 0) { return this.shell(command, out, ms, code, [{ type: 'unknown', cmd: command }]); }
  change(changes) { this.t += between(2000, 9000); return this.item({ type: 'FileChange', changes, status: 'completed' }, between(60, 300)).tokens(); }
  edit(f, lines, from = 12) {
    const head = `@@ -${from},${lines.filter((l) => l[0] !== '+').length} +${from},${lines.filter((l) => l[0] !== '-').length} @@`;
    return this.change({ [`${this.cwd}/${f}`]: { type: 'update', unified_diff: `${head}\n${lines.join('\n')}\n` } });
  }
  create(f, text) { return this.change({ [`${this.cwd}/${f}`]: { type: 'add', content: text } }); }
  rest(minutes) { this.t += minutes * MIN; return this; }
}

const TIDE = 'C:\\work\\tidemark';
const NOTES = 'C:\\work\\field-notes';
const LEDGER = '/home/demo/ledger';
const ago = (minutes) => NOW - minutes * MIN;

const pass = (n) => ` ✓ test/tides.test.ts (${n} tests) 214ms\n\n Test Files  9 passed (9)\n      Tests  ${n} passed (${n})\n   Duration  2.31s`;
const FAIL = ` ❯ test/webhook.test.ts (12 tests | 1 failed)
   × retries a delivery that timed out
     → expected 1 to be 3

 ❯ test/webhook.test.ts:48:27
     46|   await deliver(hook, reading);
     47|
     48|   expect(calls.length).toBe(3);
       |                        ^

 Test Files  1 failed | 8 passed (9)
      Tests  1 failed | 87 passed (88)`;

// The session the screens lead with: it fails, recovers, commits, and now waits for a permission.
const webhook = new Claude({ no: 101, cwd: TIDE, branch: 'webhook-retry', title: 'Retry webhook deliveries that time out', t: ago(38) });
webhook.limits()
  .prompt('Webhook deliveries that time out are lost. Retry them three times with a growing pause, and keep the failures so we can look at them.')
  .say("I'll look at how deliveries are sent today and where a failure ends up.")
  .search('deliver(')
  .read('src/webhook/deliver.ts', `1\timport { request } from "../http.js";
2\timport type { Hook, Reading } from "../types.js";
3\t
4\t/** Sends one reading to one hook. */
5\texport async function deliver(hook: Hook, reading: Reading) {
6\t  const res = await request(hook.url, { method: "POST", body: JSON.stringify(reading) });
7\t  if (!res.ok) log.warn("delivery failed", hook.id);
8\t}`)
  .read('src/webhook/queue.ts').read('src/http.ts').read('test/webhook.test.ts')
  .agent('Find every place that sends a webhook or swallows a delivery error',
    (c) => c.search('request(').read('src/jobs/hourly.ts').read('src/jobs/storm.ts').search('catch').read('src/log.ts'),
    'Three callers send webhooks: `queue.ts`, `jobs/hourly.ts` and `jobs/storm.ts`. Only `storm.ts` catches errors, and it drops them.')
  .say('A timeout throws inside `request`, so the warning on line 7 never runs. I will put the retry in `deliver` itself, so all three callers get it.')
  .edit('src/webhook/deliver.ts', [
    ' /** Sends one reading to one hook. */',
    '-export async function deliver(hook: Hook, reading: Reading) {',
    '-  const res = await request(hook.url, { method: "POST", body: JSON.stringify(reading) });',
    '-  if (!res.ok) log.warn("delivery failed", hook.id);',
    '+export async function deliver(hook: Hook, reading: Reading, pause = wait) {',
    '+  for (let attempt = 1; ; attempt++) {',
    '+    try {',
    '+      const res = await request(hook.url, { method: "POST", body: JSON.stringify(reading) });',
    '+      if (res.ok) return;',
    '+    } catch (e) {',
    '+      if (attempt === ATTEMPTS) return keepFailure(hook, reading, e);',
    '+    }',
    '+    await pause(PAUSE_MS * 2 ** attempt);',
    '+  }',
    ' }'], 4)
  .create('src/webhook/failures.ts', `import { db } from "../db.js";
import type { Hook, Reading } from "../types.js";

/** Keeps a delivery that never arrived, so someone can look at it or send it again. */
export function keepFailure(hook: Hook, reading: Reading, why: unknown) {
  db.prepare("INSERT INTO failed_delivery (hook_id, reading_id, why, at) VALUES (?, ?, ?, ?)")
    .run(hook.id, reading.id, String(why), Date.now());
}
`)
  .edit('test/webhook.test.ts', ['   expect(calls).toEqual([hook.url]);', ' });', '+it("retries a delivery that timed out", async () => {', '+  server.hang(2);',
    '+  await deliver(hook, reading, async () => {});', '+  expect(calls.length).toBe(3);', '+});'], 40)
  .run('npm test', FAIL, 7400, 1)
  .say('A 5xx answer on the last attempt falls through and pauses again. The loop has to stop there too.')
  .read('src/webhook/deliver.ts')
  .edit('src/webhook/deliver.ts', ['     } catch (e) {', '-      if (attempt === ATTEMPTS) return keepFailure(hook, reading, e);', '+      why = e;', '     }',
    '+    if (attempt === ATTEMPTS) return keepFailure(hook, reading, why);', '     await pause(PAUSE_MS * 2 ** attempt);'], 14)
  .run('npm test', FAIL, 7100, 1)
  .edit('src/webhook/deliver.ts', ['-const ATTEMPTS = 1;', '+const ATTEMPTS = 3;'], 3)
  .run('npm test', pass(88), 6900)
  .run('git add -A && git commit -m "Retry webhook deliveries that time out"', '[webhook-retry 4be1c07] Retry webhook deliveries that time out\n 3 files changed, 41 insertions(+), 5 deletions(-)')
  .say('Timed out deliveries are now tried three times, waiting 1, 2 and 4 seconds. What still fails goes to a `failed_delivery` table.\n\nThe table needs a migration before this runs outside the tests. Shall I add it?', true)
  .rest(19).limits()
  .prompt('Yes, add the migration. Then show the failures on the hook page.')
  .read('migrations/014_hooks.sql').read('src/pages/hook.ts').search('migrate')
  .create('migrations/015_failed_delivery.sql', `CREATE TABLE failed_delivery (
  id INTEGER PRIMARY KEY,
  hook_id INTEGER NOT NULL REFERENCES hook(id),
  reading_id INTEGER NOT NULL REFERENCES reading(id),
  why TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX failed_delivery_hook ON failed_delivery(hook_id, at);
`)
  .edit('src/pages/hook.ts', ['   const last = lastDelivery(hook.id);', '+  const failed = failedDeliveries(hook.id, 20);', '   return page(`Hook ${hook.name}`, [',
    '     deliveryTable(last),', '+    failed.length > 0 && section("Failed deliveries", failureTable(failed)),', '   ]);'], 22)
  .run('npx tsc --noEmit', '')
  .run('npm test', pass(91), 7200)
  .say('The page and the migration are ready. I need to run the migration on the local database to check the page.')
  .limits();
const MIGRATE = 'npm run migrate -- --database ./data/tidemark.db';
const asksAt = Math.min(NOW - 60_000, webhook.t + 8000);
webhook.tool('Bash', { command: MIGRATE }, null);

const running = new Codex({ no: 102, cwd: LEDGER, branch: 'import-ofx', t: ago(26) });
running.prompt('Import OFX bank files. Match transactions we already have so nothing is counted twice.')
  .read('src/import/csv.rs').read('src/import/mod.rs').search('fn import').read('src/model/entry.rs')
  .say('The CSV importer already has a matching step. I will move it out so both formats use it.')
  .create('src/import/matching.rs', `//! Finds entries that are already in the ledger.

use crate::model::Entry;

/// Same account, same amount, at most three days apart.
pub fn is_same(a: &Entry, b: &Entry) -> bool {
    a.account == b.account && a.amount == b.amount && (a.date - b.date).num_days().abs() <= 3
}
`)
  .edit('src/import/csv.rs', [' use crate::model::Entry;', '-use std::collections::HashSet;', '+use super::matching::is_same;', ' '], 1)
  .run('cargo test', 'test import::csv::skips_known_entries ... ok\n\ntest result: ok. 34 passed; 0 failed', 21_000)
  .create('src/import/ofx.rs', `//! Reads OFX 1.x and 2.x statements.

pub fn parse(text: &str) -> Result<Vec<Entry>, ImportError> {
    let body = text.split_once("<OFX>").ok_or(ImportError::NotOfx)?.1;
    transactions(body).map(entry).collect()
}
`)
  .run('cargo test ofx', 'error[E0425]: cannot find function `entry` in this scope\n --> src/import/ofx.rs:5:28', 9000, 101)
  .edit('src/import/ofx.rs', ['+use super::fields::entry;', ' ', ' pub fn parse(text: &str) -> Result<Vec<Entry>, ImportError> {'], 3)
  .run('cargo test ofx', 'test import::ofx::reads_a_statement ... ok\ntest import::ofx::keeps_cents ... ok\n\ntest result: ok. 6 passed; 0 failed', 14_000)
  .read('tests/fixtures/statement.ofx');
running.t = NOW - 40_000;
running.run('cargo clippy --all-targets -- -D warnings', 'Finished dev [unoptimized] in 11.20s', 11_200);

const FILES = {
  [TIDE]: ['src/tides/harmonics.ts', 'src/tides/station.ts', 'src/pages/station.ts', 'src/http.ts', 'src/db.ts', 'test/tides.test.ts', 'src/pages/map.ts', 'src/style/map.css'],
  [NOTES]: ['app/Editor.tsx', 'app/List.tsx', 'app/sync/queue.ts', 'app/sync/merge.ts', 'app/theme.ts', 'app/Photo.tsx', 'test/merge.test.ts'],
  [LEDGER]: ['src/report/month.rs', 'src/report/table.rs', 'src/model/entry.rs', 'src/cli.rs', 'tests/report.rs'],
};
const LINES = [
  [' const rows = readings.slice(from, to);', '-return rows.map(toPoint);', '+return rows.filter(isValid).map(toPoint);'],
  [' {', '+  if (list.length === 0) return null;', '   const first = list[0];'],
  ['-const LIMIT = 50;', '+const LIMIT = 200;', ' '],
  [' export const theme = {', '-  accent: "#0a7",', '+  accent: "#086",', '+  accentQuiet: "#cfe5df",', ' };'],
];
const REMARKS = ['The value is read before the station loads, so it is empty the first time.', 'Both callers need the same check. I will move it into one place.',
  'That test covers the old rounding. I will change it to the new one.'];

/** Fills a session with ordinary work: read, change, test, sometimes fail. */
function work(s, turns, size) {
  turns.forEach(([ask, answer], n) => {
    if (n > 0) s.rest(between(2, 17));
    s.prompt(ask);
    for (let i = 0; i < size; i++) {
      const f = pick(FILES[s.cwd]);
      const r = rnd();
      if (r < 0.42) s.read(f);
      else if (r < 0.55) s.search(pick(['TODO', 'export function', 'station', 'merge(']));
      else if (r < 0.8) s.edit(f, pick(LINES), between(4, 180));
      else {
        const failed = rnd() < 0.28;
        s.run(s.cwd === LEDGER ? 'cargo test' : 'npm test', failed ? FAIL : pass(between(40, 91)), between(4000, 24_000), failed ? 1 : 0);
      }
      if (rnd() < 0.12) s.say(pick(REMARKS));
    }
    if (rnd() < 0.6) s.run(`git commit -am "${(s.title ?? ask).slice(0, 48)}"`, '1 file changed');
    s.say(answer, true);
  });
  return s;
}

work(new Claude({ no: 103, cwd: TIDE, branch: 'station-map', title: 'Show nearby stations on a map', t: ago(402), model: 'claude-sonnet-5-5' }).limits(), [
  ['Show the stations within 50 km on a small map on the station page.', 'The station page now has a map with the stations within 50 km. Selecting one opens its page.'],
  ['The labels overlap when two stations are close. Can you fix that?', 'Labels now move apart when they would touch, and the least used station loses its label first.'],
  ['Use the same blue as the tide chart.', 'The map uses the tide chart blue in both themes.']], 14);
work(new Codex({ no: 104, cwd: LEDGER, branch: 'month-report', t: ago(338), originator: 'Codex Desktop' }), [
  ['Add a monthly report with totals per account.', 'Run `ledger report month 2026-11` to see totals per account, with the change from the month before.'],
  ['Right-align the amounts.', 'Amounts are right-aligned, and negative ones keep their sign next to the number.']], 12);
const long = new Claude({ no: 105, cwd: NOTES, branch: 'offline-sync', title: 'Sync notes that were edited offline', t: ago(291), entry: 'cli', context: 96_000 }).limits();
work(long, [['Notes edited on two devices while offline overwrite each other. Merge them by paragraph instead.',
  'Notes now merge by paragraph. When both devices changed the same one, both versions are kept.']], 34);
long.compact();
work(long, [['It duplicates the title when both sides changed it.', 'The title is now merged as one line, and the newer edit wins.'],
  ['Also handle deleted notes.', 'A deleted note stays deleted unless the other device changed it afterwards.']], 26);
work(new Codex({ no: 106, cwd: NOTES, t: ago(148), model: 'gpt-6.2-nova' }), [
  ['Why does the photo picker open twice on Android?', 'The picker opens from both the press handler and the focus effect. Removing the effect fixes it.']], 9);
new Claude({ no: 107, cwd: TIDE, title: 'Speed up the harmonics table', t: ago(124), model: 'claude-haiku-5-5' })
  .prompt('The harmonics table takes 4 seconds to build. Find out why.').read('src/tides/harmonics.ts')
  .run('node --cpu-prof scripts/build-table.js', 'Profile written', 31_000).search('Math.cos').read('src/tides/station.ts').stop();
const crashed = new Codex({ no: 108, cwd: LEDGER, branch: 'currency', t: ago(97) });
crashed.prompt('Support accounts in more than one currency.').read('src/model/entry.rs').read('src/report/table.rs').edit('src/model/entry.rs', LINES[1])
  .run('cargo build', 'Compiling ledger v0.9.0', 12_000);
work(new Claude({ no: 109, cwd: NOTES, branch: 'dark-theme', title: 'Dark theme for the editor', t: ago(17), model: 'claude-sonnet-5-5' }), [
  ['Add a dark theme to the editor. Follow the system setting.', 'The editor follows the system theme. I kept the paper colour for printed notes. Do you want a manual switch as well?']], 13);

// Earlier days, so the list and its filters have something to hold.
const PAST = [
  [TIDE, 'Draw the tide curve with real sunrise times', 'Read the sunrise times from the station and draw them on the tide curve.'],
  [TIDE, 'Cache station lookups', 'Station lookups hit the database on every request. Cache them.'],
  [NOTES, 'Attach photos to a note', 'Let me attach photos to a note, and shrink them before upload.'],
  [NOTES, 'Search inside notes', 'Add search that also looks inside the text of the notes.'],
  [LEDGER, 'Split a transaction', 'I want to split one transaction over several accounts.'],
  [LEDGER, 'Export to CSV', 'Export any report to CSV.'],
  [TIDE, 'Storm warning emails', 'Send an email when the forecast passes the warning level.'],
  [NOTES, 'Fix the flaky merge test', 'test/merge.test.ts fails about once in ten runs. Find out why.'],
];
for (let day = 1; day <= 16; day++) {
  const count = between(1, 4);
  for (let i = 0; i < count; i++) {
    const [cwd, title, ask] = PAST[(day * 3 + i) % PAST.length];
    const o = { no: 200 + day * 10 + i, cwd, t: NOW - day * 1440 * MIN - between(20, 520) * MIN, branch: pick(['main', title.toLowerCase().replace(/[^a-z]+/g, '-')]) };
    const s = cwd === LEDGER || rnd() < 0.35 ? new Codex(o) : new Claude({ ...o, title, model: pick(['claude-opus-5-5', 'claude-sonnet-5-5']) });
    work(s, [[ask, 'Done, and the tests pass.'], ...(rnd() < 0.5 ? [['Can you add a test for the empty case?', 'Added.']] : [])], between(6, 24));
  }
}

const port = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : 0;
const env = { AGENTDASH_HOME: homes.data, CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, PATH: process.env.PATH };
const app = await startApp({ env, port });
await app.ready;
const at = new URL(app.url);
const headers = { authorization: `Bearer ${at.searchParams.get('token')}`, 'content-type': 'application/json' };
const hook = (body) => fetch(new URL('/api/hook', at), { method: 'POST', body: JSON.stringify({ v: 1, ...body }), headers });
await hook({ harness: 'claude', sessionId: webhook.id, event: 'PermissionRequest', at: Math.max(asksAt, webhook.t + 1000), command: MIGRATE });
await hook({ harness: 'codex', sessionId: running.id, event: 'PostToolUse', at: running.t });
await hook({ harness: 'codex', sessionId: crashed.id, event: 'UserPromptSubmit', at: crashed.t, pid: 2 ** 22 - 3 }); // no such process
console.log(`agentdash demo is running at ${app.url}\nIts made-up logs are in ${root}`);
if (!args.includes('--no-open')) openBrowser(app.url);

if (args.includes('--live')) {
  setInterval(() => {
    running.t = Date.now() - 6000;
    const f = pick(FILES[LEDGER]);
    pick([() => running.read(f), () => running.edit(f, pick(LINES)), () => running.run('cargo test', 'test result: ok. 40 passed; 0 failed', 3000)])();
  }, 5000);
}
const stop = () => void app.stop().finally(() => {
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(0);
});
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
