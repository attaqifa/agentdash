<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  let { label, close, top = false, children }: { label: string; close: () => void; top?: boolean; children: Snippet } = $props();
  let box: HTMLDialogElement;
  onMount(() => { box.showModal(); });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={box} aria-label={label} class={{ top }} onclose={close} onclick={(e) => { if (e.target === box) box.close(); }}>
  {@render children()}
</dialog>

<style>
  dialog {
    width: min(38rem, calc(100vw - 2rem)); max-height: 76vh; padding: 0; border: 0; border-radius: 8px; overflow: auto;
    background: var(--surface); color: var(--ink); box-shadow: var(--lift);
  }
  .top { margin-top: 12vh; }
  dialog::backdrop { background: light-dark(rgb(20 37 42 / 0.35), rgb(0 0 0 / 0.6)); }
</style>
