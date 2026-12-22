<script lang="ts">
  import type { Measured } from '../../../src/model/provenance.js';
  import { modelName } from '../lib/names.js';
  import type { Snippet } from 'svelte';
  let { of, children }: { of: Pick<Measured<unknown>, 'mark' | 'origin' | 'missingModels'>; children: Snippet } = $props();
  const why = $derived(of.mark === 'recorded' ? `Recorded in the log: ${of.origin}`
    : of.mark === 'computed' ? `Computed by agentdash: ${of.origin}`
    : of.missingModels?.length ? `Not known: no price or size for ${of.missingModels.map(modelName).join(', ')}` : 'Not recorded');
</script>

<!-- A ring marks a number that agentdash worked out; a number without one stands in the log as it is. -->
<span class="value" title={why}>{#if of.mark === 'not_recorded'}<span class="none">not known</span>{:else}{@render children()}{#if of.mark === 'computed'}<svg width="7" height="7" viewBox="0 0 7 7" role="img" aria-label="computed"><circle cx="3.5" cy="3.5" r="2.6" /></svg>{/if}{/if}</span>

<style>
  .value { white-space: nowrap; }
  .none { color: var(--ink-2); font-weight: 400; }
  svg { margin-left: 0.25em; vertical-align: 0.45em; fill: none; stroke: var(--ink-2); stroke-width: 1.2; }
</style>
