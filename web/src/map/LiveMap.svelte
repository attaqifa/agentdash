<script lang="ts">
  import { untrack } from 'svelte';
  import type { Harness } from '../../../src/model/types.js';
  import type { StepRow } from '../../../src/queries/session.js';
  import { baseName } from '../lib/format.js';
  import Icon from '../parts/Icon.svelte';
  import { doing, helpersAt, layoutMap, touchedUpTo, type Spot } from './layout.js';
  /** `mood` says whether the agent works, stands still for you, or rests. A playhead makes the map show that moment. */
  let { steps, root, project, harness, mood, asks = null, playhead = null, onstep }: {
    steps: StepRow[]; root: string | null; project: string; harness: Harness; mood: 'work' | 'wait' | 'rest'; asks?: string | null; playhead?: number | null; onstep: (s: StepRow) => void;
  } = $props();

  const HOP_MS = 520;
  let width = $state(0);
  const timed = $derived(steps.filter((s) => s.startMs !== null).sort((a, b) => a.startMs! - b.startMs!));
  const map = $derived(layoutMap(timed, root, width));

  // New steps often arrive a few at a time. The agent visits them one by one, unless it is far behind.
  let cursor = $state(untrack(() => timed.length - 1));
  $effect(() => {
    const end = timed.length - 1;
    if (cursor === end) return;
    if (cursor > end || end - cursor > 12) { cursor = end; return; }
    const timer = setTimeout(() => { cursor++; }, HOP_MS);
    return () => clearTimeout(timer);
  });
  const index = $derived(playhead === null ? Math.min(cursor, timed.length - 1) : timed.findLastIndex((s) => s.startMs! <= playhead));
  const touched = $derived(touchedUpTo(timed, index + 1, map.spotOf));
  const catching = $derived(playhead === null && index < timed.length - 1);
  const resting = $derived(playhead === null && mood === 'rest' && !catching);
  const waiting = $derived(playhead === null && mood === 'wait' && !catching);

  const ranHere = (s: StepRow) => s.command !== null && s.files.length === 0 && s.type !== 'read';
  const command = $derived(timed.slice(0, index + 1).findLast(ranHere) ?? null);
  const result = $derived.by(() => {
    if (waiting && asks) return 'wait';
    if (!command) return '';
    if (playhead !== null && command.endMs !== null && command.endMs > playhead) return 'busy';
    if (command.endMs === null) return resting ? '' : 'busy';
    if (command.result === 'failed') return 'failed';
    return command.isTest || command.isCommit ? 'passed' : '';
  });

  const spotAt = (s: StepRow | null): Spot | null => (s?.files.length ? map.spotOf.get(s.files[0]!.path) ?? null : null);
  const place = (s: StepRow | null, small = false) => {
    const spot = spotAt(s);
    if (spot) return { x: spot.x - spot.side * 26, y: spot.y };
    if (s && ranHere(s)) return { x: map.terminal.x, y: map.terminal.y - 36 };
    return { x: map.hub.x + (small ? 34 : 0), y: map.hub.y - (small ? 30 : 0) };
  };
  const main = $derived(timed.slice(0, index + 1).findLast((s) => s.agentKey === '') ?? null);
  const helpers = $derived(resting ? [] : helpersAt(timed, index));
  const spot = $derived(resting || waiting ? null : spotAt(main));
  const token = $derived(waiting && asks ? { x: map.terminal.x, y: map.terminal.y - 36 } : resting ? map.hub : place(main));
  const says = $derived(waiting ? 'Waiting for you' : resting || !main ? '' : doing(main));
  /** The last few places, newest first, so the way it came stays visible for a moment. */
  const trail = $derived.by(() => {
    const out: string[] = [];
    for (let i = index; i >= 0 && out.length < 4; i--) {
      for (const f of timed[i]!.files) {
        const n = map.spotOf.get(f.path)?.name;
        if (n && !out.includes(n)) out.push(n);
      }
    }
    return resting ? [] : out;
  });

  const folderOf = $derived(new Map(map.folders.map((f) => [f.name, f])));
  const byName = $derived(new Map(map.spots.map((s) => [s.name, s])));
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => `M${a.x} ${a.y}C${(a.x + b.x) / 2} ${a.y} ${(a.x + b.x) / 2} ${b.y} ${b.x} ${b.y}`;
  const twig = (s: Spot) => curve(folderOf.get(s.folder) ?? map.hub, s);
  const size = (name: string) => {
    const t = touched.get(name);
    return t && t.edits > 0 ? 5 + Math.min(7, Math.sqrt(t.added + t.removed)) : 4;
  };
  const way = $derived(spot ? (folderOf.has(spot.folder) ? curve(map.hub, folderOf.get(spot.folder)!) : '') + twig(spot) : '');
  const label = (s: Spot) => (s.name.endsWith('/') ? `${baseName(s.name)}/` : baseName(s.name));
  const short = (dir: string) => dir.split('/').slice(-2).join('/');
  const RESULTS: Record<string, string> = { wait: 'needs your OK', busy: 'running', failed: 'failed', passed: 'passed' };
</script>

<div class={['map', harness, { moving: !resting }]} bind:clientWidth={width} style:height="{map.height}px">
  {#if width > 0}
    <svg {width} height={map.height} aria-hidden="true">
      {#each map.folders as f (f.name)}<path class="branch" d={curve(map.hub, f)} />{/each}
      {#each map.spots as s (s.name)}<path class={['twig', { faint: !touched.has(s.name) }]} d={twig(s)} />{/each}
      {#if map.wide}<path class="branch" d="M{map.hub.x} {map.hub.y}V{map.terminal.y}" />{:else}<path class="branch" d="M{map.hub.x} {map.hub.y}V{map.terminal.y}" />{/if}
      {#if way}<path class={['way', main?.type === 'edit' ? 'edit' : 'read']} d={way} />{/if}
      {#each trail as n, i (n)}
        {const s = $derived(byName.get(n))}
        {#if s}<circle class="halo" cx={s.x} cy={s.y} r={size(n) + 6} opacity={0.34 - Math.min(i, 3) * 0.08} />{/if}
      {/each}
      {#each map.spots as s (s.name)}
        {const t = $derived(touched.get(s.name))}
        <circle class={['spot', { edited: t && t.edits > 0, faint: !t }]} cx={s.x} cy={s.y} r={size(s.name)} />
      {/each}
    </svg>

    <span class="hub" style:left="{map.hub.x}px" style:top="{map.hub.y}px"><Icon name="folder" size={20} />{#if map.wide}<b class="cut">{project}</b>{/if}</span>
    {#each map.folders as f (f.name)}<span class="folder cut" title={f.name} style:left="{f.x}px" style:top="{f.y}px" style:max-width="{width * (map.wide ? 0.15 : 0.27)}px">{short(f.name)}</span>{/each}

    {#each map.spots as s (s.name)}
      {const t = $derived(touched.get(s.name))}
      {const out = $derived(size(s.name) + 6)}
      <button type="button" class={['file', { left: s.side === -1, faint: !t, here: spot?.name === s.name }]} disabled={!t} title={s.name} onclick={() => t && onstep(t.last)}
        style:top="{s.y}px" style:left={s.side === 1 ? `${s.x + out}px` : undefined} style:right={s.side === -1 ? `${width - s.x + out}px` : undefined}
        style:max-width="{(s.side === 1 ? width - s.x : s.x) - out}px">
        <span class="cut">{label(s)}</span>{#if t && t.edits > 0}<span class="delta"><span class="good">+{t.added}</span>{#if t.removed > 0}&nbsp;<span class="bad">−{t.removed}</span>{/if}</span>{/if}
      </button>
    {/each}

    <button type="button" class={['terminal', result]} disabled={!command} onclick={() => command && onstep(command)} style:left="{map.terminal.x}px" style:top="{map.terminal.y}px">
      <Icon name="run" /><code class="cut">{waiting && asks ? asks : command?.command ?? 'No command yet'}</code>
      {#if result}<span class="result">{RESULTS[result]}</span>{/if}
    </button>

    {#each helpers as h (h.key)}
      {const p = $derived(place(h.step, true))}
      <span class="token helper" title="Subagent" style:transform="translate({p.x}px, {p.y}px)"><i></i></span>
    {/each}
    <span class={['token', { waiting }]} style:transform="translate({token.x}px, {token.y}px)">
      <i></i>
      {#if says}<span class={['says', { below: token.y < 44, inward: !map.wide }]}>{says}</span>{/if}
    </span>
  {/if}
</div>

<style>
  .map { --agent: var(--claude); position: relative; min-width: 0; overflow: hidden; }
  .codex { --agent: var(--codex); }
  svg { position: absolute; inset: 0; }
  path { fill: none; stroke-linecap: round; }
  .branch { stroke: var(--line); stroke-width: 3; }
  .twig { stroke: var(--line); stroke-width: 1.5; }
  .faint { opacity: 0.4; }
  .way { stroke-width: 3; stroke-dasharray: 2 9; }
  .way.edit { stroke: var(--agent); }
  .way.read { stroke: var(--blue); }
  .moving .way { animation: along 700ms linear infinite; }
  @keyframes along { to { stroke-dashoffset: -11; } }
  .halo { fill: var(--agent); }
  .spot { fill: var(--surface); stroke: var(--mark); stroke-width: 2; transition: r 350ms var(--ease), fill 250ms, stroke 250ms; }
  .spot.edited { fill: var(--agent); stroke: var(--agent); }

  .hub { position: absolute; display: grid; place-items: center; width: 3.5rem; height: 3.5rem; border-radius: 50%; background: var(--sunk); transform: translate(-50%, -50%); }
  .hub b { position: absolute; top: calc(100% + 0.3rem); max-width: 9rem; padding: 0 0.3rem; background: var(--surface); font-size: 0.875rem; font-weight: 650; }
  .folder { position: absolute; padding: 0.1rem 0.6rem; border-radius: 1rem; background: var(--sunk); color: var(--ink-2); font-size: var(--small); font-weight: 550; transform: translate(-50%, -50%); }
  .file {
    position: absolute; display: flex; align-items: baseline; gap: 0.5rem; padding: 0.1rem 0.4rem; border: 0; border-radius: var(--radius); background: none; font-size: 0.875rem;
    transform: translateY(-50%); transition: background-color 150ms, opacity 250ms;
  }
  .file.left { flex-direction: row-reverse; }
  .file:not(:disabled):hover { background: var(--hover); }
  .file:disabled { cursor: default; }
  .here { font-weight: 650; }
  .delta { flex: none; font-size: var(--small); font-weight: 500; }

  .terminal {
    position: absolute; display: flex; align-items: center; gap: 0.6rem; width: min(30rem, 100%); min-height: 2.5rem; padding: 0.35rem 0.9rem; border: 2px solid transparent; border-radius: 8px;
    background: var(--console); color: var(--on-console); transform: translate(-50%, -50%); text-align: left; transition: border-color 250ms;
  }
  .terminal code { flex: 1; }
  .terminal:disabled { cursor: default; }
  .result { flex: none; font-size: var(--small); font-weight: 600; }
  .terminal.passed .result { color: #7fd6a6; }
  .terminal.failed { border-color: #f08a76; }
  .terminal.failed .result { color: #f5a393; }
  .terminal.wait { border-color: var(--signal); }
  .terminal.wait .result { color: var(--signal); }

  .token { position: absolute; top: 0; left: 0; width: 0; height: 0; transition: transform 480ms cubic-bezier(0.3, 0.7, 0.2, 1); pointer-events: none; }
  .token i { position: absolute; left: -11px; top: -11px; width: 22px; height: 22px; border: 5px solid var(--ink); border-radius: 50%; background: var(--agent); box-shadow: 0 0 0 2px var(--surface); }
  .codex .token i { border-radius: 5px; }
  .moving .token:not(.waiting) i::after { content: ''; position: absolute; inset: -5px; border-radius: inherit; border: 2px solid var(--ink); opacity: 0; animation: ping 1.8s ease-out infinite; }
  @keyframes ping { from { opacity: 0.45; } to { opacity: 0; transform: scale(2.1); } }
  .token.helper i { left: -7px; top: -7px; width: 14px; height: 14px; border-width: 3px; }
  .token.waiting i { background: var(--signal); border-color: var(--ink); }
  .says {
    position: absolute; bottom: 15px; left: 0; padding: 0.1rem 0.6rem; border-radius: 1rem; background: var(--ink); color: var(--surface); font-size: var(--small); font-weight: 600; white-space: nowrap;
    transform: translateX(-50%);
  }
  .says.below { bottom: auto; top: 15px; }
  .says.inward { transform: translateX(-70%); }
  .waiting .says { background: var(--signal); color: var(--on-signal); }
</style>
