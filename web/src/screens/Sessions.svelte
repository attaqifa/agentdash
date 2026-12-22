<script lang="ts">
  import { untrack } from 'svelte';
  import type { Facet, SessionRow } from '../../../src/queries/session.js';
  import type { Harness as HarnessKey } from '../../../src/model/types.js';
  import { baseName, clock as time, count, dayName, dayStart, duration, plural, short, usd } from '../lib/format.js';
  import { busyKeys } from '../lib/keys.js';
  import { clock } from '../lib/live.svelte.js';
  import { harnessName, lastTurnName, modelName, sessionHref, titleOf } from '../lib/names.js';
  import { anySession, resource } from '../lib/resource.svelte.js';
  import { router, setQuery } from '../lib/router.svelte.js';
  import Harness from '../parts/Harness.svelte';
  import Icon from '../parts/Icon.svelte';
  import Problem from '../parts/Problem.svelte';
  import Skeleton from '../parts/Skeleton.svelte';
  import Status from '../parts/Status.svelte';
  let { title = $bindable() }: { title?: string } = $props();
  $effect(() => { title = 'Sessions'; });

  const PAGE = 60;
  const MOST = 200;
  // Every filter lives in the address, so a filtered list can be bookmarked and Back returns to it.
  const FILTERS = ['q', 'harness', 'project', 'branch', 'model', 'time', 'lastTurn', 'hadFailures', 'hitCompaction'];
  const query = $derived(new URLSearchParams(router.query));
  const value = (k: string) => query.get(k) ?? '';
  const filtered = $derived(FILTERS.some((k) => value(k) !== ''));

  let limit = $state(PAGE);
  let offset = $state(0);
  let at = -1;
  function set(change: Record<string, string | null>) {
    limit = PAGE;
    offset = 0;
    at = -1;
    setQuery(change);
  }
  const choose = (k: string, v: string) => set({ [k]: v, ...(k === 'project' ? { branch: null } : {}) });
  const address = $derived.by(() => {
    const p = new URLSearchParams();
    for (const k of [...FILTERS.filter((f) => f !== 'time'), 'sort']) if (value(k)) p.set(k, value(k));
    const days = Number(value('time'));
    if (days > 0) {
      const from = new Date(dayStart(clock.now));
      from.setDate(from.getDate() - (days - 1));
      p.set('from', String(from.getTime()));
    }
    p.set('limit', String(limit));
    p.set('offset', String(offset));
    return `/api/sessions?${p}`;
  });
  const list = resource<{ total: number; sessions: SessionRow[] }>(() => address, anySession);
  const facets = resource<Record<'projects' | 'branches' | 'models' | 'harnesses', Facet[]>>(() => `/api/facets${value('project') ? `?project=${encodeURIComponent(value('project'))}` : ''}`);
  const rows = $derived(list.data?.sessions ?? []);
  const total = $derived(list.data?.total ?? 0);
  const until = $derived(offset + rows.length);

  let text = $state(untrack(() => value('q')));
  let typing: ReturnType<typeof setTimeout> | undefined;
  function search() {
    clearTimeout(typing);
    typing = setTimeout(() => set({ q: text.trim() }), 180);
  }
  $effect(() => () => clearTimeout(typing));
  function clear() {
    clearTimeout(typing);
    text = '';
    set(Object.fromEntries(FILTERS.map((k) => [k, null])));
  }

  /** Days only make sense while the newest come first. */
  const groups = $derived.by(() => {
    if (!['', 'newest'].includes(value('sort'))) return [{ name: null, rows }];
    const out: Array<{ name: string | null; rows: SessionRow[] }> = [];
    for (const r of rows) {
      const name = r.startMs === null ? 'No date' : dayName(r.startMs, clock.now);
      const last = out.at(-1);
      if (last?.name === name) last.rows.push(r);
      else out.push({ name, rows: [r] });
    }
    return out;
  });
  const names = $derived((facets.data?.projects ?? []).map((p) => baseName(p.value)));
  /** Two folders can share a name; then the folder above is shown too. */
  const projectName = (path: string) => (names.filter((n) => n === baseName(path)).length > 1 ? path.replaceAll('\\', '/').split('/').slice(-2).join('/') : baseName(path));
  const about = (r: SessionRow, dated: boolean) =>
    [
      r.startMs === null ? null : dated ? time(r.startMs) : `${dayName(r.startMs, clock.now)} ${time(r.startMs)}`,
      r.project ? projectName(r.project) : 'No project',
      r.branch,
      r.model && modelName(r.model),
    ].filter(Boolean).join(', ');

  let box = $state<HTMLInputElement>();
  function key(e: KeyboardEvent) {
    if (busyKeys(e)) return;
    if (e.key === '/') {
      e.preventDefault();
      box?.focus();
    } else if (e.key === 'j' || e.key === 'k') {
      at = Math.max(0, Math.min(rows.length - 1, at + (e.key === 'j' ? 1 : -1)));
      document.querySelectorAll<HTMLElement>('[data-row]')[at]?.focus();
    }
  }
  function searchKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      if (text) { text = ''; set({ q: null }); } else box?.blur();
    } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
      e.preventDefault();
      document.querySelector<HTMLElement>('[data-row]')?.focus();
    }
  }
  function page(to: number) {
    limit = MOST;
    offset = Math.max(0, to);
    scrollTo(0, 0);
  }
</script>

<svelte:window onkeydown={key} />

{#snippet choice(k: string, label: string, all: string, options: Array<[string, string]>)}
  <select class={['field', { set: value(k) !== '' }]} aria-label={label} value={value(k)} onchange={(e) => choose(k, e.currentTarget.value)}>
    <option value="">{all}</option>
    {#each options as [v, name]}<option value={v}>{name}</option>{/each}
  </select>
{/snippet}

<h1 class="sr">Sessions</h1>
<div class="filters" role="search">
  <label class="search"><Icon name="search" /><span class="sr">Search</span>
    <input bind:this={box} class="field" type="search" bind:value={text} oninput={search} onkeydown={searchKey} placeholder="Title, prompt, file, command" autocomplete="off" spellcheck="false" />
  </label>
  {@render choice('project', 'Project', 'Every project', (facets.data?.projects ?? []).map((f) => [f.value, `${projectName(f.value)} (${f.sessions})`]))}
  {@render choice('branch', 'Branch', 'Every branch', (facets.data?.branches ?? []).map((f) => [f.value, `${f.value} (${f.sessions})`]))}
  {@render choice('harness', 'Agent', 'Both agents', (facets.data?.harnesses ?? []).map((f) => [f.value, harnessName[f.value as HarnessKey] ?? f.value]))}
  {@render choice('model', 'Model', 'Every model', (facets.data?.models ?? []).map((f) => [f.value, modelName(f.value)]))}
  {@render choice('time', 'Time', 'Any time', [['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']])}
  {@render choice('lastTurn', 'How it ended', 'Any ending', [['ended', 'Finished'], ['interrupted', 'Interrupted'], ['open', 'Cut off']])}
  <label class="check"><input type="checkbox" checked={value('hadFailures') === '1'} onchange={(e) => choose('hadFailures', e.currentTarget.checked ? '1' : '')} />Had failures</label>
  <label class="check"><input type="checkbox" checked={value('hitCompaction') === '1'} onchange={(e) => choose('hitCompaction', e.currentTarget.checked ? '1' : '')} />Was compacted</label>
</div>

<div class="count">
  <p aria-live="polite">{list.data ? plural(total, 'session') : ''}{#if filtered}<button type="button" class="plain" onclick={clear}><Icon name="close" />Clear filters</button>{/if}</p>
  <label>Sort by <select class="field small" value={value('sort')} onchange={(e) => choose('sort', e.currentTarget.value)}>
    <option value="">Newest</option><option value="longest">Longest active</option><option value="tokens">Most tokens</option><option value="value">Highest API value</option>
  </select></label>
</div>

<section class="panel" aria-label="Sessions">
  {#if list.error && !list.data}<div class="pad"><Problem error={list.error} retry={list.reload} /></div>
  {:else if !list.data}<div class="pad"><Skeleton rows={8} height="1.75rem" /></div>
  {:else if rows.length === 0}
    <div class="empty">
      {#if filtered}<p>No session matches these filters.</p><button type="button" class="button" onclick={clear}>Clear filters</button>
      {:else}<p>agentdash has not found any session yet. Start Claude Code or Codex in any folder, or check in <a href="/settings">Settings</a> where it looks for their logs.</p>{/if}
    </div>
  {:else}
    <div class="head" aria-hidden="true"><span>Session</span><span class="n wide">Active</span><span class="n wide">Prompts</span><span class="n mid">Lines</span><span class="n wide">Tests</span><span class="n mid">Tokens</span><span class="n mid">API value</span><span class="n">State</span></div>
    {#each groups as g}
      {#if g.name}<h2>{g.name}</h2>{/if}
      <ul>
        {#each g.rows as r (r.id)}
          <li>
            <a href={sessionHref(r.id)} data-row onfocus={() => { at = rows.indexOf(r); }}>
              <span class="who">
                <Harness of={r.harness} />
                <span class="text">
                  <span class="title"><span class={['cut', { quiet: r.title === null }]}>{titleOf(r.title)}</span>{#if r.unseen && r.status?.kind !== 'running'}<span class="new" title="Something happened since you last opened it"><span class="sr">New</span></span>{/if}</span>
                  <span class="quiet small cut">{about(r, g.name !== null)}</span>
                </span>
              </span>
              <span class="n wide">{duration(r.activeMs)}</span>
              <span class="n wide">{count(r.prompts)}</span>
              <span class="n mid">{#if r.linesAdded + r.linesRemoved > 0}<span class="good">+{short(r.linesAdded)}</span> <span class="bad">−{short(r.linesRemoved)}</span>{/if}</span>
              <span class="n wide">{#if r.testsRun > 0}{count(r.testsRun)}{#if r.testsFailed > 0}<span class="bad">, {count(r.testsFailed)} failed</span>{/if}{/if}</span>
              <span class="n mid">{short(r.tokens)}</span>
              <span class="n mid">{r.apiValueUsd.value === null ? '' : usd(r.apiValueUsd.value)}</span>
              <span class="n">{#if r.status && r.status.kind !== 'ended'}<Status of={r.status} />{:else}<span class="quiet small">{lastTurnName(r.lastTurn)}</span>{/if}</span>
            </a>
          </li>
        {/each}
      </ul>
    {/each}
    {#if total > until || offset > 0}
      <div class="pages">
        {#if offset > 0}<button type="button" class="button" disabled={list.loading} onclick={() => page(offset - MOST)}>Previous {MOST}</button>{/if}
        {#if total > until}<button type="button" class="button" disabled={list.loading} onclick={() => { if (limit < MOST) limit = Math.min(MOST, limit + PAGE); else page(offset + MOST); }}>{limit < MOST ? 'Show more' : `Next ${MOST}`}</button>{/if}
        <span class="quiet small">{count(offset + 1)} to {count(until)} of {count(total)}</span>
      </div>
    {/if}
  {/if}
</section>

<style>
  .filters { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding-top: 0.75rem; }
  .search { position: relative; flex: 1 1 16rem; }
  .search > :global(svg) { position: absolute; left: 0.65rem; top: 0.6rem; color: var(--ink-2); }
  .search input { width: 100%; padding-left: 2.1rem; }
  .filters select { max-width: 9.5rem; }
  .set { border-color: var(--ink); font-weight: 550; }
  .check { display: inline-flex; align-items: center; gap: 0.4rem; min-height: 2.125rem; padding: 0 0.25rem; font-size: 0.875rem; }
  .count { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 2.5rem; margin: 0.6rem 0 0.4rem; }
  .count p { display: flex; align-items: center; gap: 1.25rem; font-weight: 600; }
  .count label { font-size: var(--small); color: var(--ink-2); }
  .count select { margin-left: 0.35rem; color: var(--ink); }
  .pad { padding: 1rem; }
  .empty { display: grid; justify-items: start; gap: 0.8rem; padding: 1.5rem; max-width: 65ch; }
  .head, a[data-row] { display: grid; grid-template-columns: minmax(0, 1fr) 4.5rem 4rem 6.5rem 6.5rem 4rem 5rem 9rem; align-items: center; column-gap: 1rem; padding: 0 0.9rem; }
  .head { padding-block: 0.6rem 0.2rem; font-size: var(--small); color: var(--ink-2); }
  .n { text-align: right; white-space: nowrap; font-size: 0.875rem; }
  .head .n { font-size: var(--small); }
  h2 { padding: 1.1rem 0.9rem 0.35rem; font-size: var(--body); }
  .head + h2 { padding-top: 0.5rem; }
  li { border-top: 1px solid var(--line); }
  a[data-row] { padding-block: 0.45rem; text-decoration: none; }
  a[data-row]:hover { background: var(--hover); }
  a[data-row]:focus-visible { outline-offset: -2px; background: var(--hover); }
  .who { display: flex; align-items: center; gap: 0.7rem; min-width: 0; }
  .text { display: grid; min-width: 0; }
  .title { display: flex; align-items: center; gap: 0.5rem; min-width: 0; font-weight: 550; }
  .new { width: 0.5rem; height: 0.5rem; flex: none; border-radius: 50%; background: var(--blue); }
  .pages { display: flex; align-items: center; gap: 1rem; padding: 0.9rem; border-top: 1px solid var(--line); }
  @media (max-width: 72rem) {
    .head, a[data-row] { grid-template-columns: minmax(0, 1fr) 6.5rem 4rem 5rem 9rem; }
    .wide { display: none; }
  }
  @media (max-width: 48rem) {
    .head { display: none; }
    a[data-row] { grid-template-columns: minmax(0, 1fr) auto; }
    .mid { display: none; }
    .filters select { flex: 1 1 9rem; min-width: 0; max-width: 100%; }
  }
</style>
