<script lang="ts">
  import type { Text } from '../../../src/content/types.js';
  import { count } from '../lib/format.js';
  let { of, tall = 24 }: { of: Text; tall?: number } = $props();
  const long = $derived(of.text.split('\n').length > tall);
  let open = $state(false);
</script>

<!-- The end of a long output says how it went, so a folded one shows its end. -->
<div class={['box', { folded: long && !open }]}>
  <pre style:--tall={tall}>{of.text}</pre>
</div>
{#if long}<button type="button" class="plain" onclick={() => { open = !open; }}>{open ? 'Show less' : `Show all ${count(of.text.split('\n').length)} lines`}</button>{/if}
{#if of.cut > 0}<p class="quiet small">{count(of.cut)} more characters are in the log.</p>{/if}

<style>
  .box { border-radius: var(--radius); background: var(--sunk); overflow: auto; }
  pre { padding: 0.6rem 0.8rem; font-size: 0.8125rem; line-height: 1.5; tab-size: 4; white-space: pre-wrap; overflow-wrap: anywhere; }
  .folded { display: flex; flex-direction: column; justify-content: flex-end; max-height: 24lh; overflow: hidden; mask-image: linear-gradient(transparent, #000 3rem); }
</style>
