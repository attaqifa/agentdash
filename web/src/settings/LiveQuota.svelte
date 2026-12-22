<script lang="ts">
  import type { LiveQuotaState } from '../../../src/quota/live-claude.js';
  import { ApiError, post } from '../lib/api.js';
  import { moment } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import Problem from '../parts/Problem.svelte';
  let { of, changed }: { of: LiveQuotaState; changed: () => void } = $props();
  let asking = $state(false);
  let accepted = $state(false);
  let busy = $state(false);
  let error = $state.raw<ApiError | null>(null);

  async function set(enabled: boolean) {
    busy = true;
    error = null;
    try {
      await post('/api/settings/live-claude-quota', enabled ? { enabled, accept: true } : { enabled });
      asking = accepted = false;
      changed();
    } catch (e) {
      error = e as ApiError;
    } finally {
      busy = false;
    }
  }
</script>

<div class="live">
  <p class="quiet">Without this, the Claude quota comes from the status line and is only as new as the last answer in a terminal. With it, agentdash asks Anthropic every five minutes while a Claude Code session is active.</p>
  {#if of.enabled}
    <p><b>On</b>{of.acceptedAt === null ? '' : `, accepted ${moment(of.acceptedAt, clock.now)}`}</p>
    {#if of.problem}<p class="bad small">Last check: {of.problem}</p>{/if}
    <button type="button" class="button" disabled={busy} onclick={() => void set(false)}>Turn off</button>
  {:else}
    {#if of.disabledReason}<p class="bad">agentdash turned this off. {of.disabledReason}</p>{/if}
    {#if !asking}<button type="button" class="button" onclick={() => { asking = true; }}>Read what this involves</button>
    {:else}
      <div class="consent">
        <p><b>This is the only part of agentdash that reads a login or goes online.</b></p>
        <ul>
          <li>It reads the login that Claude Code saved on this computer, each time it asks. agentdash never stores it.</li>
          <li>It sends that login to <code>api.anthropic.com</code> and nowhere else.</li>
          <li>The address it asks is not documented. It can change or stop at any time.</li>
          <li>Anthropic's terms say a subscription login may not be used in other tools. The risk is to your own Claude account.</li>
        </ul>
        <label><input type="checkbox" bind:checked={accepted} />I understand, and I accept the risk to my account</label>
        <p class="acts"><button type="button" class="button main" disabled={!accepted || busy} onclick={() => void set(true)}>Turn on</button><button type="button" class="button" onclick={() => { asking = accepted = false; }}>Cancel</button></p>
      </div>
    {/if}
  {/if}
  {#if error}<Problem {error} />{/if}
</div>

<style>
  .live { display: grid; gap: 0.75rem; justify-items: start; max-width: 66ch; }
  .consent { display: grid; gap: 0.75rem; padding: 1rem 1.25rem; border-radius: var(--radius); background: var(--sunk); }
  ul { display: grid; gap: 0.35rem; padding-left: 1.1rem; list-style: disc; }
  label { display: flex; align-items: baseline; gap: 0.5rem; font-weight: 550; }
  .acts { display: flex; gap: 0.5rem; }
</style>
