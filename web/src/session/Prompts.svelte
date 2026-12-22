<script lang="ts">
  import type { PromptRow, StepRow } from '../../../src/queries/session.js';
  import { clock as time, count, dayStart, duration, moment, percent, plural, short } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import { titleOf } from '../lib/names.js';
  import Icon from '../parts/Icon.svelte';
  import Transcript from '../parts/Transcript.svelte';
  import Value from '../parts/Value.svelte';
  let { id, prompts, steps, root, live, open, playhead, selected, ontoggle, onpick }: {
    id: string; prompts: PromptRow[]; steps: Map<string, StepRow>; root: string | null; live: boolean; open: ReadonlySet<number>; playhead: number | null;
    selected: string | null; ontoggle: (seq: number) => void; onpick: (s: StepRow) => void;
  } = $props();
  const oneDay = $derived(prompts.length > 0 && dayStart(prompts[0]!.startMs ?? 0) === dayStart(prompts.at(-1)!.startMs ?? 0));
  const current = $derived(playhead === null ? null : prompts.findLast((p) => p.startMs !== null && p.startMs <= playhead)?.seq ?? null);
</script>

{#if prompts.length === 0}<p class="quiet">This session has no prompt of yours. It was started by another program.</p>{/if}
<ol>
  {#each prompts as p (p.seq)}
    {const isOpen = $derived(open.has(p.seq))}
    <li id="prompt-{p.seq}" class={{ current: p.seq === current, later: playhead !== null && (p.startMs ?? 0) > playhead }}>
      <button type="button" class="head" aria-expanded={isOpen} onclick={() => ontoggle(p.seq)}>
        <span class={['turn', { isOpen }]}><Icon name="right" /></span>
        <span class="seq">{p.seq}</span>
        <span class={['text', { isOpen }]}>{titleOf(p.firstLine, 'Prompt without text')}</span>
        <span class="facts">
          {#if p.interrupted}<span class="bad">interrupted</span>{/if}
          <span>{plural(p.steps, 'step')}</span>
          {#if p.testsRun > 0}<span>{plural(p.testsRun, 'test run')}</span>{/if}
          {#if p.subagents > 0}<span>{plural(p.subagents, 'subagent')}</span>{/if}
          <span>{short(p.tokens)} tokens</span>
          {#if p.quota5h.value !== null}<span><Value of={p.quota5h}>{percent(p.quota5h.value / 100)} of 5 hours</Value></span>{/if}
          {#if p.startMs !== null && p.endMs !== null && p.endMs > p.startMs}<span>{duration(p.endMs - p.startMs)}</span>{/if}
          {#if p.startMs !== null}<span class="at">{oneDay ? time(p.startMs) : moment(p.startMs, clock.now)}</span>{/if}
        </span>
      </button>
      {#if isOpen}
        <div class="body"><Transcript {id} at={{ prompt: p.seq }} {steps} {root} {selected} {onpick} known={p.firstLine} follow={live && p.seq === prompts.at(-1)!.seq} /></div>
      {/if}
    </li>
  {/each}
</ol>

<style>
  li { border-top: 1px solid var(--line); scroll-margin-top: 1rem; transition: opacity 200ms; }
  li:first-child { border-top: 0; }
  .later { opacity: 0.45; }
  .head { display: grid; grid-template-columns: 1rem auto minmax(0, 1fr); gap: 0.1rem 0.6rem; width: 100%; padding: 0.7rem 0.5rem; border: 0; border-radius: var(--radius); background: none; text-align: left; }
  .head:hover { background: var(--hover); }
  .turn { margin-top: 0.2rem; color: var(--ink-2); transition: transform 150ms var(--ease); }
  .turn.isOpen { transform: rotate(90deg); }
  .seq { min-width: 1.5rem; font-weight: 650; }
  .current .seq { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 0.25em; }
  .text { font-weight: 550; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; max-width: 80ch; }
  .text.isOpen { display: block; }
  .facts { grid-column: 3; display: flex; flex-wrap: wrap; gap: 0 1rem; font-size: var(--small); color: var(--ink-2); }
  .body { padding: 0.25rem 0.5rem 1.5rem 3.7rem; }
  @media (max-width: 40rem) { .body { padding-left: 0.5rem; } }
</style>
