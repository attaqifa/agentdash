<script lang="ts">
  import type { StepRow } from '../../../src/queries/session.js';
  import { baseName, count, folderOf, plural } from '../lib/format.js';
  import { sessionMap, type Link } from './map.js';
  let { steps, root, playhead, onstep }: { steps: StepRow[]; root: string | null; playhead: number | null; onstep: (key: string) => void } = $props();

  const ROW = 26;
  const map = $derived(sessionMap(steps, root, playhead));
  let width = $state(0);
  const left = $derived(Math.min(150, width * 0.26));
  const right = $derived(Math.min(340, width * 0.46));
  const height = $derived(Math.max(map.places.length, map.agents.length * 1.6) * ROW + 8);
  const placeY = $derived(new Map(map.places.map((p, i) => [p.name, i * ROW + ROW / 2 + 4])));
  const agentY = $derived(new Map(map.agents.map((a, i) => [a.key, ((i + 0.5) / map.agents.length) * height])));

  let over = $state<string | null>(null);
  const lit = (l: Link) => over === null || over === `a${l.agent}` || over === `p${l.place}`;
  const line = (l: Link) => {
    const [a, b] = [agentY.get(l.agent)!, placeY.get(l.place)!];
    const [x0, x1] = [left, width - right];
    const mid = (x0 + x1) / 2;
    return `M${x0} ${a}C${mid} ${a} ${mid} ${b} ${x1} ${b}`;
  };
  const weight = (l: Link) => (l.edits === 0 ? 1 : 1.5 + Math.min(4.5, Math.log2(1 + l.lines / 8)));
  const linksOf = (place: string) => map.links.filter((l) => l.place === place);
  const lastOf = (place: string) => linksOf(place).map((l) => l.last).sort((a, b) => (a.startMs ?? 0) - (b.startMs ?? 0)).at(-1);
</script>

{#if map.places.length === 0}<p class="quiet">No step in this session named a file.</p>
{:else}
  <p class="quiet small key"><svg width="26" height="8" aria-hidden="true"><path class="edit" stroke-width="4" d="M0 4h26" /></svg>changed, thicker for more lines <svg width="26" height="8" aria-hidden="true"><path class="read" d="M0 4h26" /></svg>only read</p>
  <div class="map" bind:clientWidth={width} style:height="{height}px">
    <svg {width} {height} aria-hidden="true">
      {#each map.links as l (`${l.agent}\n${l.place}`)}<path class={[l.edits > 0 ? 'edit' : 'read', { dim: !lit(l) }]} stroke-width={weight(l)} d={line(l)} />{/each}
    </svg>
    {#each map.agents as a}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span class="agent" style:top="{agentY.get(a.key)}px" style:width="{left - 10}px" onpointerenter={() => { over = `a${a.key}`; }} onpointerleave={() => { over = null; }}>{a.name}</span>
    {/each}
    {#each map.places as p (p.name)}
      {const last = $derived(lastOf(p.name))}
      <button type="button" class={{ none: !last }} disabled={!last} style:top="{placeY.get(p.name)! - ROW / 2}px" style:left="{width - right + 8}px" style:width="{right - 8}px" title={p.name}
        onclick={() => last && onstep(last.key)} onpointerenter={() => { over = `p${p.name}`; }} onpointerleave={() => { over = null; }}>
        <span class="cut">{#if p.files > 1}{p.name}<span class="quiet"> {plural(p.files, 'file')}</span>{:else}{baseName(p.name)} <span class="quiet">{folderOf(p.name)}</span>{/if}</span>
        {#if p.lines > 0}<span class="quiet lines">{count(p.lines)} lines</span>{/if}
      </button>
    {/each}
  </div>
{/if}

<style>
  .key { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; }
  .key svg:not(:first-child) { margin-left: 1rem; }
  .map { position: relative; max-width: 68rem; }
  .map svg { position: absolute; inset: 0; }
  path { fill: none; transition: opacity 150ms; }
  .edit { stroke: var(--ink); opacity: 0.8; }
  .read { stroke: var(--mark); }
  .dim { opacity: 0.12; }
  .agent { position: absolute; transform: translateY(-50%); text-align: right; font-weight: 600; font-size: 0.875rem; line-height: 1.2; }
  .map button { position: absolute; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; height: 26px; padding: 0 0.4rem; border: 0; border-radius: 3px; background: none; font-size: 0.875rem; text-align: left; }
  .map button:hover { background: var(--hover); }
  .none { opacity: 0.4; }
  .lines { flex: none; font-size: var(--small); }
</style>
