<script lang="ts">
  let { rows = 3, height = '1rem' }: { rows?: number; height?: string } = $props();
</script>

<div class="skeleton" role="status" aria-label="Loading">
  {#each { length: rows } as _, i}<span style:height style:width="{92 - ((i * 23) % 40)}%"></span>{/each}
</div>

<style>
  .skeleton { display: grid; gap: 0.75rem; padding: 0.25rem 0; }
  /* Local answers take a few milliseconds, so a placeholder only shows when one is slow. */
  span { border-radius: 3px; background: var(--line); opacity: 0; animation: show 200ms 250ms forwards; }
  @keyframes show { to { opacity: 1; } }
</style>
