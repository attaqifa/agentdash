<script lang="ts">
  import type { Content } from '../../../src/content/session.js';
  import type { StepContent } from '../../../src/content/types.js';
  import type { StepRow } from '../../../src/queries/session.js';
  import { sessionUrl } from '../lib/api.js';
  import { clockSeconds, count, duration, within } from '../lib/format.js';
  import { stepLine } from '../lib/names.js';
  import { aboutSession, resource } from '../lib/resource.svelte.js';
  import Copy from './Copy.svelte';
  import Diff from './Diff.svelte';
  import Icon from './Icon.svelte';
  import MissingText from './Missing.svelte';
  import Output from './Output.svelte';
  import Skeleton from './Skeleton.svelte';
  import Transcript from './Transcript.svelte';
  let { id, step, steps, root, close, move, onpick }: {
    id: string; step: StepRow; steps: Map<string, StepRow>; root: string | null; close: () => void; move: (by: 1 | -1) => void; onpick: (s: StepRow) => void;
  } = $props();

  const content = resource<Content<StepContent>>(() => sessionUrl(id, `/steps/${encodeURIComponent(step.key)}`), (e) => step.endMs === null && aboutSession(() => id)(e));
  const got = $derived(content.data?.missing === null ? content.data : null);
  const l = $derived(stepLine(step, root));
  const children = $derived([...steps.values()].filter((s) => s.parentStepKey === step.key));
  const agent = $derived(step.type === 'subagent' ? children[0]?.agentKey ?? null : null);
  /** The command already stands at the top; other tools show what they were given. */
  const input = $derived(got?.input && got.input.text.trim() !== step.command?.trim() && got.diffs.length === 0 ? got.input : null);
</script>

<aside class="panel" aria-label="Step">
  <header>
    <h2>{l.verb}{#if !l.code}{' '}<span class="target">{l.target}</span>{/if}</h2>
    <span class="tools">
      <button type="button" class="plain" aria-label="Previous step" title="Previous step (←)" onclick={() => move(-1)}><Icon name="left" /></button>
      <button type="button" class="plain" aria-label="Next step" title="Next step (→)" onclick={() => move(1)}><Icon name="right" /></button>
      <button type="button" class="plain" aria-label="Close" title="Close (Esc)" onclick={close}><Icon name="close" /></button>
    </span>
  </header>
  <p class="facts">
    {#if step.startMs !== null}<span>{clockSeconds(step.startMs)}</span>{/if}
    {#if step.startMs !== null && step.endMs !== null}<span>took {duration(step.endMs - step.startMs)}</span>{:else if step.result === null}<span>no result recorded</span>{/if}
    {#if step.result === 'failed'}<span class="bad">failed{step.exitCode !== null ? ` with exit code ${step.exitCode}` : ''}</span>
    {:else if step.isTest && step.result === 'ok'}<span class="good">passed</span>
    {:else if step.exitCode !== null}<span>exit code {step.exitCode}</span>{/if}
    {#if step.linesAdded + step.linesRemoved > 0}<span><span class="good">+{count(step.linesAdded)}</span> <span class="bad">−{count(step.linesRemoved)}</span></span>{/if}
    {#if step.agentKey !== ''}<span>by a subagent</span>{/if}
  </p>
  {#if l.code && step.command}
    <pre class="command">{step.command}</pre>
    <Copy text={step.command} label="Copy command" />
  {:else if step.files.length > 0}
    <p class="files">{#each step.files as f}<Copy text={f.path} label={step.files.length > 1 ? `Copy path of ${within(f.path, root)}` : 'Copy path'} />{/each}</p>
  {/if}

  {#if content.error || (content.data && content.data.missing !== null)}<MissingText error={content.error} why={content.data?.missing ?? null} retry={content.reload} />
  {:else if !got}<Skeleton rows={6} />
  {:else}
    {#each got.diffs as d}<Diff diff={d} name={within(d.path, root)} />{/each}
    {#if input}<section><h3>Input</h3><Output of={input} /></section>{/if}
    {#if agent}
      <section><h3>What the subagent did</h3>{#key agent}<Transcript {id} at={{ agent }} {steps} {root} {onpick} follow={step.endMs === null} />{/key}</section>
    {:else if got.output && got.output.text !== '' && (got.diffs.length === 0 || step.result === 'failed')}<section><h3>Output</h3><Output of={got.output} /></section>
    {:else if got.diffs.length === 0}<p class="quiet">{step.endMs === null ? 'No output yet.' : 'It printed nothing.'}</p>{/if}
  {/if}
</aside>

<style>
  aside { display: grid; gap: 0.75rem; align-content: start; justify-items: start; padding: 1rem 1.25rem 1.5rem; min-width: 0; }
  aside > :global(*) { max-width: 100%; min-width: 0; }
  aside > :global(figure), section { justify-self: stretch; min-width: 0; }
  header { display: flex; align-items: flex-start; justify-content: space-between; justify-self: stretch; gap: 1rem; }
  h2 { font-size: 1rem; overflow-wrap: anywhere; }
  .target { font-weight: 500; }
  .tools { display: flex; flex: none; gap: 0.5rem; }
  .tools button { margin: 0; padding: 0.3rem; }
  .facts { display: flex; flex-wrap: wrap; gap: 0 1rem; color: var(--ink-2); font-size: var(--small); }
  .command { justify-self: stretch; padding: 0.6rem 0.8rem; border-radius: var(--radius); background: var(--sunk); font-size: 0.8125rem; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 14lh; overflow-y: auto; }
  .files { display: flex; flex-wrap: wrap; gap: 0.2rem 1rem; }
  section h3 { margin: 0.35rem 0 0.4rem; }
</style>
