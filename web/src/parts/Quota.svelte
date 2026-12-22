<script lang="ts">
  import type { HarnessQuota } from '../../../src/queries/quota.js';
  import type { WindowState } from '../../../src/queries/quota.js';
  import { ago, clock as time, moment } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import Harness from './Harness.svelte';
  let { of }: { of: HarnessQuota[] } = $props();

  const SOURCES: Record<string, string> = {
    usage_report: "Claude Code's usage report", status_line: 'the Claude Code status line', usage_endpoint: 'the live quota check', token_count: 'the Codex log',
    api_error: 'a limit error', limit_notice: 'a limit notice',
  };
  const WINDOWS = [['five_hour', '5 hours'], ['seven_day', '7 days']] as const;

  /** What the bar does not say: when it starts again, and whether it lasts until then. */
  function says(w: WindowState): string {
    if (w.staleReason === 'reset') return 'Started again, no reading yet';
    const reset = w.resetsAt === null ? '' : `resets ${moment(w.resetsAt, clock.now)}`;
    if (w.limitHit) return `Limit reached, ${reset}`;
    if (w.projection) return `Full at ${time(w.projection.hitsAt)} at this pace, ${reset}`;
    if (w.stale) return `Read ${ago(clock.now - w.observedAt)}, ${reset}`;
    return reset.charAt(0).toUpperCase() + reset.slice(1);
  }
  const hint = (w: WindowState) => `${w.usedPct === null ? '' : `${w.usedPct}% used. `}${w.elapsedFraction === null ? '' : `${Math.round(w.elapsedFraction * 100)}% of the time has passed (the tick). `}Read ${ago(clock.now - w.observedAt)} from ${SOURCES[w.source] ?? w.source}.`;
</script>

<div class="quota">
  {#each of as h (h.harness)}
    <section aria-label="{h.harness === 'claude' ? 'Claude Code' : 'Codex'} quota">
      <h3><Harness of={h.harness} label /></h3>
      {#each WINDOWS as [key, name]}
        {const w = $derived(h.windows[key])}
        <div class="window" title={w ? hint(w) : undefined}>
          <span class="name">{name}</span>
          {#if w}
            <span class={['bar', { near: w.projection !== null, hit: w.limitHit, old: w.stale }]}>
              {#if w.usedPct !== null}<span class="used" style:width="{Math.min(100, w.usedPct)}%"></span>{/if}
              {#if w.elapsedFraction !== null && w.staleReason !== 'reset'}<span class="passed" style:left="{w.elapsedFraction * 100}%"></span>{/if}
            </span>
            <span class="pct">{w.usedPct === null ? '' : `${Math.round(w.usedPct)}%`}</span>
            <span class={['says', { warn: w.projection !== null || w.limitHit }]}>{says(w)}</span>
          {:else}<span class="says none">No reading yet</span>{/if}
        </div>
      {/each}
    </section>
  {/each}
</div>

<style>
  .quota { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr)); gap: 1.25rem 3rem; }
  h3 { margin-bottom: 0.35rem; font-weight: 600; }
  .window { display: grid; grid-template-columns: 3.6rem 1fr 2.8rem; align-items: center; column-gap: 0.6rem; font-size: var(--small); }
  .window + .window { margin-top: 0.45rem; }
  .name { color: var(--ink-2); }
  .bar { position: relative; height: 8px; border-radius: 2px; background: var(--sunk); }
  .used { position: absolute; inset: 0 auto 0 0; border-radius: 2px; background: var(--ink); transition: width 250ms var(--ease); }
  .near .used { background: var(--signal); }
  .hit .used { background: var(--bad); }
  .old .used { background: var(--mark); }
  .passed { position: absolute; top: -3px; bottom: -3px; width: 2px; margin-left: -1px; background: var(--ink-2); box-shadow: 0 0 0 1.5px var(--surface); }
  .pct { font-weight: 600; text-align: right; }
  .says { grid-column: 2 / -1; color: var(--ink-2); }
  .says.none { grid-column: 2 / -1; }
  .warn { color: var(--signal-text); font-weight: 500; }
</style>
