<script lang="ts">
  import type { Content, FileChange } from '../../../src/content/session.js';
  import type { FileRow } from '../../../src/queries/session.js';
  import { sessionUrl } from '../lib/api.js';
  import { baseName, clock as time, count, folderOf, plural, within } from '../lib/format.js';
  import { aboutSession, resource } from '../lib/resource.svelte.js';
  import Copy from '../parts/Copy.svelte';
  import Diff from '../parts/Diff.svelte';
  import Icon from '../parts/Icon.svelte';
  import MissingText from '../parts/Missing.svelte';
  import Skeleton from '../parts/Skeleton.svelte';
  let { id, files, root, open, onopen, onstep }: { id: string; files: FileRow[]; root: string | null; open: string | null; onopen: (path: string | null) => void; onstep: (key: string) => void } = $props();

  const changed = $derived(files.filter((f) => f.edits > 0));
  const read = $derived(files.filter((f) => f.edits === 0));
  const most = $derived(Math.max(1, ...changed.map((f) => f.added + f.removed)));
  const diffs = resource<Content<{ changes: FileChange[]; more: number }>>(() => (open === null ? null : sessionUrl(id, `/diff?path=${encodeURIComponent(open)}`)), aboutSession(() => id));
  // The same address path serves every file, so an answer for the last file must not show under this one.
  const shown = $derived(diffs.data?.missing === null && !diffs.loading ? diffs.data : null);
</script>

{#if changed.length === 0}<p class="quiet">No files were changed.</p>
{:else}
  <ul>
    {#each changed as f (f.path)}
      {const name = $derived(within(f.path, root))}
      <li>
        <button type="button" aria-expanded={open === f.path} onclick={() => onopen(open === f.path ? null : f.path)}>
          <span class={['turn', { isOpen: open === f.path }]}><Icon name="right" /></span>
          <span class="path"><b>{baseName(name)}</b> <span class="quiet">{folderOf(name)}</span></span>
          <span class="edits quiet">{plural(f.edits, 'edit')}</span>
          <span class="nums"><span class="good">+{count(f.added)}</span> <span class="bad">−{count(f.removed)}</span></span>
          <span class="bar" aria-hidden="true"><i class="add" style:width="{(f.added / most) * 100}%"></i><i class="del" style:width="{(f.removed / most) * 100}%"></i></span>
        </button>
        {#if open === f.path}
          <div class="body">
            <Copy text={f.path} label="Copy path" />
            {#if diffs.error || (diffs.data && diffs.data.missing !== null)}<MissingText error={diffs.error} why={diffs.data?.missing ?? null} retry={diffs.reload} />
            {:else if !shown}<Skeleton rows={4} />
            {:else}
              {#each shown.changes as c (c.stepKey)}
                <section>
                  <p class="when"><button type="button" class="plain" onclick={() => onstep(c.stepKey)}>{c.atMs === null ? 'Open step' : time(c.atMs)}{c.promptSeq === null ? '' : `, prompt ${c.promptSeq}`}</button></p>
                  <Diff diff={c.diff} />
                </section>
              {/each}
              {#if shown.more > 0}<p class="quiet">{plural(shown.more, 'later change')} not shown.</p>{/if}
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
{/if}
{#if read.length > 0}
  <details open={changed.length === 0}>
    <summary>{plural(read.length, 'file')} only read</summary>
    <ul class="read">{#each read as f (f.path)}<li><button type="button" class="link" onclick={() => onstep(f.lastStepKey)}>{within(f.path, root)}</button>{#if f.reads > 1}<span class="quiet small">{f.reads} times</span>{/if}</li>{/each}</ul>
  </details>
{/if}

<style>
  li + li { border-top: 1px solid var(--line); }
  li > button:first-child:not(.link) { display: grid; grid-template-columns: 1rem minmax(0, 1fr) auto 7rem 6rem; align-items: center; gap: 0.75rem; width: 100%; padding: 0.55rem 0.5rem; border: 0; border-radius: var(--radius); background: none; text-align: left; }
  li > button:first-child:hover { background: var(--hover); }
  .turn { color: var(--ink-2); transition: transform 150ms var(--ease); }
  .turn.isOpen { transform: rotate(90deg); }
  b { font-weight: 600; }
  .path { overflow-wrap: anywhere; }
  .path .quiet { margin-left: 0.35rem; font-size: var(--small); }
  .edits, .nums { font-size: var(--small); white-space: nowrap; text-align: right; }
  .bar { display: flex; gap: 1px; height: 6px; }
  .bar i { min-width: 0; }
  .add { background: var(--good); }
  .del { background: var(--bad); }
  .body { display: grid; gap: 0.75rem; justify-items: start; padding: 0.1rem 0.5rem 1.25rem 2.2rem; }
  .body section { justify-self: stretch; min-width: 0; }
  .when { margin-bottom: 0.2rem; }
  details { margin-top: 1.25rem; }
  summary { padding: 0.3rem 0.5rem; cursor: pointer; font-weight: 550; }
  .read { columns: 26rem; column-gap: 2rem; padding: 0.4rem 0.5rem; }
  .read li { display: flex; align-items: baseline; gap: 0.6rem; border: 0; break-inside: avoid; }
  .link { padding: 0.1rem 0; border: 0; background: none; text-align: left; overflow-wrap: anywhere; font-size: 0.875rem; }
  .link:hover { text-decoration: underline; text-underline-offset: 0.2em; }
  @media (max-width: 40rem) {
    li > button:first-child:not(.link) { grid-template-columns: 1rem minmax(0, 1fr) auto; }
    .edits, .bar { display: none; }
    .body { padding-left: 0.5rem; }
  }
</style>
