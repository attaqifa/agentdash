<script lang="ts">
  import type { SessionRow } from '../../../src/queries/session.js';
  import { getText } from '../lib/api.js';
  import { baseName, moment } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import { sessionHref, titleOf } from '../lib/names.js';
  import { go } from '../lib/router.svelte.js';
  import { setTheme, theme, type Theme } from '../lib/theme.svelte.js';
  import Dialog from './Dialog.svelte';
  import Harness from './Harness.svelte';
  import Icon from './Icon.svelte';
  import Status from './Status.svelte';
  let { recent, close, help }: { recent: SessionRow[]; close: () => void; help: () => void } = $props();

  type Item = { key: string; run: () => void } & ({ session: SessionRow } | { name: string });
  let text = $state('');
  let at = $state(0);
  let found = $state.raw<{ q: string; sessions: SessionRow[] } | null>(null);

  $effect(() => {
    const q = text.trim();
    if (q === '') { found = null; return; }
    const stop = new AbortController();
    const timer = setTimeout(() => {
      getText(`/api/sessions?${new URLSearchParams({ q, limit: '12' })}`, stop.signal)
        .then((t) => { found = { q, sessions: (JSON.parse(t) as { sessions: SessionRow[] }).sessions }; }, () => {});
    }, 120);
    return () => { clearTimeout(timer); stop.abort(); };
  });

  const next: Theme = $derived(theme.value === 'dark' || (theme.value === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'light' : 'dark');
  const commands = $derived([
    { key: 'now', name: 'Go to Now', run: () => go('/') },
    { key: 'sessions', name: 'Go to Sessions', run: () => go('/sessions') },
    { key: 'settings', name: 'Go to Settings', run: () => go('/settings') },
    { key: 'theme', name: `Use the ${next} theme`, run: () => setTheme(next) },
    { key: 'help', name: 'Show keyboard shortcuts', run: help },
  ]);
  const items = $derived.by((): Item[] => {
    const q = text.trim().toLowerCase();
    const sessions = (q === '' ? recent.slice(0, 7) : found?.sessions ?? []).map((session) => ({ key: session.id, session, run: () => go(sessionHref(session.id)) }));
    return [...sessions, ...commands.filter((c) => c.name.toLowerCase().includes(q))];
  });
  const searching = $derived(text.trim() !== '' && found?.q !== text.trim());
  $effect(() => { void text; at = 0; });

  function pick(i: Item | undefined) {
    if (!i) return;
    close();
    i.run();
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      at = Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
      document.getElementById(`palette-${at}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); if (!searching) pick(items[at]); }
  }
</script>

<Dialog label="Find a session" {close} top>
  <div class="search">
    <Icon name="search" />
    <!-- svelte-ignore a11y_autofocus -->
    <input autofocus type="text" bind:value={text} onkeydown={key} placeholder="Title, prompt, file or command" role="combobox" aria-expanded="true"
      aria-controls="palette-list" aria-activedescendant={items.length > 0 ? `palette-${at}` : undefined} aria-label="Find a session" autocomplete="off" spellcheck="false" />
  </div>
  <ul id="palette-list" role="listbox" aria-label="Results">
    {#each items as i, n (i.key)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li id="palette-{n}" role="option" aria-selected={n === at} onclick={() => pick(i)} onpointermove={() => { at = n; }}>
        {#if 'session' in i}
          <Harness of={i.session.harness} />
          <span class="name"><span class="cut">{titleOf(i.session.title)}</span><span class="cut quiet small">{i.session.project ? baseName(i.session.project) : 'No project'}{i.session.lastEventMs ? `, ${moment(i.session.lastEventMs, clock.now)}` : ''}</span></span>
          <Status of={i.session.status} />
        {:else}<Icon name="right" size={12} /><span class="name">{i.name}</span>{/if}
      </li>
    {/each}
  </ul>
  {#if !searching && text.trim() !== '' && found?.sessions.length === 0}<p class="quiet none">No session has “{text.trim()}” in its title, project, prompts, files or commands.</p>{/if}
</Dialog>

<style>
  .search { position: sticky; top: 0; display: flex; align-items: center; gap: 0.7rem; padding: 0 1rem; border-bottom: 1px solid var(--line); background: var(--surface); color: var(--ink-2); }
  input { flex: 1; min-width: 0; padding: 0.95rem 0; border: 0; background: none; color: var(--ink); font-size: 1.0625rem; outline: none; }
  input::placeholder { color: var(--ink-2); opacity: 1; }
  ul { padding: 0.4rem; }
  li { display: flex; align-items: center; gap: 0.75rem; padding: 0.4rem 0.65rem; border-radius: var(--radius); cursor: pointer; }
  li[aria-selected='true'] { background: var(--sunk); }
  .name { display: grid; flex: 1; min-width: 0; }
  .none { padding: 0.25rem 1rem 1rem; }
</style>
