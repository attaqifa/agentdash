<script lang="ts">
  import { onMount } from 'svelte';
  import type { Missing } from '../../../src/content/session.js';
  import type { TranscriptItem } from '../../../src/content/types.js';
  import type { StepRow } from '../../../src/queries/session.js';
  import { ApiError, get, sessionUrl } from '../lib/api.js';
  import { plural } from '../lib/format.js';
  import { onLive } from '../lib/live.svelte.js';
  import Icon from './Icon.svelte';
  import MissingText from './Missing.svelte';
  import Rich from './Rich.svelte';
  import Skeleton from './Skeleton.svelte';
  import StepLine from './StepLine.svelte';
  let { id, at, steps, root, selected = null, known = null, follow = false, onpick }: {
    id: string; at: { prompt: number } | { agent: string }; steps: Map<string, StepRow>; root: string | null; selected?: string | null;
    /** The prompt text that is already on screen. */ known?: string | null; follow?: boolean; onpick: (s: StepRow) => void;
  } = $props();

  type Page = { missing: null; items: TranscriptItem[]; lastLine: number; more: boolean } | { missing: Missing };
  let items = $state.raw<TranscriptItem[]>([]);
  let last = 0;
  let more = $state(false);
  let why = $state<Missing | null>(null);
  let error = $state.raw<ApiError | null>(null);
  let loaded = $state(false);
  let busy = $state(false);
  let gone = false;
  const query = $derived('prompt' in at ? `prompt=${at.prompt}` : `agent=${encodeURIComponent(at.agent)}`);

  async function load() {
    if (busy) return;
    busy = true;
    try {
      const page = await get<Page>(sessionUrl(id, `/transcript?${query}&after=${last}`));
      if (gone) return;
      error = null;
      if (page.missing !== null) { if (items.length === 0) why = page.missing; }
      else {
        why = null;
        if (page.items.length > 0) items = [...items, ...page.items];
        last = page.lastLine;
        more = page.more;
      }
    } catch (e) {
      if (!gone) error = e as ApiError;
    } finally {
      busy = false;
      loaded = true;
    }
  }
  onMount(() => {
    void load();
    return () => { gone = true; };
  });
  // The newest prompt keeps growing while the agent works.
  $effect(() => (follow ? onLive((e) => { if (!more && (e.kind === 'reconnected' || (e.kind === 'sessions' && e.ids.includes(id)))) void load(); }) : undefined));

  type Row = { kind: 'steps'; key: number; list: StepRow[] } | { kind: 'item'; key: number; item: Exclude<TranscriptItem, { kind: 'step' }> };
  /** Steps in a row read as one block. */
  const rows = $derived.by(() => {
    const out: Row[] = [];
    items.forEach((item, key) => {
      if (item.kind !== 'step') { if (!(item.kind === 'prompt' && item.body.text.trim() === known?.trim() && item.images === 0)) out.push({ kind: 'item', key, item }); return; }
      const step = steps.get(item.stepKey);
      if (!step) return;
      const before = out.at(-1);
      if (before?.kind === 'steps') before.list.push(step);
      else out.push({ kind: 'steps', key, list: [step] });
    });
    return out;
  });
  const FOLD = 14;
  const EDGE = 5;
  let unfolded = $state.raw<Set<number>>(new Set());
</script>

<div class="transcript">
  {#each rows as r (r.key)}
    {#if r.kind === 'steps'}
      {const folded = $derived(r.list.length > FOLD && !unfolded.has(r.key))}
      <div class="steps">
        {#each folded ? r.list.slice(0, EDGE) : r.list as s (s.key)}<StepLine step={s} {root} selected={s.key === selected} {onpick} />{/each}
        {#if folded}
          <button type="button" class="plain fold" onclick={() => { unfolded = new Set([...unfolded, r.key]); }}><Icon name="down" />{plural(r.list.length - EDGE * 2, 'more step')}</button>
          {#each r.list.slice(-EDGE) as s (s.key)}<StepLine step={s} {root} selected={s.key === selected} {onpick} />{/each}
        {/if}
      </div>
    {:else if r.item.kind === 'prompt'}
      <div class="prompt"><Rich text={r.item.body.text} />{#if r.item.images > 0}<p class="quiet small">{plural(r.item.images, 'image')} attached</p>{/if}{#if r.item.body.cut > 0}<p class="quiet small">The rest of this prompt is in the log.</p>{/if}</div>
    {:else if r.item.kind === 'reply'}<Rich text={r.item.body.text} />{#if r.item.body.cut > 0}<p class="quiet small">The rest of this answer is in the log.</p>{/if}
    {:else if r.item.kind === 'thinking'}
      <details><summary>Thinking</summary><div class="quiet"><Rich text={r.item.body.text} /></div></details>
    {:else}<p class="quiet notice">{r.item.what === 'compacted' ? 'The context was compacted here' : 'You interrupted the turn'}</p>{/if}
  {/each}
  {#if error || why}<MissingText {why} {error} retry={() => void load()} />
  {:else if !loaded}<Skeleton rows={3} />
  {:else if more}<button type="button" class="button small" disabled={busy} onclick={() => void load()}>Load more</button>
  {:else if rows.length === 0}<p class="quiet">Nothing followed this prompt.</p>{/if}
</div>

<style>
  .transcript { display: grid; gap: 0.9rem; justify-items: start; min-width: 0; }
  .transcript > :global(*) { min-width: 0; max-width: 100%; }
  .steps { justify-self: stretch; margin: 0 -0.5rem; }
  .fold { margin: 0.1rem 0; padding-left: 0.5rem; }
  .prompt { padding: 0.6rem 0.9rem; border-radius: var(--radius); background: var(--sunk); }
  .notice { font-size: var(--small); }
  details { font-size: 0.875rem; }
  summary { cursor: pointer; color: var(--ink-2); font-size: var(--small); }
  details > div { margin-top: 0.4rem; }
</style>
