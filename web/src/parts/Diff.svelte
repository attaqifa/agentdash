<script lang="ts">
  import type { FileDiff } from '../../../src/content/types.js';
  import { count } from '../lib/format.js';
  import Copy from './Copy.svelte';
  let { diff, name = null }: { diff: FileDiff; name?: string | null } = $props();

  /** Lines with the numbers they have in the old and the new file. */
  const hunks = $derived(diff.hunks.map((h) => {
    let a = h.oldStart;
    let b = h.newStart;
    return h.lines.map((text) => {
      const sign = text[0] === '+' ? '+' : text[0] === '-' ? '-' : ' ';
      return { sign, text: text.slice(1), old: sign === '+' ? null : a++, now: sign === '-' ? null : b++ };
    });
  }));
  const asText = $derived(diff.hunks.map((h) => h.lines.join('\n')).join('\n'));
  const digits = $derived(String(Math.max(1, ...hunks.flat().map((l) => l.now ?? l.old ?? 0))).length);
</script>

<figure>
  {#if name !== null}
    <figcaption>
      <span class="name">{name}{#if diff.movedTo}<span class="quiet"> moved to {diff.movedTo}</span>{/if}</span>
      {#if asText}<Copy text={asText} label="Copy diff" />{/if}
    </figcaption>
  {/if}
  {#if diff.hunks.length === 0}
    <p class="quiet none">{diff.op === 'delete' ? 'The file was deleted.' : 'The log does not hold the changed lines.'}</p>
  {:else}
    <div class="lines" style:--digits="{digits}ch">
      <table>
        <tbody>
          {#each hunks as lines, i}
            {#if i > 0}<tr class="skip"><td colspan="3"></td></tr>{/if}
            {#each lines as l}
              <tr class={{ added: l.sign === '+', removed: l.sign === '-' }}>
                <td class="n">{l.now ?? l.old}</td><td class="sign">{l.sign === '-' ? '−' : l.sign}</td><td class="text">{l.text || ' '}</td>
              </tr>
            {/each}
          {/each}
        </tbody>
      </table>
    </div>
    {#if diff.cut > 0}<p class="quiet small none">{count(diff.cut)} more lines are not shown.</p>{/if}
  {/if}
</figure>

<style>
  figcaption { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.35rem 0; }
  .name { overflow-wrap: anywhere; font-family: var(--mono); font-size: var(--small); font-weight: 600; }
  .lines { overflow-x: auto; border-radius: var(--radius); background: var(--sunk); }
  table { font-family: var(--mono); font-size: 0.8125rem; line-height: 1.55; }
  td { padding: 0; white-space: pre; vertical-align: top; }
  .n { width: 1px; padding: 0 0.5rem 0 0.7rem; min-width: calc(var(--digits) + 1.2rem); text-align: right; color: var(--ink-2); user-select: none; }
  .sign { width: 1px; padding-right: 0.5rem; user-select: none; }
  .text { padding-right: 1rem; tab-size: 4; }
  .added { background: var(--good-soft); }
  .removed { background: var(--bad-soft); }
  .added .sign { color: var(--good); }
  .removed .sign { color: var(--bad); }
  .skip td { height: 0.75rem; border-block: 1px solid var(--line); background: var(--surface); }
  .none { padding: 0.35rem 0; }
</style>
