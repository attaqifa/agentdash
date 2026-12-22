<script lang="ts">
  import type { ApiError } from '../lib/api.js';
  import Icon from './Icon.svelte';
  let { error, retry }: { error: ApiError; retry?: () => void } = $props();
</script>

<div class="problem" role="alert">
  <Icon name="alert" />
  <p>{error.message}</p>
  {#if retry}<button type="button" class="button small" onclick={retry}>Try again</button>{/if}
</div>

<style>
  .problem { display: flex; align-items: center; gap: 0.6rem; padding: 0.6rem 0; color: var(--bad); }
</style>
