<script lang="ts">
  import type { StepRow } from '../../../src/queries/session.js';
  import { clockSeconds, duration, plural } from '../lib/format.js';
  import Icon from '../parts/Icon.svelte';
  let { steps, selected, onpick }: { steps: StepRow[]; selected: string | null; onpick: (s: StepRow) => void } = $props();
  let show = $state<'all' | 'failed' | 'tests'>('all');
  const all = $derived(steps.filter((s) => s.command !== null && s.type === 'command'));
  const failed = $derived(all.filter((s) => s.result === 'failed'));
  const tests = $derived(all.filter((s) => s.isTest));
  const list = $derived(show === 'failed' ? failed : show === 'tests' ? tests : all);
</script>

{#if all.length === 0}<p class="quiet">No commands were run.</p>
{:else}
  <div class="filter" role="group" aria-label="Which commands">
    <button type="button" class="button small" aria-pressed={show === 'all'} onclick={() => { show = 'all'; }}>All {all.length}</button>
    <button type="button" class="button small" aria-pressed={show === 'failed'} disabled={failed.length === 0} onclick={() => { show = 'failed'; }}>Failed {failed.length}</button>
    <button type="button" class="button small" aria-pressed={show === 'tests'} disabled={tests.length === 0} onclick={() => { show = 'tests'; }}>Tests {tests.length}</button>
  </div>
  <ul aria-label={plural(list.length, 'command')}>
    {#each list as s (s.key)}
      <li>
        <button type="button" class={{ selected: s.key === selected }} aria-pressed={s.key === selected} onclick={() => onpick(s)}>
          <span class={['mark', { bad: s.result === 'failed', good: s.result === 'ok' && (s.isTest || s.isCommit) }]}><Icon name={s.result === 'failed' ? 'close' : s.result === 'ok' ? 'check' : 'run'} /></span>
          <code>{s.command}</code>
          <span class="facts">
            {#if s.result === 'failed'}<span class="bad">{s.exitCode === null ? 'failed' : `exit code ${s.exitCode}`}</span>{/if}
            {#if s.startMs !== null && s.endMs !== null}<span>{duration(s.endMs - s.startMs)}</span>{/if}
            {#if s.startMs !== null}<span>{clockSeconds(s.startMs)}</span>{/if}
          </span>
        </button>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .filter { display: flex; gap: 0.4rem; margin-bottom: 0.75rem; padding: 0 0.5rem; }
  .filter [aria-pressed='true'] { background: var(--ink); border-color: var(--ink); color: var(--surface); }
  li + li { border-top: 1px solid var(--line); }
  li button { display: grid; grid-template-columns: 1rem minmax(0, 1fr) auto; align-items: start; gap: 0.75rem; width: 100%; padding: 0.5rem; border: 0; border-radius: var(--radius); background: none; text-align: left; }
  li button:hover { background: var(--hover); }
  li .selected { background: var(--sunk); }
  .mark { margin-top: 0.2rem; color: var(--ink-2); }
  .mark.good { color: var(--good); }
  .mark.bad { color: var(--bad); }
  code { font-size: 0.8125rem; line-height: 1.6; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .facts { display: flex; gap: 1rem; font-size: var(--small); color: var(--ink-2); white-space: nowrap; }
  @media (max-width: 40rem) { li button { grid-template-columns: 1rem minmax(0, 1fr); } .facts { grid-column: 2; } }
</style>
