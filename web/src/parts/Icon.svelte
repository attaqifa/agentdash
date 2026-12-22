<script lang="ts" module>
  /** Drawn on a 16 pixel grid with one 1.5 pixel stroke. */
  const PATHS = {
    search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3l3.2 3.2',
    play: 'M5 3.2v9.6l7.6-4.8Z',
    pause: 'M5.5 3.5v9M10.5 3.5v9',
    copy: 'M5.5 5.5v-3h8v8h-3M2.5 5.5h8v8h-8Z',
    check: 'm3 8.5 3.2 3.2L13 5',
    close: 'm4 4 8 8M12 4l-8 8',
    down: 'm4 6.2 4 4 4-4',
    right: 'm6.2 4 4 4-4 4',
    left: 'm9.8 4-4 4 4 4',
    read: 'M3 2.5h6.5L13 6v7.5H3ZM5.5 7h3M5.5 10h5',
    edit: 'm3 13 .6-3L10.8 2.8l2.4 2.4L6 12.4ZM9.2 4.4l2.4 2.4',
    run: 'm3 4.5 3.5 3.5L3 11.5M8.5 12h4.5',
    other: 'M8 2.5v3M8 10.5v3M2.5 8h3M10.5 8h3M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z',
    agent: 'M4 2.5v11M4 6.5c0 2.5 1.8 3 4 3h1.5M11.5 11.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
    folder: 'M2.5 12.5v-9h4l1.5 2h5.5v7Z',
    plus: 'M8 3.5v9M3.5 8h9',
    minus: 'M3.5 8h9',
    alert: 'M8 5.5v3.7M8 11.4v.1M8 2 1.8 13h12.4Z',
    reload: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 16 }: { name: IconName; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>

<style>
  svg { flex: none; display: block; }
</style>
