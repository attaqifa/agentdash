<script lang="ts">
  import type { Lane } from '../../../src/queries/day.js';
  import type { NowView } from '../../../src/queries/now.js';
  import type { HarnessQuota } from '../../../src/queries/quota.js';
  import type { DaySummary } from '../../../src/queries/today.js';
  import type { SetupState } from '../../../src/setup/web.js';
  import { post, type ApiError } from '../lib/api.js';
  import { count, duration, plural, short, usd } from '../lib/format.js';
  import { busyKeys } from '../lib/keys.js';
  import { clock } from '../lib/live.svelte.js';
  import { modelName, sessionHref, titleOf } from '../lib/names.js';
  import { anySession, resource } from '../lib/resource.svelte.js';
  import { go } from '../lib/router.svelte.js';
  import DayTrack from '../parts/DayTrack.svelte';
  import Harness from '../parts/Harness.svelte';
  import Icon from '../parts/Icon.svelte';
  import Lamp from '../parts/Lamp.svelte';
  import Problem from '../parts/Problem.svelte';
  import Quota from '../parts/Quota.svelte';
  import Skeleton from '../parts/Skeleton.svelte';
  import Status from '../parts/Status.svelte';
  import Watch from '../parts/Watch.svelte';
  let { now, error, retry, title = $bindable() }: { now: NowView | null; error: ApiError | null; retry: () => void; title?: string } = $props();
  $effect(() => { title = ''; });

  const quota = resource<HarnessQuota[]>(() => '/api/quota', (e) => e.kind === 'quota' || e.kind === 'sessions');
  // The date is part of the address, so the page starts a new day at midnight by itself.
  const day = resource<{ start: number; lanes: Lane[] }>(() => `/api/day?for=${new Date(clock.now).toDateString()}`, anySession);
  const today = resource<DaySummary>(() => `/api/today?for=${new Date(clock.now).toDateString()}`, anySession);
  const settings = resource<{ setupHintClosed: boolean }>(() => '/api/settings');
  const setup = resource<SetupState[]>(() => '/api/setup');

  const rows = $derived([...(now?.active ?? []), ...(now?.recent ?? [])]);
  const byId = $derived(new Map(rows.map((r) => [r.id, r])));
  // A crash you already looked at is history.
  const needs = $derived((now?.needsYou ?? []).filter((n) => n.kind !== 'crashed' || byId.get(n.sessionId ?? '')?.unseen));
  const working = $derived((now?.active ?? []).filter((r) => r.status?.kind === 'running'));

  /** What needs you first, then what runs, then the rest of today by its last sign of life. */
  const lanes = $derived.by((): Lane[] => {
    const left = new Map((day.data?.lanes ?? []).map((l) => [l.session.id, l]));
    const out: Lane[] = [];
    for (const s of now?.active ?? []) {
      const l = left.get(s.id);
      out.push(l ? { ...l, session: s } : { session: s, work: [], prompts: [], failures: [], waits: [] });
      left.delete(s.id);
    }
    const rest = [...left.values()];
    return [...out, ...rest.filter((l) => l.session.unseen), ...rest.filter((l) => !l.session.unseen)];
  });

  const open = $derived(now?.active ?? []);
  let stage = $state<HTMLElement>();
  let picked = $state<string | null>(null);
  const selected = $derived(picked !== null && lanes.some((l) => l.session.id === picked) ? picked : lanes[0]?.session.id ?? null);
  const t = $derived(today.data);
  const missing = $derived((setup.data ?? []).find((s) => s.item === 'codex-hooks' && (s.state === 'off' || s.state === 'partly')));
  let hintClosed = $state(false);

  function key(e: KeyboardEvent) {
    if (busyKeys(e)) return;
    const at = lanes.findIndex((l) => l.session.id === selected);
    if (e.key === 'j' || e.key === 'k') {
      picked = lanes[Math.max(0, Math.min(lanes.length - 1, at + (e.key === 'j' ? 1 : -1)))]?.session.id ?? null;
      document.querySelector(`[data-session="${CSS.escape(picked ?? '')}"]`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && selected && !(e.target as Element).closest('a, button:not(.lane)')) { e.preventDefault(); go(sessionHref(selected)); }
  }
</script>

<svelte:window onkeydown={key} />

{#if error && !now}<Problem {error} {retry} />
{:else}
  {#if now}<Lamp {needs} sessions={byId} {working} quota={quota.data ?? []} />{:else}<div class="panel pad"><Skeleton rows={2} height="1.75rem" /></div>{/if}

  {#if selected}
    <section class="panel pad watch" aria-label="Selected session" bind:this={stage}>
      {#if open.length > 1}
        <div class="switch" role="group" aria-label="Open sessions">
          {#each open as s (s.id)}
            <button type="button" aria-pressed={s.id === selected} onclick={() => { picked = s.id; }}><Harness of={s.harness} /><span class="cut">{titleOf(s.title)}</span><Status of={s.status} /></button>
          {/each}
        </div>
      {/if}
      {#key selected}<Watch id={selected} />{/key}
    </section>
  {/if}

  {#if missing && settings.data && !settings.data.setupHintClosed && !hintClosed}
    <p class="hint">
      <Icon name="alert" /><span>Codex can tell agentdash the moment it needs you. <a href="/settings">Look at the change in Settings</a>.</span>
      <button type="button" class="plain" onclick={() => { hintClosed = true; void post('/api/settings', { setupHintClosed: true }).catch(() => {}); }}><Icon name="close" />Dismiss</button>
    </p>
  {/if}

  <section class="panel day" aria-label="Today">
    <header>
      <h2>Today</h2>
      {#if t && t.sessions > 0}
        <p class="totals">
          <span><b>{duration(t.activeMs)}</b> active</span><span><b>{count(t.prompts)}</b> {t.prompts === 1 ? 'prompt' : 'prompts'}</span>
          <span><b>{plural(t.commits, 'commit')}</b></span><span><b class="good">+{count(t.linesAdded)}</b> <b class="bad">−{count(t.linesRemoved)}</b> lines</span>
          <span><b>{plural(t.testsRun, 'test run')}</b>{#if t.testsFailed > 0}, <span class="bad">{count(t.testsFailed)} failed</span>{/if}</span><span><b>{short(t.tokens)}</b> tokens</span>
          <span title={t.apiValueUsd === null ? `No price for ${t.unpricedModels.map(modelName).join(', ')}` : 'What these tokens cost at API list prices. A subscription does not charge this.'}>{#if t.apiValueUsd === null}API value not known{:else}<b>{usd(t.apiValueUsd)}</b> API value{/if}</span>
        </p>
      {/if}
    </header>
    {#if day.error}<div class="pad"><Problem error={day.error} retry={day.reload} /></div>
    {:else if !day.data || !now}<div class="pad"><Skeleton rows={5} height="2rem" /></div>
    {:else if lanes.length === 0}
      <p class="empty">No sessions yet today. Start Claude Code or Codex in any folder and it shows up here by itself. <a href="/sessions">Earlier sessions</a></p>
    {:else}
      <DayTrack {lanes} start={day.data.start} now={clock.now} {selected} onselect={(id) => { picked = id; stage?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }} onopen={(id) => go(sessionHref(id))} />
    {/if}
  </section>

  <section class="panel pad" aria-label="Quota">{#if quota.data}<Quota of={quota.data} />{:else}<Skeleton rows={3} />{/if}</section>
{/if}

<style>
  .watch { margin-top: 1rem; }
  .switch { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1.25rem; }
  .switch button { display: inline-flex; align-items: center; gap: 0.6rem; max-width: 100%; min-height: 2.5rem; padding: 0.3rem 0.9rem; border: 1px solid var(--line); border-radius: 2rem; background: none; transition: background-color 150ms; }
  .switch button:hover { background: var(--hover); }
  .switch [aria-pressed='true'] { border-color: var(--ink); background: var(--sunk); font-weight: 600; }
  .pad { padding: clamp(1rem, 2vw, 1.5rem); }
  .day { margin: 1rem 0; padding: 0 0 0.25rem; }
  .day header { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0.25rem 1.75rem; padding: 1rem 0.75rem 0.6rem; }
  .totals { display: flex; flex-wrap: wrap; gap: 0.1rem 1.25rem; color: var(--ink-2); font-size: 0.875rem; }
  b { font-weight: 600; color: var(--ink); }
  b.good { color: var(--good); }
  b.bad { color: var(--bad); }
  .empty { padding: 0.5rem 0.75rem 1.25rem; max-width: 65ch; }
  .hint { display: flex; align-items: center; gap: 0.6rem; margin-top: 1rem; padding: 0 0.75rem; }
  .hint button { margin-left: auto; }
</style>
