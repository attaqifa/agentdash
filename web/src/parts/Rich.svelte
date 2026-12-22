<script lang="ts">
  import { blocks, type Inline } from '../lib/rich.js';
  let { text }: { text: string } = $props();
  const parts = $derived(blocks(text));
</script>

{#snippet line(items: Inline[])}{#each items as i}{#if i.kind === 'code'}<code>{i.text}</code>{:else if i.kind === 'strong'}<strong>{i.text}</strong>{:else if i.kind === 'em'}<em>{i.text}</em>{:else if i.kind === 'link'}<a href={i.href} target="_blank" rel="noreferrer">{i.text}</a>{:else}{i.text}{/if}{/each}{/snippet}

<div class="rich">
  {#each parts as b}
    {#if b.kind === 'code'}<pre>{b.text}</pre>
    {:else if b.kind === 'heading'}<h4>{@render line(b.content)}</h4>
    {:else if b.kind === 'list'}
      <svelte:element this={b.ordered ? 'ol' : 'ul'} class="list">{#each b.items as item}<li>{@render line(item)}</li>{/each}</svelte:element>
    {:else if b.kind === 'table'}
      <div class="scroll"><table><tbody>{#each b.rows as row, i}<tr>{#each row as cell}<svelte:element this={i === 0 ? 'th' : 'td'}>{@render line(cell)}</svelte:element>{/each}</tr>{/each}</tbody></table></div>
    {:else}<p>{#each b.lines as l, i}{#if i > 0}<br />{/if}{@render line(l)}{/each}</p>{/if}
  {/each}
</div>

<style>
  .rich { max-width: 72ch; overflow-wrap: anywhere; }
  .rich > :global(* + *) { margin-top: 0.6rem; }
  h4 { margin: 0; font-size: var(--body); font-weight: 650; }
  .rich > h4:not(:first-child) { margin-top: 1rem; }
  code { padding: 0.08em 0.3em; border-radius: 3px; background: var(--sunk); }
  pre { padding: 0.6rem 0.8rem; overflow-x: auto; border-radius: var(--radius); background: var(--sunk); overflow-wrap: normal; line-height: 1.45; }
  .list { padding-left: 1.3rem; list-style: disc; }
  ol.list { list-style: decimal; }
  .list li + li { margin-top: 0.2rem; }
  .scroll { overflow-x: auto; }
  th, td { padding: 0.3rem 0.9rem 0.3rem 0; border-bottom: 1px solid var(--line); vertical-align: top; }
</style>
