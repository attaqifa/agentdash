<script lang="ts">
  import type { Lane } from '../../../src/queries/day.js';
  import { baseName, clock as time, duration, plural } from '../lib/format.js';
  import { stretches } from '../flow/scale.js';
  import { titleOf } from '../lib/names.js';
  import Harness from './Harness.svelte';
  import Icon from './Icon.svelte';
  import Status from './Status.svelte';
  let { lanes, start, now, selected, onselect, onopen }: {
    lanes: Lane[]; start: number; now: number; selected: string | null; onselect: (id: string) => void; onopen: (id: string) => void;
  } = $props();

  const uid = $props.id();
  const FEW = 8;
  const HOUR = 3_600_000;
  const H = 34;
  const MID = 18;
  let all = $state(false);
  let width = $state(0);

  /** Sessions that still want something are never folded away. */
  const pinned = $derived(lanes.filter((l) => l.session.unseen || ['running', 'permission', 'input', 'your_turn'].includes(l.session.status?.kind ?? '')).length);
  const least = $derived(Math.max(FEW, pinned));
  const shown = $derived(all || lanes.length <= least + 1 ? lanes : lanes.slice(0, least));

  const from = $derived.by(() => {
    const first = Math.min(now - HOUR, ...lanes.flatMap((l) => l.work.slice(0, 1).map((w) => w[0])));
    return Math.max(start, Math.floor(first / (HOUR / 2)) * (HOUR / 2));
  });
  const to = $derived(now + (now - from) * 0.03);
  const x = (t: number) => ((Math.min(to, Math.max(from, t)) - from) / (to - from)) * width;

  const hours = $derived.by(() => {
    const step = [0.5, 1, 2, 3, 4, 6].find((h) => ((h * HOUR) / (to - from)) * width >= 64) ?? 6;
    const out: number[] = [];
    const d = new Date(start);
    for (let t = d.getTime(); t < to; t += step * HOUR) if (t >= from) out.push(t);
    return out.filter((t) => Math.abs(x(t) - x(now)) > 46);
  });
  const worked = (l: Lane) => l.work.reduce((n, [a, b]) => n + b - a, 0);
</script>

<div class="track">
  <div class="axis" aria-hidden="true">
    <span></span>
    <div class="hours" bind:clientWidth={width}>
      {#each hours as t}<span style:left="{x(t)}px">{time(t)}</span>{/each}
      <span class="now" style:left="{x(now)}px">{time(now)}</span>
    </div>
    <span class="total">Active</span>
  </div>
  <div class="rows">
    {#each shown as l (l.session.id)}
      {const s = $derived(l.session)}
      <button type="button" class="lane" aria-pressed={s.id === selected} data-session={s.id} onclick={() => onselect(s.id)} ondblclick={() => onopen(s.id)}>
        <span class="who">
          <Harness of={s.harness} />
          <span class="text">
            <span class="head">{#if s.unseen}<span class="new" title="Something happened since you last opened it"><span class="sr">New</span></span>{/if}<span class="title cut">{titleOf(s.title)}</span></span>
            <span class="sub"><Status of={s.status} since /><span class="quiet cut">{s.project ? baseName(s.project) : 'No project'}</span></span>
          </span>
        </span>
        <svg {width} height={H} role="img" aria-label="Active for {duration(worked(l))}, {plural(l.prompts.length, 'prompt')}, {plural(l.failures.length, 'failed step')}">
          <defs><pattern id="{uid}-{s.id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="ground" width="6" height="6" /><rect class="stripe" width="3" height="6" /></pattern></defs>
          {#if l.work.length > 0}<path class="rail" d="M{x(l.work[0]![0])} {MID}H{x(s.status && s.status.kind !== 'ended' && s.status.kind !== 'crashed' ? now : l.work.at(-1)![1])}" />{/if}
          {#each l.waits as w}<rect fill="url(#{uid}-{s.id})" x={x(w.from)} y={MID - 6} width={Math.max(4, x(w.to ?? now) - x(w.from))} height="12" />{/each}
          {#each stretches(l.work) as [a, b]}<rect class={['work', { done: s.status === null || s.status.kind === 'ended' || s.status.kind === 'crashed' }]} x={x(a)} y={MID - 4} width={Math.max(3, x(b) - x(a))} height="8" rx="1" />{/each}
          {#each l.prompts as p}<path class="prompt" d="M{x(p)} {MID - 5}v-6" />{/each}
          {#each l.failures as f}<path class="failure" d="M{x(f)} {MID + 5}v5" />{/each}
          {#if s.status?.kind === 'crashed' && l.work.length > 0}<path class="failure" d="M{x(l.work.at(-1)![1]) + 5} {MID - 4}l8 8m0 -8l-8 8" />{/if}
        </svg>
        <span class="total">{duration(worked(l))}</span>
      </button>
    {/each}
    {#if width > 0}<span class="line" style:--x="{x(now)}px"></span>{/if}
  </div>
  {#if lanes.length > least + 1}
    <button type="button" class="plain more" aria-expanded={all} onclick={() => { all = !all; }}><span class={{ up: all }}><Icon name="down" /></span>{all ? 'Show fewer' : `Show ${lanes.length - least} more from today`}</button>
  {/if}
</div>

<style>
  .track { --who: clamp(12rem, 24vw, 21rem); --total: 4.5rem; }
  .axis, .lane { display: grid; grid-template-columns: var(--who) minmax(0, 1fr) var(--total); align-items: center; column-gap: 1rem; padding: 0 0.75rem; }
  .axis { font-size: var(--small); color: var(--ink-2); }
  .hours { position: relative; height: 1.5rem; }
  .hours span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .hours span:first-child { transform: translateX(min(0px, -50%)); }
  .hours .now { color: var(--ink); font-weight: 600; }
  .rows { position: relative; }
  .line { position: absolute; top: 0; bottom: 0; left: calc(0.75rem + var(--who) + 1rem + var(--x)); width: 1px; background: var(--ink); pointer-events: none; }
  .lane {
    width: 100%; padding-block: 0.3rem; border: 0; border-top: 1px solid var(--line); background: none; text-align: left; transition: background-color 120ms;
  }
  .lane:hover { background: var(--hover); }
  .lane[aria-pressed='true'] { background: var(--sunk); }
  .lane:focus-visible { outline-offset: -2px; }
  .who { display: flex; align-items: center; gap: 0.65rem; min-width: 0; }
  .text { display: grid; flex: 1; min-width: 0; }
  .head { display: flex; align-items: center; gap: 0.45rem; min-width: 0; }
  .title { font-weight: 550; }
  .sub { display: flex; align-items: center; gap: 0.6rem; min-width: 0; font-size: var(--small); }
  .new { width: 0.55rem; height: 0.55rem; flex: none; border-radius: 50%; background: var(--blue); }
  svg { display: block; }
  .rail { stroke: var(--quiet); }
  .work { fill: var(--ink); }
  .work.done { fill: var(--mark); }
  .prompt { stroke: var(--ink-2); stroke-width: 1.5; }
  .failure { stroke: var(--bad); stroke-width: 2; fill: none; }
  .ground { fill: var(--signal); opacity: 0.4; }
  .stripe { fill: var(--signal); }
  .total { text-align: right; font-size: var(--small); }
  .more { margin: 0.4rem 0 0.4rem 0.4rem; }
  .more span { transition: transform 200ms var(--ease); }
  .more .up { transform: rotate(180deg); }
  @media (max-width: 48rem) {
    .axis, .lane { grid-template-columns: minmax(0, 1fr) var(--total); }
    .axis > span:first-child { display: none; }
    .axis .hours { grid-column: 1 / -1; }
    .axis .total { display: none; }
    .lane svg { grid-column: 1 / -1; grid-row: 2; }
    .line { display: none; }
  }
</style>
