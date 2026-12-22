<script lang="ts">
  import Dialog from './Dialog.svelte';
  let { close }: { close: () => void } = $props();
  const GROUPS: Array<[string, Array<[string[], string]>]> = [
    ['Everywhere', [[['Ctrl K', '/'], 'Find a session'], [['1', '2', '3'], 'Now, Sessions, Settings'], [['?'], 'This list']]],
    ['Now and Sessions', [[['J', 'K'], 'Next and previous session'], [['Enter'], 'Open the session'], [['/'], 'Search, on Sessions']]],
    ['In a session', [[['←', '→'], 'Previous and next step'], [['Space'], 'Play or pause the replay'], [['J', 'K'], 'Next and previous prompt'], [['Esc'], 'Close the step, then leave the replay']]],
  ];
</script>

<Dialog label="Keyboard shortcuts" {close}>
  <div class="body">
    <h2>Keyboard shortcuts</h2>
    {#each GROUPS as [name, keys]}
      <h3>{name}</h3>
      <dl>{#each keys as [k, does]}<div><dt>{#each k as one}<kbd>{one}</kbd>{/each}</dt><dd>{does}</dd></div>{/each}</dl>
    {/each}
    <form method="dialog"><button class="button">Close</button></form>
  </div>
</Dialog>

<style>
  .body { padding: 1.25rem 1.5rem 1.5rem; }
  h3 { margin: 1.1rem 0 0.35rem; }
  dl > div { display: flex; gap: 1rem; padding: 0.2rem 0; }
  dt { display: flex; gap: 0.3rem; width: 8rem; }
  kbd { min-width: 1.6rem; padding: 0.05rem 0.4rem; border-radius: 3px; background: var(--sunk); text-align: center; }
  form { margin-top: 1.25rem; }
</style>
