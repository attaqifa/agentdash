<script lang="ts">
  import type { Harness } from '../../../src/model/types.js';
  import { harnessName } from '../lib/names.js';
  let { of, label = false }: { of: Harness; label?: boolean } = $props();
</script>

<!-- A round lamp is Claude Code, a square one is Codex, so the pair can be told apart without colour. -->
<span class="harness {of}" title={label ? undefined : harnessName[of]}>
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    {#if of === 'claude'}<circle cx="6" cy="6" r="5" />{:else}<rect x="1.5" y="1.5" width="9" height="9" rx="1" />{/if}
  </svg>
  {#if label}{harnessName[of]}{:else}<span class="sr">{harnessName[of]}</span>{/if}
</span>

<style>
  .harness { display: inline-flex; align-items: center; gap: 0.4rem; flex: none; white-space: nowrap; }
  .claude svg { fill: var(--claude); }
  .codex svg { fill: var(--codex); }
</style>
