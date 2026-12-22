<script lang="ts">
  import type { SessionStatus } from '../../../src/live/types.js';
  import { clock } from '../lib/live.svelte.js';
  import { duration } from '../lib/format.js';
  import { statusName } from '../lib/names.js';
  let { of, since = false }: { of: SessionStatus | null; since?: boolean } = $props();
  const name = $derived(statusName(of));
</script>

<span class="status {name.tone}">{name.text}{#if since && of && name.tone !== 'quiet'}<span class="since">{duration(clock.now - of.sinceMs)}</span>{/if}</span>

<style>
  .status { display: inline-flex; align-items: center; gap: 0.4rem; white-space: nowrap; font-size: var(--small); font-weight: 500; color: var(--ink-2); }
  .since { font-weight: 400; }
  .signal { padding: 0.05rem 0.5rem; border-radius: 3px; background: var(--signal); color: var(--on-signal); }
  .turn { color: var(--signal-text); }
  .work { color: var(--ink); }
  .bad { color: var(--bad); }
  .work::before { content: ''; width: 0.5rem; height: 0.5rem; border-radius: 50%; background: currentColor; animation: breathe 2s ease-in-out infinite; }
  @keyframes breathe { 50% { opacity: 0.35; } }
</style>
