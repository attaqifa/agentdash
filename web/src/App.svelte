<script lang="ts">
  import { onMount } from 'svelte';
  import type { NowView } from '../../src/queries/now.js';
  import { live, startLive } from './lib/live.svelte.js';
  import { anySession, resource } from './lib/resource.svelte.js';
  import { router, startRouter } from './lib/router.svelte.js';
  import { busyKeys } from './lib/keys.js';
  import { go } from './lib/router.svelte.js';
  import { plural } from './lib/format.js';
  import { lamp, levelOf } from './lib/needs.js';
  import Icon from './parts/Icon.svelte';
  import Palette from './parts/Palette.svelte';
  import Shortcuts from './parts/Shortcuts.svelte';
  import Now from './screens/Now.svelte';
  import Session from './screens/Session.svelte';
  import Sessions from './screens/Sessions.svelte';
  import Settings from './screens/Settings.svelte';

  onMount(() => {
    const stops = [startLive(), startRouter()];
    return () => { for (const stop of stops) stop(); };
  });

  const now = resource<NowView>(() => '/api/now', (e) => anySession(e) || e.kind === 'quota');
  const waiting = $derived((now.data?.needsYou ?? []).filter((n) => levelOf(n) === 'stop'));
  const working = $derived((now.data?.active ?? []).filter((s) => s.status?.kind === 'running').length);

  const page = $derived.by(() => {
    if (router.path === '/') return 'now';
    if (router.path === '/sessions') return 'sessions';
    if (router.path === '/settings') return 'settings';
    return router.path.startsWith('/sessions/') ? 'session' : 'none';
  });
  const sessionId = $derived.by(() => {
    try { return decodeURIComponent(router.path.slice('/sessions/'.length)); } catch { return ''; }
  });

  let palette = $state(false);
  let help = $state(false);

  // The tab says it too, because the dashboard is usually behind another window.
  const signal = $derived(waiting.length > 0 ? 'stop' : working > 0 ? 'work' : 'clear');
  $effect(() => { document.querySelector('link[rel="icon"]')!.setAttribute('href', lamp(signal)); });
  let title = $state('');
  $effect(() => {
    document.title = [waiting.length > 0 ? `(${waiting.length}) Waiting for you` : '', title, 'agentdash'].filter(Boolean).join(' · ');
  });

  function key(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      palette = !palette;
      return;
    }
    if (busyKeys(e)) return;
    if (e.key === '?') help = true;
    else if (e.key === '/' && page !== 'sessions') { e.preventDefault(); palette = true; }
    else if (e.key === '1') go('/');
    else if (e.key === '2') go('/sessions');
    else if (e.key === '3') go('/settings');
  }
</script>

<svelte:window onkeydown={key} />

<a class="skip" href="#main" onclick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
<header>
  <a class="brand" href="/" aria-label="agentdash, now">
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M2 14.5h16M2 14.5h4.5l6-8H18" /><circle class={signal} cx="6.2" cy="5.8" r="3.3" /></svg>
    <span>agentdash</span>
  </a>
  <nav aria-label="Main">
    <a href="/" aria-current={page === 'now' ? 'page' : undefined}>Now</a>
    <a href="/sessions" aria-current={page === 'sessions' ? 'page' : page === 'session' ? 'true' : undefined}>Sessions</a>
    <a href="/settings" aria-current={page === 'settings' ? 'page' : undefined}>Settings</a>
  </nav>
  {#if waiting.length > 0 && page !== 'now'}<a class="waiting" href="/">{plural(waiting.length, 'session')} {waiting.length === 1 ? 'is' : 'are'} waiting for you</a>{/if}
  <span class="right">
    {#if !live.connected}<span class="offline" role="status"><Icon name="alert" />No connection to agentdash. Trying again.</span>{/if}
    <button type="button" class="find" onclick={() => { palette = true; }}><Icon name="search" /><span>Find a session</span><kbd>Ctrl K</kbd></button>
  </span>
</header>

<main id="main" tabindex="-1">
  {#if page === 'now'}<Now now={now.data} error={now.error} retry={now.reload} bind:title />
  {:else if page === 'sessions'}<Sessions bind:title />
  {:else if page === 'settings'}<Settings bind:title />
  {:else if page === 'session'}{#key sessionId}<Session id={sessionId} bind:title />{/key}
  {:else}<h1>There is no page here</h1><p><a href="/">Go to Now</a></p>{/if}
</main>

{#if palette}<Palette recent={[...(now.data?.active ?? []), ...(now.data?.recent ?? [])]} close={() => { palette = false; }} help={() => { palette = false; help = true; }} />{/if}
{#if help}<Shortcuts close={() => { help = false; }} />{/if}

<style>
  header {
    display: flex; align-items: center; gap: 0.5rem 1.5rem; flex-wrap: wrap; max-width: 90rem; margin: 0 auto; padding: 0.75rem clamp(1rem, 3vw, 2rem);
  }
  .brand { display: inline-flex; align-items: center; gap: 0.5rem; font-weight: 700; text-decoration: none; letter-spacing: -0.01em; }
  .brand svg { fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
  .brand circle { fill: var(--page); transition: fill 250ms; }
  .brand circle.stop { fill: var(--signal); }
  .brand circle.work { fill: var(--ink); }
  nav { display: flex; gap: 0.25rem; }
  nav a { padding: 0.3rem 0.7rem; border-radius: var(--radius); text-decoration: none; color: var(--ink-2); font-weight: 500; }
  nav a:hover { color: var(--ink); background: var(--hover); }
  nav a[aria-current] { color: var(--ink); background: var(--surface); }
  .waiting { padding: 0.25rem 0.75rem; border-radius: var(--radius); background: var(--signal); color: var(--on-signal); font-weight: 600; text-decoration: none; }
  .waiting:hover { text-decoration: underline; }
  .right { display: flex; align-items: center; gap: 1rem; margin-left: auto; }
  .offline { display: inline-flex; align-items: center; gap: 0.4rem; color: var(--bad); font-size: var(--small); }
  .find {
    display: inline-flex; align-items: center; gap: 0.5rem; min-height: 2.125rem; padding: 0 0.5rem 0 0.65rem; border: 1px solid var(--quiet); border-radius: var(--radius);
    background: transparent; color: var(--ink-2); font-size: var(--small); transition: border-color 150ms;
  }
  .find:hover { border-color: var(--mark); color: var(--ink); }
  kbd { padding: 0 0.3rem; border-radius: 3px; background: var(--sunk); }
  main { max-width: 90rem; margin: 0 auto; padding: 0.25rem clamp(1rem, 3vw, 2rem) 4rem; outline: none; }
  .skip { position: fixed; z-index: 20; top: 0.5rem; left: 0.5rem; padding: 0.4rem 0.8rem; background: var(--ink); color: var(--surface); transform: translateY(-200%); }
  .skip:focus { transform: none; }
  @media (max-width: 40rem) {
    .find span, .find kbd { display: none; }
    .find { padding: 0 0.6rem; }
    .brand span { display: none; }
    header { gap: 0.5rem 0.75rem; }
  }
</style>
