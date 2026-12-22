import { it, expect, beforeAll } from 'vitest';
import { openDb } from '../src/db/db.js';
import { Engine } from '../src/engine.js';
import { createClaudeAdapter } from '../src/adapters/claude/adapter.js';
import { createCodexAdapter } from '../src/adapters/codex/adapter.js';
import { sessionMarks } from '../src/queries/marks.js';
import { getSession, sessionPrompts, sessionSteps, type SessionDetail, type StepRow } from '../src/queries/session.js';
import type { NeedsYou } from '../src/queries/now.js';
import { agentLanes, busyTimes, marksOf, numbersAt, type SessionData } from '../web/src/flow/model.js';
import { buildScale, stretches, ticks } from '../web/src/flow/scale.js';
import { ago, dayName, duration, moment, percent, short, usd, within } from '../web/src/lib/format.js';
import { modelName, placeName, resumeCommand, stepLine, titleOf } from '../web/src/lib/names.js';
import { levelOf, sentence } from '../web/src/lib/needs.js';
import { blocks, inline } from '../web/src/lib/rich.js';
import { doing, helpersAt, layoutMap, placeNames, touchedUpTo } from '../web/src/map/layout.js';
import { B, CLAUDE_SID, CODEX_SID, copyFixtures, testTables } from './helpers.js';

const MIN = 60_000;
const step = (o: Partial<StepRow>): StepRow => ({
  key: 'k', agentKey: '', parentStepKey: null, promptSeq: 1, type: 'read', tool: null, mcpServer: null, startMs: 0, endMs: 0, result: 'ok', exitCode: null,
  isTest: false, isCommit: false, command: null, linesAdded: 0, linesRemoved: 0, files: [], ...o,
});
const touch = (path: string, op = 'edit', added = 1): StepRow['files'][number] => ({ path, op, added, removed: 0 } as StepRow['files'][number]);

it('writes numbers the way people read them', () => {
  expect([0, 400, 38_000, 252_000, 6_120_000, 187_200_000].map(duration)).toEqual(['0s', '0.4s', '38s', '4m 12s', '1h 42m', '2d 4h']);
  expect([942, 12_400, 999_960, 3_100_000, 250_000_000].map(short)).toEqual(['942', '12.4k', '1.0M', '3.1M', '250M']);
  expect([0, 0.004, 3.456, 1234.5].map(usd)).toEqual(['$0.00', '<$0.01', '$3.46', '$1,235']);
  expect([0, 0.004, 0.5].map(percent)).toEqual(['0%', '<1%', '50%']);
  expect([5_000, 3 * MIN, 30 * 3_600_000].map(ago)).toEqual(['just now', '3m ago', '1d ago']);
});
it('names a moment by what the reader needs', () => {
  const now = Date.UTC(2026, 11, 22, 12);
  const h = 3_600_000;
  expect([now - h, now - 24 * h, now - 72 * h, now - 480 * h, now - 9000 * h].map((t) => moment(t, now))).toEqual(['11:00', 'yesterday 12:00', 'Saturday 12:00', '2 December', '12 December 2025']);
  expect([now, now - 24 * h, now - 96 * h].map((t) => dayName(t, now))).toEqual(['Today', 'Yesterday', 'Friday 18 December']);
});
it('shortens paths inside the project only', () => {
  expect(within('C:\\work\\app\\src\\a.ts', 'c:/work/app')).toBe('src/a.ts');
  expect(within('/work/App/a.ts', '/work/app')).toBe('/work/App/a.ts');
  expect(within('/work/app-two/a.ts', '/work/app/')).toBe('/work/app-two/a.ts');
});
it('names models, places, titles and steps', () => {
  expect(['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'gpt-6.2-sol', 'my-model'].map(modelName)).toEqual(['Opus 5.5', 'Haiku 4.5', 'GPT-6.2 Sol', 'my-model']);
  expect(['desktop', 'orca', 'other', null].map(placeName)).toEqual(['in the desktop app', 'in Orca', '', '']);
  expect([titleOf(null), titleOf('Fix it'), titleOf('a'.repeat(80))]).toEqual(['Untitled session', 'Fix it', `${'a'.repeat(80)}…`]);
  expect(resumeCommand(CLAUDE_SID)).toMatch(/^claude --resume [\w-]+$/);
  expect(resumeCommand(CODEX_SID)).toMatch(/^codex resume [\w-]+$/);
  expect(stepLine(step({ type: 'command', command: 'npm test', isTest: true }), null)).toEqual({ verb: 'Tested', target: 'npm test', code: true });
  expect(stepLine(step({ type: 'edit', files: [touch('/w/a.ts')] }), '/w')).toEqual({ verb: 'Edited', target: 'a.ts', code: false });
});

it('folds quiet stretches and maps time both ways', () => {
  expect(stretches([[20, 30], [0, 10], [25, 28]], 5)).toEqual([[0, 10], [20, 30]]);
  const s = buildScale([[0, MIN], [60 * MIN, 62 * MIN]], 1000);
  expect(s.parts.map((p) => p.fold)).toEqual([false, true, false]);
  expect([s.x(0), s.x(62 * MIN), s.x(-5), s.x(99 * MIN)]).toEqual([0, 1000, 0, 1000]);
  // Two minutes of work are twice as wide as one, however long the pause between them was.
  expect((s.parts[2]!.x1 - s.parts[2]!.x0) / (s.parts[0]!.x1 - s.parts[0]!.x0)).toBeCloseTo(2);
  for (const t of [0, 30_000, MIN, 30 * MIN, 61 * MIN]) expect(s.t(s.x(t))).toBeCloseTo(t, 3);
});
it('keeps a scale usable at its limits', () => {
  const none = buildScale([], 500);
  expect([none.parts, none.x(5), none.t(5), ticks(none)]).toEqual([[], 0, 0, []]);
  const point = buildScale([[7, 7]], 500);
  expect([point.x(7), point.t(250)]).toEqual([0, 7]);
  const many = buildScale(Array.from({ length: 400 }, (_, i): [number, number] => [i * 10 * MIN, i * 10 * MIN + 1000]), 300);
  expect(many.parts.at(-1)!.x1).toBeCloseTo(300);
  expect(many.parts.every((p, i) => p.x1 >= p.x0 && (i === 0 || p.x0 >= many.parts[i - 1]!.x0))).toBe(true);
});
it('labels round clock times that do not touch', () => {
  const t0 = Date.UTC(2026, 11, 22, 9, 3);
  const s = buildScale(Array.from({ length: 40 }, (_, i): [number, number] => [t0 + i * MIN, t0 + (i + 1) * MIN]), 900);
  const l = ticks(s);
  expect(l[0]).toEqual({ t: t0, x: 0 });
  expect(l.slice(1).every((o) => new Date(o.t).getMinutes() % 5 === 0)).toBe(true);
  expect(l.every((o, i) => i === 0 || o.x - l[i - 1]!.x >= 72)).toBe(true);
});

it('gives a step the look of its result', () => {
  const list = [step({ type: 'edit' }), step({ isTest: true, type: 'command' }), step({ result: 'failed', isTest: true }), step({ endMs: null, result: null, startMs: 5 }), step({ startMs: null })];
  expect(marksOf(list, 100, true).map((m) => [m.look, m.to])).toEqual([['edit', 0], ['passed', 0], ['failed', 0], ['running', 100]]);
  expect(marksOf(list, 100, false).at(-1)).toMatchObject({ look: 'plain', to: 5 });
});
it('lets a long wait inside a step fold', () => {
  const s = step({ startMs: 0, endMs: 60 * MIN });
  const d: SessionData = { prompts: [], steps: [s], marks: { waits: [{ kind: 'permission', from: MIN, to: 59 * MIN, detail: null }], compactions: [], context: [], contextWindow: null, totals: [] } };
  expect(stretches(busyTimes(d, marksOf([s], 0, false), 0))).toEqual([[0, MIN], [59 * MIN, 60 * MIN]]);
});
it('puts subagents that overlap in rows of their own', () => {
  const at = (agentKey: string, from: number, to: number) => step({ agentKey, startMs: from, endMs: to });
  const lanes = agentLanes(marksOf([at('a', 0, 10), at('b', 5, 20), at('c', 12, 15), at('', 0, 99)], 0, false));
  expect(lanes.map((l) => [l.key, l.row])).toEqual([['a', 0], ['b', 1], ['c', 0]]);
});

const spots = (steps: StepRow[], width = 1200) => layoutMap(steps, '/w', width);
it('draws files, and folders when there are many', () => {
  expect([...placeNames(['a.ts', 'src/b.ts'], 5).values()]).toEqual(['a.ts', 'src/b.ts']);
  const many = Array.from({ length: 90 }, (_, i) => step({ key: String(i), startMs: i, files: [touch(`/w/${i % 3}/deep/${i}.ts`)] }));
  const map = spots(many);
  expect(map.spots.map((s) => s.name).sort()).toEqual(['0/deep/', '1/deep/', '2/deep/']);
  expect(map.spotOf.get('/w/1/deep/4.ts')!.name).toBe('1/deep/');
  // Even a session that touched files everywhere outside its folder gets a map.
  expect(spots(Array.from({ length: 200 }, (_, i) => step({ files: [touch(`/x${i}/a.ts`)] }))).spots.length).toBeGreaterThan(0);
  expect(spots([]).spots).toEqual([]);
});
it('keeps every spot inside the map and apart from the others', () => {
  const steps = Array.from({ length: 24 }, (_, i) => step({ files: [touch(`/w/${i % 5}/${i}.ts`)] }));
  for (const width of [340, 700, 1400]) {
    const map = spots(steps, width);
    for (const s of map.spots) {
      expect(s.x > 0 && s.x < width && s.y > 0 && s.y < map.terminal.y - 30).toBe(true);
      expect(map.spots.filter((o) => o.side === s.side && Math.abs(o.y - s.y) < 20)).toEqual([s]);
    }
  }
});
it('leaves a file on its side when new files join', () => {
  const steps = Array.from({ length: 12 }, (_, i) => step({ files: [touch(`/w/${i % 4}/${i}.ts`)] }));
  const sides = (n: number) => spots(steps.slice(0, n)).spots.map((s) => [s.name, s.side]);
  expect(sides(12)).toEqual(expect.arrayContaining(sides(6)));
});
it('counts what happened at a spot up to a moment', () => {
  const steps = [step({ key: '1', files: [touch('/w/a.ts', 'read')] }), step({ key: '2', files: [touch('/w/a.ts', 'edit', 4)] })];
  const { spotOf } = spots(steps);
  expect(touchedUpTo(steps, 1, spotOf).get('a.ts')).toMatchObject({ reads: 1, edits: 0, added: 0 });
  expect(touchedUpTo(steps, 2, spotOf).get('a.ts')).toMatchObject({ reads: 1, edits: 1, added: 4, last: { key: '2' } });
});
it('shows a subagent only while it works, and says what an agent does', () => {
  const steps = [step({ key: '1' }), step({ key: '2', agentKey: 'x' }), step({ key: '3', agentKey: 'x' }), step({ key: '4' })];
  expect([0, 1, 2, 3].map((i) => helpersAt(steps, i).map((h) => h.step.key))).toEqual([[], ['2'], ['3'], []]);
  expect([step({ type: 'edit', files: [touch('a')] }), step({ type: 'edit', files: [touch('a', 'create')] }), step({}), step({ type: 'run', command: 'x', isTest: true }), step({ type: 'run', command: 'x' })].map(doing))
    .toEqual(['Editing', 'Creating', 'Searching', 'Testing', 'Running']);
});

it('reads the Markdown that agents write', () => {
  expect(inline('Run `npm test` in **both** and see [docs](https://a.dev/x_(y)) or [a.ts](src/a.ts)')).toEqual([
    { kind: 'text', text: 'Run ' }, { kind: 'code', text: 'npm test' }, { kind: 'text', text: ' in ' }, { kind: 'strong', text: 'both' }, { kind: 'text', text: ' and see ' },
    { kind: 'link', text: 'docs', href: 'https://a.dev/x_(y)' }, { kind: 'text', text: ' or ' }, { kind: 'code', text: 'a.ts' },
  ]);
  expect(blocks('# Done\n\n- one\n  more\n- two\n\n```ts\nconst a = 1;\n\n# no\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n\nlast\nline').map((b) => b.kind)).toEqual(['heading', 'list', 'code', 'table', 'paragraph']);
  expect(blocks('```\nnever closed')).toEqual([{ kind: 'code', text: 'never closed' }]);
});
it('never makes a link that could run something', () => {
  for (const bad of ['[x](javascript:alert(1))', '[x](data:text/html,1)', '[x](file:///etc/passwd)']) expect(inline(bad).some((i) => i.kind === 'link')).toBe(false);
  expect(blocks('<img src=x onerror=alert(1)>')).toEqual([{ kind: 'paragraph', lines: [[{ kind: 'text', text: '<img src=x onerror=alert(1)>' }]] }]);
});

it('says in one sentence what an agent needs', () => {
  const need = (o: Partial<NeedsYou>) => ({ sessionId: 's', harness: 'claude', kind: 'permission', sinceMs: 0, detail: null, ...o }) as NeedsYou;
  expect(sentence(need({ detail: 'npm run migrate' }), null, 61_000)).toEqual({ text: 'Claude Code wants to run', code: 'npm run migrate', after: 'Waiting for 1m 1s' });
  expect(sentence(need({ kind: 'input', harness: 'codex' }), null, 5_000).text).toBe('Codex has a question for you');
  expect(['permission', 'input', 'your_turn', 'crashed'].map((kind) => levelOf(need({ kind } as Partial<NeedsYou>)))).toEqual(['stop', 'stop', 'turn', 'note']);
});

let sessions: Array<{ detail: SessionDetail; data: SessionData }>;
beforeAll(async () => {
  const homes = await copyFixtures();
  const db = openDb(':memory:');
  await new Engine({ db, adapters: [createClaudeAdapter(homes.claude), createCodexAdapter(homes.codex)], tables: testTables }).syncAll();
  sessions = [CLAUDE_SID, CODEX_SID].map((id) => ({
    detail: getSession(db, id, testTables, B)!,
    data: { prompts: sessionPrompts(db, id), steps: sessionSteps(db, id), marks: sessionMarks(db, id, testTables, B, null) },
  }));
});
it('ends a replay on the numbers of the session, and starts it at nothing', () => {
  for (const { detail: d, data } of sessions) {
    expect(numbersAt(data, Infinity)).toMatchObject({
      prompts: d.prompts, steps: d.steps, failed: d.stepsFailed, tokens: d.tokens, added: d.linesAdded, removed: d.linesRemoved,
      testsRun: d.testsRun, testsFailed: d.testsFailed, commits: d.commits,
    });
    const value = numbersAt(data, Infinity).usd;
    if (d.apiValueUsd.value === null) expect(value).toBeNull();
    else expect(value).toBeCloseTo(d.apiValueUsd.value, 6);
    expect(numbersAt(data, 0)).toMatchObject({ prompts: 0, steps: 0, tokens: 0, usd: 0, activeMs: 0 });
  }
});
