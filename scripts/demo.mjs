// Starts agentdash on made-up sessions, for development and screenshots. Nothing here is real, and your own
// ~/.claude, ~/.codex and ~/.agentdash are never touched.
//   npm run demo                 (one session works while you watch; --still stops at its first question)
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
  claude: { five: (t) => 14 + ((t - (NOW - 150 * MIN)) / (150 * MIN)) * 22, week: 31, fiveReset: NOW + 118 * MIN, weekReset: NOW + 3.4 * 1440 * MIN },
  codex: { five: (t) => 3 + ((t - (NOW - 200 * MIN)) / (200 * MIN)) * 6, week: 9, fiveReset: NOW + 96 * MIN, weekReset: NOW + 5.1 * 1440 * MIN },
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
  tool(name, input, ms, result, extra, failed = false, think = between(1500, 6000)) {
    this.t += think;
    const id = this.open = `toolu_${this.key()}`;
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

// One person's week: a till for a small café, a personal site, and now and then a second agent next to the first.
const TILL = 'C:\\dev\\kopi-till';
const SITE = 'C:\\dev\\portfolio';
const ago = (minutes) => NOW - minutes * MIN;

const pass = (n) => ` ✓ src/lib/cart.test.ts (11 tests) 38ms\n ✓ src/lib/receipt.test.ts (7 tests) 21ms\n\n Test Files  8 passed (8)\n      Tests  ${n} passed (${n})\n   Duration  3.12s`;
const FAIL = ` ❯ src/lib/cart.test.ts (12 tests | 1 failed)
   × rounds the discount to whole rupiah
     → expected 27499.5 to be 27500

 ❯ src/lib/cart.test.ts:61:31
     59|   const cart = addItem(empty, latte, 2);
     60|
     61|   expect(total(cart, 0.05)).toBe(27500);
       |                               ^

 Test Files  1 failed | 7 passed (8)
      Tests  1 failed | 63 passed (64)`;

/** Changes that look like work, by kind of file. */
const HUNKS = {
  tsx: [
    ['   const { cart, add, remove } = useCart();', '+  const [note, setNote] = useState("");', '+  const empty = cart.lines.length === 0;', ' ', '   return (', '-    <section className="cart">', '+    <section className="cart" aria-busy={saving}>',
      '+      {empty && <p className="hint">Tap a drink to start an order.</p>}', '       {cart.lines.map((line) => (', '-        <CartLine key={line.id} line={line} />', '+        <CartLine key={line.id} line={line} onRemove={() => remove(line.id)} />', '       ))}'],
    ['       <footer>', '-        <button onClick={pay}>Pay</button>', '+        <Money value={total(cart)} />', '+        <button onClick={pay} disabled={empty || saving}>', '+          {saving ? "Saving" : "Pay"}', '+        </button>', '       </footer>'],
    [' export function Receipt({ order }: Props) {', '-  const date = order.createdAt.toString();', '+  const date = formatDate(order.createdAt, "id-ID");', '   return ('],
  ],
  ts: [
    [' export function total(cart: Cart, discount = 0) {', '-  return subtotal(cart) * (1 - discount);', '+  const sum = subtotal(cart);', '+  return Math.round(sum - sum * discount);', ' }'],
    ['+/** Orders of one day, newest first. */', '+export async function ordersOn(day: Date) {', '+  return db.order.findMany({', '+    where: { createdAt: { gte: startOfDay(day), lt: endOfDay(day) } },', '+    include: { lines: true },', '+    orderBy: { createdAt: "desc" },', '+  });', '+}', ' '],
    ['+it("rounds the discount to whole rupiah", () => {', '+  const cart = addItem(empty, latte, 2);', '+  expect(total(cart, 0.05)).toBe(27500);', '+});', ' '],
    ['   const order = await db.order.create({ data });', '-  return Response.json(order);', '+  if (!order) return problem(409, "The order was already paid.");', '+  return Response.json(order, { status: 201 });'],
  ],
  css: [
    [' .menu {', '   display: grid;', '-  grid-template-columns: repeat(3, 1fr);', '+  grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));', '+  gap: 0.75rem;', ' }'],
    [' .button {', '-  height: 36px;', '+  min-height: 44px;', '+  touch-action: manipulation;', ' }'],
  ],
};
const hunk = (f) => pick(HUNKS[/\.tsx$|\.astro$/.test(f) ? 'tsx' : /\.css$/.test(f) ? 'css' : 'ts']);

/** Ordinary work on a few files: look, change, test, sometimes fail and repair. */
function work(s, files, turns) {
  turns.forEach(([ask, answer, size], n) => {
    if (n > 0) s.rest(between(1, 7));
    s.prompt(ask);
    const near = files.slice(0, 3 + n * 2);
    for (let i = 0; i < 3; i++) s.read(pick(near));
    for (let i = 0; i < size; i++) {
      s.t += between(5000, 48_000); // thinking
      const f = pick(near);
      const r = rnd();
      if (r < 0.34) s.read(f);
      else if (r < 0.42) s.search(pick(['useCart', 'formatDate', 'orderId', 'export function']));
      else if (r < 0.82) s.edit(f, hunk(f), between(4, 140));
      else if (rnd() < 0.2) {
        s.run('npm test', FAIL, between(3000, 6000), 1);
        s.edit(f, hunk(f), between(4, 140)).run('npm test', pass(between(52, 71)), between(3000, 6000));
      } else s.run('npm test', pass(between(52, 71)), between(3000, 6000));
    }
    s.run('npx tsc --noEmit', '', between(4000, 9000));
    if (n % 2 === 0 || n === turns.length - 1) s.run(`git commit -am "${(s.title ?? ask).slice(0, 48)}"`, '4 files changed');
    s.say(answer, true);
  });
  return s;
}

const CART = ['src/components/Cart.tsx', 'src/lib/cart.ts', 'src/lib/cart.test.ts', 'src/components/CartLine.tsx', 'src/hooks/useCart.ts', 'src/styles/cart.css', 'src/lib/money.ts'];
const RECEIPT = ['src/components/Receipt.tsx', 'src/lib/receipt.ts', 'src/lib/receipt.test.ts', 'src/lib/printer.ts', 'src/styles/print.css', 'src/lib/money.ts'];
const REPORT = ['src/pages/Report.tsx', 'src/api/report.ts', 'src/lib/report.ts', 'src/lib/report.test.ts', 'src/components/BarChart.tsx', 'src/styles/report.css', 'src/lib/db.ts'];
const LOGIN = ['src/pages/Login.tsx', 'src/api/session.ts', 'src/lib/pin.ts', 'src/lib/pin.test.ts', 'src/middleware.ts', 'src/lib/db.ts'];
const HOME = ['src/pages/index.astro', 'src/components/Projects.astro', 'src/styles/global.css', 'src/components/Header.astro', 'src/content/projects.ts'];

// Today: one longer session this morning, a short one after lunch, a question to Codex, and what is open now.
work(new Claude({ no: 101, cwd: TILL, branch: 'receipt-print', title: 'Print receipts on the thermal printer', t: ago(338) }).limits(), RECEIPT, [
  ['Receipts need to print on the 58 mm thermal printer at the counter. Start with the layout.', 'The receipt now has its own print layout for 58 mm paper. Long item names wrap instead of being cut.', 13],
  ['The total is cut off on the right side', 'The total was two characters too wide. It fits now, and amounts line up on the right.', 8],
  ['Print the café name and address on top, from settings', 'The header comes from settings. Without an address it only prints the name.', 11],
  ['Good. Add a button to print the last order again', 'There is a "Print again" button on the order page, and the copy says "Copy" at the top.', 9]]);
work(new Claude({ no: 102, cwd: TILL, title: 'Fix rounding in discounts', t: ago(196), model: 'claude-sonnet-5-5' }), CART, [
  ['A 5% discount on 28.950 gives a half rupiah. Fix the rounding.', 'Totals round once, at the end. I added a test for the exact amount you gave.', 7]]);
const site = work(new Codex({ no: 103, cwd: SITE, branch: 'projects-page', t: ago(27) }), HOME, [
  ['Add the café till to my projects page with a screenshot and three short sentences.', 'The till is on the projects page, first in the list. I left the text short. Do you want a link to the live version?', 9]]);

/** The session that is open now. */
const till = new Claude({ no: 104, cwd: TILL, branch: 'daily-report', title: 'Daily sales report', t: ago(34), context: 41_000 });
till.limits();
work(till, REPORT, [['I want a page with the sales of one day: total, number of orders, and the best sellers.', 'The report page shows the total, the number of orders and the five best sellers for the day you pick.', 15]]);
till.t = NOW - 20_000;
till.limits();
till.prompt('Nice. Also show sales per hour as a chart, and let me close the day so the numbers cannot change anymore.');

const PAST = [
  [TILL, 'Sign in with a PIN', LOGIN, [['Baristas share one tablet. Let them sign in with a four digit PIN.', 'Each barista has a PIN now. After five wrong tries the tablet waits a minute.', 14], ['Sign out by itself after 10 minutes without a tap', 'The tablet goes back to the PIN screen after ten quiet minutes. An open order is kept.', 8]]],
  [TILL, 'Menu grid for the tablet', CART, [['The menu is too small to tap on the tablet. Make it a grid with bigger buttons.', 'The menu is a grid that fills the width, and every button is at least 44 pixels high.', 10]]],
  [SITE, 'Dark theme', HOME, [['Add a dark theme that follows the system.', 'The site follows the system theme, with a switch in the header.', 9]]],
  [TILL, 'Split the bill', CART, [['Customers often ask to split the bill. Add that to the cart.', 'You can split by person or by item. The last part takes the rounding.', 16], ['The parts do not add up when there is a discount', 'The discount is now taken before splitting, so the parts add up.', 9]]],
  [TILL, 'Work without internet', ['src/lib/queue.ts', 'src/lib/queue.test.ts', 'src/hooks/useOnline.ts', 'src/sw.ts', 'src/api/orders.ts', 'src/components/Offline.tsx'], [['The wifi drops at the café. Orders must still go through and sync later.', 'Orders are kept on the tablet and sent when the connection is back, in the same order.', 20], ['How do I know something is not sent yet?', 'A small line at the top says how many orders still wait to be sent.', 6]]],
  [SITE, 'Speed up the home page', HOME, [['Lighthouse says 61 for performance. What is slow?', 'Two images were 3 MB each. They are 90 kB now and the score is 98.', 7]]],
  [TILL, 'Receipt number per day', RECEIPT, [['Restart the receipt number every day, like 1222-014', 'Receipt numbers now have the date first and start at 001 each day.', 8]]],
];
let next = 0;
for (let day = 1; day <= 12; day++) {
  const free = [0, 6].includes(new Date(ago(day * 1440)).getDay()) && day % 3 !== 0;
  for (let i = 0; !free && i < between(1, 2); i++) {
    const [cwd, title, files, turns] = PAST[next++ % PAST.length];
    const d = new Date(ago(day * 1440));
    d.setHours(10 + i * 5, between(0, 50));
    const o = { no: 200 + day * 10 + i, cwd, t: d.getTime(), branch: cwd === SITE ? 'main' : title.toLowerCase().replace(/[^a-z]+/g, '-') };
    work(next % 5 === 0 ? new Codex(o) : new Claude({ ...o, title, model: next % 3 === 0 ? 'claude-sonnet-5-5' : 'claude-opus-5-5' }), files, turns);
  }
}

const port = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : 0;
const env = { AGENTDASH_HOME: homes.data, CLAUDE_CONFIG_DIR: homes.claude, CODEX_HOME: homes.codex, PATH: process.env.PATH };
const app = await startApp({ env, port });
await app.ready;
const at = new URL(app.url);
const headers = { authorization: `Bearer ${at.searchParams.get('token')}`, 'content-type': 'application/json' };
const hook = (event, more = {}) => fetch(new URL('/api/hook', at), { method: 'POST', headers,
  body: JSON.stringify({ v: 1, harness: 'claude', sessionId: till.id, event, at: Date.now(), ...more }) });
await hook('UserPromptSubmit');
console.log(`agentdash demo is running at ${app.url}\nIts made-up logs are in ${root}`);
if (!args.includes('--no-open')) openBrowser(app.url);

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const MIGRATE = 'npx prisma migrate dev --name day-closed';
const code = (lines) => lines.map((l) => (l === '' ? '+' : `+${l}`));
/** What the open session does while you watch: [kind, target, lines or output, milliseconds, failed]. */
const TASKS = [
  { steps: [
    ['say', 'I will start with the chart, because it only reads data. Closing the day needs a change in the database.'],
    ['read', 'src/pages/Report.tsx'], ['read', 'src/components/BarChart.tsx'], ['read', 'src/lib/report.ts'],
    ['edit', 'src/lib/report.ts', [' ', ...code(['/** Sales per hour, from opening to closing. */', 'export function perHour(orders: Order[]) {', '  const hours = new Map<number, number>();', '  for (const o of orders) {', '    const h = o.createdAt.getHours();', '    hours.set(h, (hours.get(h) ?? 0) + o.total);', '  }', '  return [...hours].sort(([a], [b]) => a - b);', '}'])]],
    ['edit', 'src/lib/report.test.ts', code(['it("adds up sales per hour", () => {', '  expect(perHour([at(9, 25000), at(9, 18000), at(14, 30000)])).toEqual([[9, 43000], [14, 30000]]);', '});'])],
    ['run', 'npm test', FAIL, 5200, true], ['read', 'src/lib/report.test.ts'],
    ['edit', 'src/lib/report.ts', ['-    const h = o.createdAt.getHours();', '+    const h = localHour(o.createdAt);']],
    ['run', 'npm test', pass(66), 5000],
    ['edit', 'src/components/BarChart.tsx', HUNKS.tsx[0]], ['edit', 'src/pages/Report.tsx', HUNKS.tsx[1]], ['edit', 'src/styles/report.css', HUNKS.css[0]],
    ['run', 'git commit -am "Show sales per hour"', '5 files changed', 900],
    ['say', 'The chart is in. Now closing the day.'],
    ['read', 'prisma/schema.prisma'], ['read', 'src/api/orders.ts'],
    ['edit', 'prisma/schema.prisma', [' ', ...code(['model ClosedDay {', '  day      DateTime @id @db.Date', '  total    Int', '  closedAt DateTime @default(now())', '}'])]],
    ['ask', MIGRATE, 'Your database is now in sync with your schema.', 3000],
    ['edit', 'src/api/orders.ts', HUNKS.ts[3]], ['create', 'src/api/close-day.ts', 'import { db } from "../lib/db";\n\nexport async function POST(req: Request) {\n  const { day } = await req.json();\n  const orders = await ordersOn(new Date(day));\n  return Response.json(await db.closedDay.create({ data: { day, total: sum(orders) } }));\n}\n'],
    ['edit', 'src/pages/Report.tsx', HUNKS.tsx[1]], ['run', 'npm test', pass(69), 5400], ['run', 'npx tsc --noEmit', '', 3800],
    ['run', 'git commit -am "Close the day"', '4 files changed', 900]],
  answer: 'You can close a day from the report page. After that its orders are read-only, and the total is kept as it was.' },
  { ask: 'Can I get the report as a CSV for my accountant?', steps: [
    ['read', 'src/pages/Report.tsx'], ['read', 'src/lib/report.ts'], ['search', 'download'],
    ['create', 'src/lib/csv.ts', 'export const toCsv = (rows: string[][]) =>\n  rows.map((r) => r.map((c) => `"${c.replaceAll(\'"\', \'""\')}"`).join(",")).join("\\r\\n");\n'],
    ['create', 'src/lib/csv.test.ts', 'import { toCsv } from "./csv";\n\nit("quotes a comma", () => {\n  expect(toCsv([["a,b", "c"]])).toBe(\'"a,b","c"\');\n});\n'],
    ['run', 'npm test', pass(70), 5100], ['edit', 'src/pages/Report.tsx', HUNKS.tsx[1]], ['edit', 'src/api/report.ts', HUNKS.ts[1]], ['edit', 'src/styles/report.css', HUNKS.css[1]],
    ['run', 'npm test', pass(71), 5000], ['run', 'git commit -am "Download the report as CSV"', '5 files changed', 900]],
  answer: 'There is a Download button on the report page. The file opens in Excel with the columns in place.' },
  { ask: 'The bars should use the same green as the buttons.', steps: [
    ['read', 'src/styles/report.css'], ['search', '--green'], ['edit', 'src/styles/report.css', HUNKS.css[1]], ['edit', 'src/components/BarChart.tsx', HUNKS.tsx[0]],
    ['run', 'npm test', pass(71), 4800], ['run', 'git commit -am "Use one green"', '2 files changed', 900]],
  answer: 'The bars and the buttons now use the same green.' },
  { ask: 'On a day without sales the page is empty. Say something there.', steps: [
    ['read', 'src/pages/Report.tsx'], ['edit', 'src/pages/Report.tsx', HUNKS.tsx[0]], ['read', 'src/lib/report.test.ts'], ['edit', 'src/lib/report.test.ts', HUNKS.ts[2]],
    ['run', 'npm test', pass(72), 5000], ['run', 'git commit -am "Explain a day without sales"', '2 files changed', 900]],
  answer: 'A day without sales now says so, with a link to the last day that had some.' },
];

async function act([kind, target, body, ms, failed]) {
  till.t = Date.now();
  if (kind === 'say') return void till.say(target);
  const file = kind === 'run' || kind === 'ask' || kind === 'search' ? null : till.at(target);
  const [name, input] = kind === 'read' ? ['Read', { file_path: file }] : kind === 'search' ? ['Grep', { pattern: target }]
    : kind === 'edit' ? ['Edit', { file_path: file, old_string: 'a', new_string: 'b' }] : kind === 'create' ? ['Write', { file_path: file, content: body }] : ['Bash', { command: target }];
  till.tool(name, input, null, '', null, false, 0);
  const id = till.open;
  if (kind === 'ask') {
    await sleep(400);
    await hook('PermissionRequest', { command: target });
    await sleep(args.includes('--still') ? 2 ** 31 - 1 : 16_000);
    await hook('PostToolUse');
  }
  await sleep(ms ?? between(700, 1600));
  till.t = Date.now();
  if (kind === 'edit') {
    till.result(id, 'Updated.', { filePath: file, structuredPatch: [{ oldStart: 18, oldLines: body.filter((l) => l[0] !== '+').length, newStart: 18, newLines: body.filter((l) => l[0] !== '-').length, lines: body }] });
  } else if (kind === 'create') till.result(id, 'Created.', { type: 'create', filePath: file, content: body });
  else if (failed) till.result(id, `Exit code 1\n${body}`, `Error: Exit code 1\n${body}`, true);
  else till.result(id, body ?? '1\texport {};', { type: 'text', stdout: body ?? '', stderr: '' });
}

async function play() {
  for (let n = 0; ; n++) {
    // The two large tasks play once, the small ones take turns after that.
    const task = TASKS[n < TASKS.length ? n : 2 + (n % 2)];
    if (n > 0) {
      till.t = Date.now() - 2000;
      till.prompt(task.ask);
      await hook('UserPromptSubmit');
    }
    for (const step of task.steps) {
      await act(step);
      await sleep(between(1100, 2600));
    }
    till.t = Date.now() - 14_000;
    till.say(task.answer, true);
    await hook('Stop');
    await sleep(25_000);
  }
}
void play();

const stop = () => void app.stop().finally(() => {
  fs.rmSync(root, { recursive: true, force: true });
  process.exit(0);
});
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
