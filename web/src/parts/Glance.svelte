<script lang="ts">
  import type { SessionMarks } from '../../../src/queries/marks.js';
  import type { FileRow, PromptRow, SessionDetail, StepRow } from '../../../src/queries/session.js';
  import Flow from '../flow/Flow.svelte';
  import { sessionUrl } from '../lib/api.js';
  import { baseName, plural, within } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import { harnessName, modelName, sessionHref, stepLine, titleOf } from '../lib/names.js';
  import { aboutSession, resource } from '../lib/resource.svelte.js';
  import { go } from '../lib/router.svelte.js';
  import Numbers from './Numbers.svelte';
  import Problem from './Problem.svelte';
  import Skeleton from './Skeleton.svelte';
  import Status from './Status.svelte';
  let { id }: { id: string } = $props();

  const mine = aboutSession(() => id);
  const detail = resource<SessionDetail>(() => sessionUrl(id), mine);
  const prompts = resource<PromptRow[]>(() => sessionUrl(id, '/prompts'), mine);
  const steps = resource<StepRow[]>(() => sessionUrl(id, '/steps'), mine);
  const marks = resource<SessionMarks>(() => sessionUrl(id, '/marks'), mine);
  const files = resource<FileRow[]>(() => sessionUrl(id, '/files'), mine);

  const s = $derived(detail.data);
  const live = $derived(s?.status?.kind === 'running' || s?.status?.kind === 'permission' || s?.status?.kind === 'input');
  const data = $derived(prompts.data && steps.data && marks.data ? { prompts: prompts.data, steps: steps.data, marks: marks.data } : null);
  const root = $derived(s?.repoRoot ?? s?.cwd ?? null);
  const last = $derived(prompts.data?.at(-1) ?? null);
  const step = $derived(steps.data?.at(-1) ?? null);
  const changed = $derived((files.data ?? []).filter((f) => f.edits > 0));
  const href = $derived(sessionHref(id));
</script>

<section class="panel glance" aria-label="Selected session">
  {#if detail.error}<Problem error={detail.error} retry={detail.reload} />
  {:else if !s || s.id !== id}<Skeleton rows={4} height="1.5rem" />
  {:else}
    <header>
      <div>
        <h2><a {href}>{titleOf(s.title)}</a></h2>
        <p class="quiet small">{[harnessName[s.harness], s.model && modelName(s.model), s.project && baseName(s.project), s.branch].filter(Boolean).join(', ')}</p>
      </div>
      <Status of={s.status} since />
      <a class="button" {href}>Open session</a>
    </header>
    <Numbers of={s} few />
    {#if data}
      <Flow {data} now={live ? clock.now : s.lastEventMs ?? clock.now} {live} {root} compact
        onstep={(o) => go(`${href}?step=${encodeURIComponent(o.key)}`)} onprompt={(p) => go(`${href}?prompt=${p.seq}`)} />
    {:else}<Skeleton rows={4} />{/if}
    <div class="more">
      <div>
        <h3>Last prompt</h3>
        <p class="prompt">{titleOf(last?.firstLine ?? null, 'No prompt recorded')}</p>
        {#if step}{const l = $derived(stepLine(step, root))}<p class="quiet small latest">Last step: {l.verb.toLowerCase()} <span class={{ code: l.code }}>{l.target}</span></p>{/if}
      </div>
      <div>
        <h3>{changed.length === 0 ? 'No files changed' : `${plural(changed.length, 'file')} changed`}</h3>
        <ul>
          {#each changed.slice(0, 5) as f (f.path)}
            <li><a href="{href}?tab=files&file={encodeURIComponent(f.path)}" class="cut">{within(f.path, root)}</a><span class="good">+{f.added}</span><span class="bad">−{f.removed}</span></li>
          {/each}
        </ul>
        {#if changed.length > 5}<a class="small" href="{href}?tab=files">All {changed.length} files</a>{/if}
      </div>
    </div>
  {/if}
</section>

<style>
  .glance { display: grid; gap: 1.25rem; padding: clamp(1rem, 2vw, 1.5rem); }
  header { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
  header > div { flex: 1 1 18rem; min-width: 0; }
  h2 a { text-decoration: none; }
  h2 a:hover { text-decoration: underline; }
  .more { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr)); gap: 1.25rem 3rem; }
  .prompt { max-width: 65ch; margin-top: 0.25rem; overflow-wrap: anywhere; }
  .latest { margin-top: 0.35rem; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
  .code { font-family: var(--mono); }
  ul { margin-top: 0.25rem; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 0.75rem; padding: 0.1rem 0; font-size: 0.875rem; }
  li a { direction: rtl; text-align: left; text-decoration: none; unicode-bidi: plaintext; }
  li a:hover { text-decoration: underline; }
</style>
