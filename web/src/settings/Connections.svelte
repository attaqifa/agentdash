<script lang="ts">
  import type { SetupItem } from '../../../src/setup/changes.js';
  import type { SetupPlan, SetupState } from '../../../src/setup/web.js';
  import { ApiError, get, post } from '../lib/api.js';
  import { ago } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import { resource } from '../lib/resource.svelte.js';
  import Icon from '../parts/Icon.svelte';
  import Problem from '../parts/Problem.svelte';
  import Skeleton from '../parts/Skeleton.svelte';

  const states = resource<SetupState[]>(() => '/api/setup');

  const ABOUT: Record<SetupItem, { name: string; why: string; after: string }> = {
    'codex-hooks': {
      name: 'Codex hooks',
      why: 'Codex tells agentdash the moment it asks for permission or finishes. Without them, agentdash finds out from the log, a little later and without permission requests.',
      after: 'Codex skips new hooks until you trust them: use /hooks in the Codex CLI, or Settings, Hooks in the Codex app.',
    },
    'claude-statusline': {
      name: 'Claude Code status line',
      why: 'Claude Code hands its quota readings to the status line. agentdash reads them there and shows how much of the quota is used. Your own status line keeps working.',
      after: 'The first reading arrives with the next answer in a Claude Code terminal.',
    },
    'claude-retention': {
      name: 'Keep Claude Code logs for a year',
      why: 'Claude Code deletes its logs after 30 days unless told otherwise. agentdash keeps the numbers, but transcripts, diffs and replays need the log.',
      after: 'Logs are now kept for 365 days.',
    },
  };
  const STATE: Record<SetupState['state'], string> = { on: 'On', off: 'Off', partly: 'Needs an update', no_harness: 'Not installed here', unreadable: 'Cannot be read' };

  let looking = $state<{ item: SetupItem; remove: boolean } | null>(null);
  let plan = $state.raw<SetupPlan | null>(null);
  let error = $state.raw<ApiError | null>(null);
  let busy = $state(false);
  let done = $state<{ item: SetupItem; remove: boolean; backup: string } | null>(null);

  const same = (item: SetupItem, remove: boolean) => looking?.item === item && looking.remove === remove;
  async function look(item: SetupItem, remove: boolean) {
    looking = { item, remove };
    plan = null;
    error = null;
    done = null;
    try {
      const got = await get<{ plan: SetupPlan | null }>(`/api/setup/${item}${remove ? '?remove=1' : ''}`);
      if (!same(item, remove)) return;
      plan = got.plan;
      if (!plan) { looking = null; states.reload(); }
    } catch (e) {
      if (same(item, remove)) error = e as ApiError;
    }
  }
  async function apply() {
    if (!plan || busy) return;
    const { item, remove, id } = plan;
    busy = true;
    try {
      const { backup } = await post<{ file: string; backup: string }>('/api/setup', { item, remove, id });
      done = { item, remove, backup };
      looking = null;
      plan = null;
    } catch (e) {
      error = e as ApiError;
      plan = null;
    } finally {
      busy = false;
      states.reload();
    }
  }
  const kind = (line: string) => (/^(?:\+\+\+|---) /.test(line) ? 'file' : line.startsWith('@@') ? 'at' : line[0] === '+' ? 'added' : line[0] === '-' ? 'removed' : '');
</script>

{#if states.error && !states.data}<Problem error={states.error} retry={states.reload} />
{:else if !states.data}<Skeleton rows={4} height="2rem" />
{:else}
  <ul>
    {#each states.data as c (c.item)}
      {const about = $derived(ABOUT[c.item])}
      <li id={c.item}>
        <div class="row">
          <div class="text">
            <h3>{about.name} <span class={['state', { good: c.state === 'on', bad: c.state === 'unreadable' }]}>{#if c.state === 'on'}<Icon name="check" size={14} />{/if}{STATE[c.state]}</span></h3>
            <p class="quiet">{about.why}</p>
            {#if c.problem}<p class="bad small">{c.problem}</p>{/if}
            {#if c.state === 'on' && c.item !== 'claude-retention'}<p class="quiet small">{c.lastSignalMs === null ? 'Nothing has arrived through it yet.' : `Last signal ${ago(clock.now - c.lastSignalMs)}.`}{#if c.item === 'codex-hooks' && c.lastSignalMs === null}{' '}{about.after}{/if}</p>{/if}
          </div>
          <div class="acts">
            {#if c.state === 'off' || c.state === 'partly'}<button type="button" class="button" aria-expanded={same(c.item, false)} onclick={() => void look(c.item, false)}>{c.state === 'partly' ? 'Look at the update' : 'Look at the change'}</button>{/if}
            {#if (c.state === 'on' || c.state === 'partly') && c.item !== 'claude-retention'}<button type="button" class="button" aria-expanded={same(c.item, true)} onclick={() => void look(c.item, true)}>Remove</button>{/if}
          </div>
        </div>
        {#if done?.item === c.item}
          <p class="done" role="status"><Icon name="check" />{done.remove ? 'Removed.' : `Done. ${about.after}`}{#if done.backup}{' '}The file as it was is saved at <code>{done.backup}</code>.{/if}</p>
        {/if}
        {#if looking?.item === c.item}
          <div class="plan">
            {#if error}<Problem {error} retry={() => void look(c.item, looking?.remove ?? false)} />
            {:else if !plan}<Skeleton rows={4} />
            {:else}
              <p>This is all that changes in <code>{plan.file}</code>. A copy of the file is saved first.</p>
              <pre class="diff" tabindex="-1">{#each plan.diff.trimEnd().split('\n').filter((l) => kind(l) !== 'file') as line}<span class={kind(line)}>{line || ' '}
</span>{/each}</pre>
              {#each plan.notes as n}<p class="quiet small">{n}</p>{/each}
              <p class="acts"><button type="button" class="button main" disabled={busy} onclick={() => void apply()}>{plan.remove ? 'Remove it' : 'Make this change'}</button><button type="button" class="button" onclick={() => { looking = null; }}>Cancel</button></p>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  li + li { margin-top: 1.25rem; padding-top: 1.25rem; border-top: 1px solid var(--line); }
  .row { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.75rem 2rem; }
  .text { display: grid; gap: 0.25rem; max-width: 66ch; }
  .state { display: inline-flex; align-items: center; gap: 0.2rem; margin-left: 0.5rem; font-size: var(--small); font-weight: 500; color: var(--ink-2); }
  .state.good { color: var(--good); }
  .state.bad { color: var(--bad); }
  .acts { display: flex; flex: none; gap: 0.5rem; }
  .plan { display: grid; gap: 0.75rem; margin-top: 0.9rem; }
  .plan > * { min-width: 0; }
  .diff { overflow: auto; max-height: 26rem; padding: 0.5rem 0; border-radius: var(--radius); background: var(--sunk); font-size: 0.8125rem; line-height: 1.55; }
  .diff span { display: block; width: max-content; min-width: 100%; padding: 0 0.8rem; }
  .added { background: var(--good-soft); }
  .removed { background: var(--bad-soft); }
  .at { color: var(--ink-2); }
  .done { margin-top: 0.75rem; overflow-wrap: anywhere; }
  .done > :global(svg) { margin-right: 0.4rem; color: var(--good); vertical-align: -0.15em; }
  @media (max-width: 40rem) { .row { flex-direction: column; } }
</style>
