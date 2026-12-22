<script lang="ts">
  import type { PromptRow, SessionDetail, StepRow } from '../../../src/queries/session.js';
  import { sessionUrl } from '../lib/api.js';
  import { ago, baseName, duration, percent } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import { harnessName, modelName, sessionHref, titleOf } from '../lib/names.js';
  import { aboutSession, resource } from '../lib/resource.svelte.js';
  import { go } from '../lib/router.svelte.js';
  import LiveMap from '../map/LiveMap.svelte';
  import Problem from './Problem.svelte';
  import Skeleton from './Skeleton.svelte';
  import Status from './Status.svelte';
  import StepLine from './StepLine.svelte';
  let { id }: { id: string } = $props();

  const mine = aboutSession(() => id);
  const detail = resource<SessionDetail>(() => sessionUrl(id), mine);
  const prompts = resource<PromptRow[]>(() => sessionUrl(id, '/prompts'), mine);
  const steps = resource<StepRow[]>(() => sessionUrl(id, '/steps'), mine);
  const s = $derived(detail.data);
  const kind = $derived(s?.status?.kind);
  const root = $derived(s?.repoRoot ?? s?.cwd ?? null);
  const href = $derived(sessionHref(id));
  const ask = $derived(prompts.data?.at(-1) ?? null);
  const latest = $derived((steps.data ?? []).filter((o) => o.startMs !== null).slice(-5).reverse());
  const broken = $derived(detail.error ?? steps.error);
  const open = (o: StepRow) => go(`${href}?step=${encodeURIComponent(o.key)}`);
</script>

{#if broken}<Problem error={broken} retry={() => { detail.reload(); steps.reload(); }} />
{:else if !s || !steps.data}<Skeleton rows={8} height="2.25rem" />
{:else}
  <header>
    <div>
      <h2><a {href}>{titleOf(s.title)}</a></h2>
      <p class="quiet">{[harnessName[s.harness], s.model && modelName(s.model), s.project && baseName(s.project), s.branch].filter(Boolean).join(', ')}</p>
    </div>
    <Status of={s.status} since />
    <a class="button" {href}>Open session</a>
  </header>
  <LiveMap steps={steps.data} {root} project={s.project ? baseName(s.project) : 'No project'} harness={s.harness}
    mood={kind === 'running' ? 'work' : kind === 'permission' || kind === 'input' ? 'wait' : 'rest'} asks={kind === 'permission' ? s.status?.detail ?? null : null} onstep={open} />
  <div class="more">
    <div>
      <h3>You asked</h3>
      <p class="ask">{titleOf(ask?.firstLine ?? null, 'No prompt recorded')}</p>
      <dl>
        <div><dt>Active</dt><dd>{duration(s.activeMs)}</dd></div>
        <div><dt>Lines</dt><dd><span class="good">+{s.linesAdded}</span> <span class="bad">−{s.linesRemoved}</span></dd></div>
        <div><dt>Tests</dt><dd>{s.testsRun}{#if s.testsFailed > 0}<span class="also bad small">{s.testsFailed} failed</span>{/if}</dd></div>
        {#if s.contextFill !== null}<div><dt>Context</dt><dd>{percent(s.contextFill)}</dd></div>{/if}
      </dl>
    </div>
    <div>
      <h3>Latest steps</h3>
      <ol>{#each latest as o (o.key)}<li><StepLine step={o} {root} onpick={open} /><span class="quiet small">{ago(Math.max(0, clock.now - o.startMs!))}</span></li>{/each}</ol>
    </div>
  </div>
{/if}

<style>
  header { display: flex; align-items: center; flex-wrap: wrap; gap: 0.75rem 1rem; margin-bottom: 0.75rem; }
  header > div { flex: 1 1 18rem; min-width: 0; }
  h2 { font-size: 1.375rem; }
  h2 a { text-decoration: none; }
  h2 a:hover { text-decoration: underline; }
  .more { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr)); gap: 1.25rem 2.5rem; margin-top: 1.25rem; padding-top: 1.25rem; border-top: 1px solid var(--line); }
  .ask { margin-top: 0.3rem; font-size: 1.0625rem; overflow-wrap: anywhere; }
  dl { display: flex; flex-wrap: wrap; gap: 0.5rem 1.75rem; margin-top: 1rem; }
  dt { color: var(--ink-2); font-size: var(--small); }
  dd { font-size: 1.125rem; font-weight: 650; }
  .also { margin-left: 0.4rem; font-weight: 500; }
  ol { margin: 0.2rem 0 0 -0.5rem; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0.5rem; }
</style>
