<script lang="ts">
  import type { Missing } from '../../../src/content/session.js';
  import type { ApiError } from '../lib/api.js';
  import Problem from './Problem.svelte';
  let { why = null, error = null, retry }: { why?: Missing | null; error?: ApiError | null; retry?: () => void } = $props();
</script>

{#if error?.status === 403}<p class="quiet">Reading transcripts, diffs and output is turned off. <a href="/settings">Turn it on in Settings</a></p>
{:else if error}<Problem {error} {retry} />
{:else if why === 'log_removed'}<p class="quiet">The harness deleted this session's log, so its text is gone. The numbers and the flow stay.</p>
{:else if why === 'not_recorded'}<p class="quiet">The log does not hold this.</p>{/if}
