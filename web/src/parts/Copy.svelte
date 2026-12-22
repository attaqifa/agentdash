<script lang="ts">
  import Icon from './Icon.svelte';
  let { text, label, done = 'Copied', look = 'plain', short = false }: { text: string; label: string; done?: string; look?: string; short?: boolean } = $props();
  let state = $state<'ready' | 'done' | 'failed'>('ready');
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy(e: MouseEvent) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      state = 'done';
    } catch {
      state = 'failed';
    }
    clearTimeout(timer);
    timer = setTimeout(() => { state = 'ready'; }, 1800);
  }
  const says = $derived(state === 'done' ? done : state === 'failed' ? 'Copying was blocked' : label);
</script>

<button type="button" class={look} onclick={copy} title={short ? label : text} aria-label={short ? label : undefined}>
  <Icon name={state === 'done' ? 'check' : 'copy'} />{#if !short}<span aria-live="polite">{says}</span>{/if}
</button>
