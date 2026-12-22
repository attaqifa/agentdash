<script lang="ts">
  import type { SessionDetail } from '../../../src/queries/session.js';
  import type { Numbers } from '../flow/model.js';
  import { count, duration, percent, short, usd } from '../lib/format.js';
  import Value from './Value.svelte';
  let { of, at = null, few = false }: { of: SessionDetail; at?: Numbers | null; few?: boolean } = $props();
  const n = $derived(of.numbers);
  const context = $derived(n.contextFill.value as { tokens: number; window: number; fill: number } | null);
  const fill = $derived(at ? (at.context !== null && context ? at.context / context.window : null) : context?.fill ?? null);
  const priced = $derived(at ? at.usd : of.apiValueUsd.value);
</script>

<!-- While the replay runs these are the numbers as they stood at the playhead. -->
<dl class={{ then: at !== null }}>
  <div><dt>Active time</dt><dd><Value of={n.activeMs}>{duration(at?.activeMs ?? of.activeMs)}</Value></dd></div>
  <div><dt>Prompts</dt><dd>{count(at?.prompts ?? of.prompts)}</dd></div>
  <div><dt>Steps</dt><dd>{count(at?.steps ?? of.steps)}{#if (at?.failed ?? of.stepsFailed) > 0}<span class="also bad">{count(at?.failed ?? of.stepsFailed)} failed</span>{/if}</dd></div>
  <div><dt>Tests run</dt><dd><Value of={n.testsRun}>{count(at?.testsRun ?? of.testsRun)}</Value>{#if (at?.testsFailed ?? of.testsFailed) > 0}<span class="also bad">{count(at?.testsFailed ?? of.testsFailed)} failed</span>{/if}</dd></div>
  <div><dt>Lines</dt><dd><span class="good">+{count(at?.added ?? of.linesAdded)}</span> <span class="bad">−{count(at?.removed ?? of.linesRemoved)}</span></dd></div>
  <div><dt>Commits</dt><dd><Value of={n.commits}>{count(at?.commits ?? of.commits)}</Value></dd></div>
  <div><dt>Tokens</dt><dd title={count(at?.tokens ?? of.tokens)}>{short(at?.tokens ?? of.tokens)}</dd></div>
  <div><dt>API value</dt><dd><Value of={of.apiValueUsd}>{priced === null ? 'not known' : usd(priced)}</Value></dd></div>
  {#if !few}
    <div><dt>Context used</dt><dd><Value of={n.contextFill}>{fill === null ? 'not known' : percent(fill)}</Value></dd></div>
    <div class={{ still: at !== null }}><dt>5-hour quota</dt><dd><Value of={of.quota5h}>{percent((of.quota5h.value ?? 0) / 100)}</Value></dd></div>
  {/if}
</dl>

<style>
  dl { display: flex; flex-wrap: wrap; gap: 0.75rem 2rem; }
  dl > div { min-width: 4.5rem; }
  dt { color: var(--ink-2); font-size: var(--small); }
  dd { font-size: 1.0625rem; font-weight: 600; white-space: nowrap; line-height: 1.35; }
  .also { margin-left: 0.45rem; font-size: var(--small); font-weight: 500; }
  .still { opacity: 0.5; }
</style>
