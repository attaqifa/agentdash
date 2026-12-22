<script lang="ts">
  import type { StepRow } from '../../../src/queries/session.js';
  import { duration } from '../lib/format.js';
  import { stepLine, trackOf } from '../lib/names.js';
  import Icon from './Icon.svelte';
  let { step, root, selected = false, onpick }: { step: StepRow; root: string | null; selected?: boolean; onpick: (s: StepRow) => void } = $props();
  const l = $derived(stepLine(step, root));
  const took = $derived(step.startMs !== null && step.endMs !== null ? step.endMs - step.startMs : null);
</script>

<button type="button" class={{ selected }} aria-pressed={selected} onclick={() => onpick(step)}>
  <Icon name={step.type === 'subagent' ? 'agent' : trackOf(step.type)} size={14} />
  <span class="verb">{l.verb}</span>
  <span class={['target cut', { mono: l.code }]}>{l.target}</span>
  {#if step.linesAdded + step.linesRemoved > 0}<span class="lines"><span class="good">+{step.linesAdded}</span> <span class="bad">−{step.linesRemoved}</span></span>{/if}
  {#if step.result === 'failed'}<span class="bad end">failed</span>
  {:else if step.isTest && step.result === 'ok'}<span class="good end">passed</span>{/if}
  {#if took !== null && took >= 1000}<span class="quiet end">{duration(took)}</span>{/if}
</button>

<style>
  button {
    display: flex; align-items: center; gap: 0.5rem; width: 100%; min-height: 1.75rem; padding: 0.1rem 0.5rem; border: 0; border-radius: 3px; background: none;
    text-align: left; font-size: 0.875rem; color: var(--ink-2);
  }
  button:hover { background: var(--hover); }
  .selected { background: var(--sunk); }
  .verb { flex: none; }
  .target { flex: 0 1 auto; min-width: 3rem; color: var(--ink); }
  .mono { font-family: var(--mono); font-size: 0.8125rem; }
  .lines, .end { flex: none; font-size: var(--small); }
</style>
