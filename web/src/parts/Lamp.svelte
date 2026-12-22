<script lang="ts">
  import type { NeedsYou } from '../../../src/queries/now.js';
  import type { HarnessQuota } from '../../../src/queries/quota.js';
  import type { SessionRow } from '../../../src/queries/session.js';
  import { baseName, duration } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import { harnessName, placeName, resumeCommand, sessionHref, titleOf } from '../lib/names.js';
  import { levelOf, sentence } from '../lib/needs.js';
  import Copy from './Copy.svelte';
  import Icon from './Icon.svelte';
  let { needs, sessions, working, quota }: { needs: NeedsYou[]; sessions: Map<string, SessionRow>; working: SessionRow[]; quota: HarnessQuota[] } = $props();

  const MORE = 4;
  const rowOf = (n: NeedsYou) => (n.sessionId ? sessions.get(n.sessionId) ?? null : null);
  const hits = (n: NeedsYou) => (n.kind === 'quota_projected' ? quota.find((q) => q.harness === n.harness)?.windows[n.detail as 'five_hour' | 'seven_day']?.projection?.hitsAt ?? null : null);
  const first = $derived(needs[0] ?? null);
  // A warning about quota is worth a line, but it is not a reason to call you.
  const leads = $derived(first !== null && first.kind !== 'quota_projected' && first.kind !== 'context_high' ? first : null);
  const rest = $derived(needs.filter((n) => n !== leads));
  const level = $derived(leads ? levelOf(leads) : 'clear');
  const says = $derived(leads ? sentence(leads, rowOf(leads), clock.now) : null);
  const row = $derived(leads ? rowOf(leads) : null);
  const where = $derived(row ? placeName(row.runsIn) : '');
</script>

<section class="lamp {level}" aria-label="What needs you" aria-live="polite" aria-atomic="false">
  {#if says}
    <div class="call"><div>
    <h1>{says.text}</h1>
    {#if says.code}<pre>{says.code}</pre>{/if}
    <p class="about">
      {#if row}<a href={sessionHref(row.id)}>{titleOf(row.title)}</a><span>{row.project ? baseName(row.project) : 'No project'}{row.branch ? `, ${row.branch}` : ''}</span>{/if}
      {#if says.after}<span>{says.after}{level === 'stop' && where ? ` ${where}` : ''}</span>{/if}
    </p></div>
    {#if row}
      <p class="do">
        <a class="button main" href={sessionHref(row.id)}>Open session</a>
        {#if row.runsIn !== 'desktop'}<Copy look="button" text={resumeCommand(row.id)} label="Copy resume command" />{/if}
      </p>
    {/if}</div>
  {:else}
    <h1>Nothing needs you</h1>
    {#if working.length === 0}<p class="quiet">No session is working right now.</p>
    {:else}
      <ul class="working">
        {#each working.slice(0, 5) as s (s.id)}
          <li><a href={sessionHref(s.id)}>{titleOf(s.title)}</a><span class="quiet">{harnessName[s.harness]} is working, {duration(clock.now - (s.startMs ?? clock.now))} in</span></li>
        {/each}
      </ul>
    {/if}
  {/if}
  {#if rest.length > 0}
    <ul class="rest">
      {#each rest.slice(0, MORE) as n}
        {const r = $derived(rowOf(n))}
        {const t = $derived(sentence(n, r, clock.now, hits(n)))}
        <li>
          <Icon name={levelOf(n) === 'note' ? 'alert' : 'right'} />
          <span>{t.text}{#if t.code}&nbsp;<code>{t.code}</code>{/if}{#if r}{' in '}<a href={sessionHref(r.id)}>{titleOf(r.title, 'an untitled session')}</a>{/if}</span>
          {#if t.after}<span class="after">{t.after}</span>{/if}
        </li>
      {/each}
      {#if rest.length > MORE}<li><span></span><span>{rest.length - MORE} more, marked on the track below</span></li>{/if}
    </ul>
  {/if}
</section>

<style>
  .lamp { display: flex; flex-direction: column; min-width: 0; padding: clamp(1rem, 2vw, 1.5rem); border-radius: 12px; background: var(--surface); transition: background-color 250ms; }
  .stop { background: var(--signal); color: var(--on-signal); }
  .turn { background: var(--signal-soft); }
  .call { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 1rem 2rem; }
  .call > div { min-width: 0; }
  h1 { font-size: clamp(1.375rem, 1.1rem + 0.8vw, 1.75rem); font-weight: 700; line-height: 1.12; letter-spacing: -0.02em; }
  pre {
    align-self: flex-start; max-width: 100%; margin-top: 0.75rem; padding: 0.5rem 0.75rem; border-radius: var(--radius); background: rgb(34 24 0 / 0.1);
    font-size: 1rem; font-weight: 500; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 8.5lh; overflow: auto;
  }
  .lamp:not(.stop) pre { background: var(--sunk); }
  .about { display: flex; flex-wrap: wrap; gap: 0.1rem 1.1rem; margin-top: 0.5rem; }
  .about a { font-weight: 600; }
  .stop a { text-decoration-color: rgb(34 24 0 / 0.45); }
  .do { display: flex; flex-wrap: wrap; gap: 0.6rem; }
  .stop .do :global(.button) { border-color: var(--on-signal); background: transparent; color: var(--on-signal); }
  .stop .do :global(.button:hover) { background: rgb(34 24 0 / 0.1); }
  .stop .do .main { background: var(--on-signal); color: #fff4d6; }
  .stop .do .main:hover { background: #3a2b06; }
  .stop :focus-visible { outline-color: var(--on-signal); }
  .working { display: grid; gap: 0.3rem; margin-top: 0.7rem; }
  .working li { display: flex; flex-wrap: wrap; gap: 0 0.9rem; }
  .working a { font-weight: 550; }
  .lamp > .quiet { margin-top: 0.5rem; }
  .rest { display: grid; gap: 0.4rem; margin-top: 1rem; }
  .rest li { display: grid; grid-template-columns: 1rem minmax(0, 1fr) auto; align-items: start; gap: 0.6rem; }
  .rest :global(svg) { margin-top: 0.2rem; }
  .rest code { overflow-wrap: anywhere; }
  .after { white-space: nowrap; font-size: var(--small); opacity: 0.85; }
  @media (max-width: 40rem) {
    .rest li { grid-template-columns: 1rem minmax(0, 1fr); }
    .after { grid-column: 2; }
  }
</style>
