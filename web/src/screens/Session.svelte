<script lang="ts">
  import { tick } from 'svelte';
  import type { SessionMarks } from '../../../src/queries/marks.js';
  import type { FileRow, PromptRow, SessionDetail, StepRow } from '../../../src/queries/session.js';
  import Flow from '../flow/Flow.svelte';
  import { numbersAt } from '../flow/model.js';
  import { post, sessionUrl } from '../lib/api.js';
  import { baseName, clock as time, clockSeconds, dayName, dayStart } from '../lib/format.js';
  import { busyKeys } from '../lib/keys.js';
  import { clock } from '../lib/live.svelte.js';
  import { harnessName, lastTurnName, modelName, placeName, resumeCommand, stepLine, titleOf } from '../lib/names.js';
  import { aboutSession, resource } from '../lib/resource.svelte.js';
  import { router, setQuery } from '../lib/router.svelte.js';
  import Copy from '../parts/Copy.svelte';
  import Harness from '../parts/Harness.svelte';
  import Icon from '../parts/Icon.svelte';
  import Inspector from '../parts/Inspector.svelte';
  import Numbers from '../parts/Numbers.svelte';
  import Problem from '../parts/Problem.svelte';
  import Skeleton from '../parts/Skeleton.svelte';
  import Status from '../parts/Status.svelte';
  import AllNumbers from '../session/AllNumbers.svelte';
  import Commands from '../session/Commands.svelte';
  import Files from '../session/Files.svelte';
  import LiveMap from '../map/LiveMap.svelte';
  import Prompts from '../session/Prompts.svelte';
  import { Replay, SPEEDS } from '../session/Replay.svelte.js';
  let { id, title = $bindable() }: { id: string; title?: string } = $props();

  const mine = aboutSession(() => id);
  const detail = resource<SessionDetail>(() => sessionUrl(id), mine);
  const prompts = resource<PromptRow[]>(() => sessionUrl(id, '/prompts'), mine);
  const steps = resource<StepRow[]>(() => sessionUrl(id, '/steps'), mine);
  const marks = resource<SessionMarks>(() => sessionUrl(id, '/marks'), mine);
  const files = resource<FileRow[]>(() => sessionUrl(id, '/files'), mine);

  const s = $derived(detail.data);
  $effect(() => { title = s ? titleOf(s.title) : ''; });
  // Looking at it is what makes it seen, also when more happens while it is open.
  const fresh = $derived(s?.unseen === true ? s.lastEventMs : null);
  $effect(() => { if (fresh !== null && document.visibilityState === 'visible') void post('/api/seen', { sessionId: id }).catch(() => {}); });

  const live = $derived(s?.status?.kind === 'running' || s?.status?.kind === 'permission' || s?.status?.kind === 'input');
  const end = $derived(live ? clock.now : s?.lastEventMs ?? clock.now);
  const data = $derived(prompts.data && steps.data && marks.data ? { prompts: prompts.data, steps: steps.data, marks: marks.data } : null);
  const broken = $derived(prompts.error ?? steps.error ?? marks.error ?? files.error);
  const root = $derived(s?.repoRoot ?? s?.cwd ?? null);
  const timed = $derived((steps.data ?? []).filter((o) => o.startMs !== null));
  const byKey = $derived(new Map((steps.data ?? []).map((o) => [o.key, o])));
  const when = $derived.by(() => {
    if (!s || s.startMs === null) return '';
    const from = `${dayName(s.startMs, clock.now)} ${time(s.startMs)}`;
    if (live || s.lastEventMs === null || s.lastEventMs - s.startMs < 60_000) return from;
    const sameDay = dayStart(s.startMs) === dayStart(s.lastEventMs);
    return `${from} to ${sameDay ? '' : `${dayName(s.lastEventMs, clock.now)} `}${time(s.lastEventMs)}`;
  });

  const replay = new Replay(() => data, () => end);
  // At the end the session's own numbers stand: its active time also counts log lines that are no step.
  const then = $derived(replay.at !== null && replay.at < replay.to && data ? numbersAt(data, replay.at) : null);
  /** The step the replay is at, so it can be read along. */
  const passing = $derived(replay.at === null ? null : timed.findLast((o) => o.startMs! <= replay.at!) ?? null);

  const query = $derived(new URLSearchParams(router.query));
  const TABS = [['prompts', 'Prompts'], ['files', 'Files'], ['commands', 'Commands'], ['numbers', 'Numbers']] as const;
  type Tab = (typeof TABS)[number][0];
  const tab = $derived<Tab>(TABS.find(([t]) => t === query.get('tab'))?.[0] ?? 'prompts');
  const chosen = $derived(byKey.get(query.get('step') ?? '') ?? null);
  const setTab = (t: Tab) => setQuery({ tab: t === 'prompts' ? null : t });
  const pick = (key: string | null) => setQuery({ step: key });

  let zoom = $state(1);
  let open = $state.raw<ReadonlySet<number> | null>(null);
  const lastSeq = $derived(prompts.data?.at(-1)?.seq ?? null);
  /** Without a choice, the newest prompt is open: it ends with what the agent said last. */
  const opened = $derived<ReadonlySet<number>>(open ?? new Set(lastSeq === null ? [] : [lastSeq]));
  function toggle(seq: number) {
    const next = new Set(opened);
    if (!next.delete(seq)) next.add(seq);
    open = next;
  }
  async function showPrompt(seq: number) {
    setQuery({ tab: null, prompt: null });
    open = new Set([...opened, seq]);
    await tick();
    document.getElementById(`prompt-${seq}`)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  const asked = $derived(query.has('prompt') ? Number(query.get('prompt')) : null);
  $effect(() => { if (asked !== null && data && files.data) void showPrompt(asked); });

  function move(by: 1 | -1) {
    if (timed.length === 0) return;
    const at = chosen ? timed.findIndex((o) => o.key === chosen.key) : passing ? timed.indexOf(passing) : by === 1 ? -1 : timed.length;
    const next = timed[Math.max(0, Math.min(timed.length - 1, at + by))]!;
    pick(next.key);
    if (replay.at !== null) replay.seek(next.endMs ?? next.startMs!);
  }
  function key(e: KeyboardEvent) {
    if (busyKeys(e)) return;
    const on = e.target as HTMLElement;
    const arrow = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (arrow !== 0) {
      if (on.matches?.('input, [role="tab"]')) return;
      e.preventDefault();
      move(arrow);
    } else if (e.key === ' ') {
      if (!data || on.closest?.('button, a, summary')) return;
      e.preventDefault();
      replay.toggle();
    } else if (e.key === 'Escape') {
      if (chosen) pick(null); else replay.leave();
    } else if ((e.key === 'j' || e.key === 'k') && tab === 'prompts') {
      const near = (prompts.data ?? []).map((p) => document.getElementById(`prompt-${p.seq}`)).filter((el) => el !== null);
      const next = e.key === 'j' ? near.find((el) => el.getBoundingClientRect().top > 24) : near.findLast((el) => el.getBoundingClientRect().top < 8);
      next?.scrollIntoView({ block: 'start' });
      next?.querySelector('button')?.focus({ preventScroll: true });
    }
  }
  function tabKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const at = TABS.findIndex(([t]) => t === tab);
    const next = TABS[(at + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]![0];
    e.preventDefault();
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  }
  const badge = $derived<Partial<Record<Tab, number>>>({
    prompts: prompts.data?.length ?? 0,
    files: files.data?.filter((f) => f.edits > 0).length ?? 0,
    commands: steps.data?.filter((o) => o.command !== null && o.type === 'command').length ?? 0,
  });
</script>

<svelte:window onkeydown={key} />

{#if detail.error?.status === 404}
  <h1>This session is not here</h1>
  <p class="gone">agentdash has not read a session with this address. It may belong to another computer. <a href="/sessions">All sessions</a></p>
{:else if detail.error && !s}<Problem error={detail.error} retry={detail.reload} />
{:else if !s}<div class="panel top"><Skeleton rows={6} height="1.5rem" /></div>
{:else}
  <header>
    <div class="name">
      <h1>{titleOf(s.title)}</h1>
      <p class="facts">
        <Harness of={s.harness} label />
        {#if s.model}<span>{modelName(s.model)}</span>{/if}
        <span title={s.project ?? undefined}>{s.project ? baseName(s.project) : 'No project'}{s.branch ? `, ${s.branch}` : ''}</span>
        {#if when}<span>{when}</span>{/if}
        {#if placeName(s.runsIn)}<span>{placeName(s.runsIn)}</span>{/if}
      </p>
    </div>
    {#if s.status}<Status of={s.status} since />{:else}<span class="quiet small">{lastTurnName(s.lastTurn)}</span>{/if}
    <div class="actions">
      <Copy look="button" text={resumeCommand(s.id)} label="Copy resume command" />
      {#if s.cwd}<Copy look="button" text={s.cwd} label="Copy folder path" />{/if}
    </div>
  </header>
  {#if s.status?.kind === 'permission' && s.status.detail}<p class="asks"><b>{harnessName[s.harness]} wants to run</b> <code>{s.status.detail}</code></p>{/if}
  {#if !s.sourceExists}<p class="quiet note"><Icon name="alert" />{harnessName[s.harness]} deleted this session's log. Its numbers and flow stay here, but the transcript, diffs and output are gone.</p>{/if}

  <section class="panel top" aria-label="Flow">
    <Numbers of={s} at={then} />
    {#if data && data.steps.length + data.prompts.length > 0}
      <LiveMap steps={data.steps} {root} project={s.project ? baseName(s.project) : 'No project'} harness={s.harness} playhead={replay.at}
        mood={s.status?.kind === 'running' ? 'work' : live ? 'wait' : 'rest'} asks={s.status?.kind === 'permission' ? s.status.detail : null} onstep={(o) => pick(o.key)} />
      <div class="replay">
        <button type="button" class="button" onclick={() => replay.toggle()}><Icon name={replay.playing ? 'pause' : 'play'} />{replay.playing ? 'Pause' : replay.at === null ? 'Replay' : 'Play'}</button>
        <input type="range" min="0" max="1000" step="0.5" aria-label="Time in the session" aria-valuetext={replay.at === null ? 'End' : clockSeconds(replay.at)}
          value={replay.at === null ? 1000 : replay.scale.x(replay.at)} oninput={(e) => { replay.playing = false; replay.seek(replay.scale.t(Number(e.currentTarget.value))); }} />
        <select class="field small" aria-label="Replay speed" value={String(replay.speed)} onchange={(e) => replay.setSpeed(Number(e.currentTarget.value))}>
          {#each SPEEDS as [v, name]}<option value={String(v)}>{name}</option>{/each}
        </select>
        <span class="zoom" role="group" aria-label="Zoom">
          <button type="button" class="button small" aria-label="Zoom out" title="Zoom out" disabled={zoom === 1} onclick={() => { zoom /= 2; }}><Icon name="minus" /></button>
          <button type="button" class="button small" aria-label="Zoom in" title="Zoom in" disabled={zoom === 16} onclick={() => { zoom *= 2; }}><Icon name="plus" /></button>
        </span>
      </div>
      {#if replay.at !== null}
        <p class="along">
          <b>{clockSeconds(replay.at)}</b>
          {#if passing}
            {const l = $derived(stepLine(passing, root))}
            <button type="button" class="plain" onclick={() => pick(passing.key)}><span class="cut">{l.verb} <span class={{ mono: l.code }}>{l.target}</span></span></button>
          {:else}<span class="quiet">Before the first step</span>{/if}
          <button type="button" class="plain leave" onclick={() => replay.leave()}><Icon name="close" />Leave the replay</button>
        </p>
      {/if}
      <Flow {data} now={end} {live} {root} {zoom} playhead={replay.at} selected={chosen?.key ?? null} onstep={(o) => pick(o.key)} onprompt={(p) => void showPrompt(p.seq)} />
    {:else if data}<p class="quiet">This session has no steps.</p>
    {:else if broken}<Problem error={broken} retry={() => { prompts.reload(); steps.reload(); marks.reload(); files.reload(); }} />
    {:else}<Skeleton rows={5} />{/if}
  </section>

  <div class={['below', { split: chosen !== null }]}>
    <section class="panel tabs" aria-label="Details">
      <div role="tablist" aria-label="Details" tabindex="-1" onkeydown={tabKey}>
        {#each TABS as [t, name]}
          <button type="button" role="tab" id="tab-{t}" aria-selected={tab === t} aria-controls="tab-body" tabindex={tab === t ? 0 : -1} onclick={() => setTab(t)}>{name}{#if badge[t]}<span class="quiet">{badge[t]}</span>{/if}</button>
        {/each}
      </div>
      <div id="tab-body" role="tabpanel" aria-labelledby="tab-{tab}">
        {#if tab === 'numbers'}<AllNumbers of={s} />
        {:else if !data || !files.data}{#if !broken}<Skeleton rows={5} />{/if}
        {:else if tab === 'prompts'}<Prompts {id} prompts={data.prompts} steps={byKey} {root} {live} open={opened} playhead={replay.at} selected={chosen?.key ?? null} ontoggle={toggle} onpick={(o) => pick(o.key)} />
        {:else if tab === 'files'}<Files {id} files={files.data} {root} open={query.get('file')} onopen={(path) => setQuery({ file: path })} onstep={pick} />
        {:else}<Commands steps={data.steps} selected={chosen?.key ?? null} onpick={(o) => pick(o.key)} />{/if}
      </div>
    </section>
    {#if chosen}<div class="side"><Inspector {id} step={chosen} steps={byKey} {root} close={() => pick(null)} {move} onpick={(o) => pick(o.key)} /></div>{/if}
  </div>
{/if}

<style>
  header { display: flex; align-items: center; flex-wrap: wrap; gap: 0.75rem 1.25rem; padding: 0.75rem 0 1rem; }
  .name { flex: 1 1 26rem; min-width: 0; }
  h1 { overflow-wrap: anywhere; }
  .facts { display: flex; flex-wrap: wrap; gap: 0 1.1rem; margin-top: 0.3rem; color: var(--ink-2); }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .asks { margin-bottom: 1rem; padding: 0.7rem 1rem; border-radius: 12px; background: var(--signal); color: var(--on-signal); overflow-wrap: anywhere; }
  .asks code { margin-left: 0.4rem; }
  .note { display: flex; align-items: center; gap: 0.6rem; margin-bottom: 1rem; }
  .gone { margin-top: 0.5rem; }
  .top { display: grid; gap: 1.25rem; padding: clamp(1rem, 2vw, 1.5rem); }
  .top > :global(*) { min-width: 0; }
  .replay { display: flex; align-items: center; gap: 0.75rem; }
  .replay > .button { min-width: 6.4rem; justify-content: center; }
  .replay input { flex: 1; min-width: 6rem; height: 1.5rem; }
  .zoom { display: flex; gap: 0.25rem; }
  .along { display: flex; align-items: center; gap: 0.75rem; min-height: 1.9rem; margin-top: -0.6rem; }
  .along b { flex: none; font-weight: 600; }
  .along .plain { min-width: 0; margin: 0; color: var(--ink); font-size: 0.875rem; }
  .along .leave { flex: none; margin-left: auto; color: var(--ink-2); }
  .mono { font-family: var(--mono); font-size: 0.8125rem; }
  .below { display: grid; gap: 1rem; align-items: start; margin-top: 1rem; }
  .split { grid-template-columns: minmax(0, 1fr) minmax(0, 0.85fr); }
  .side { position: sticky; top: 1rem; max-height: calc(100vh - 2rem); overflow-y: auto; border-radius: 6px; scrollbar-width: thin; }
  .tabs { min-width: 0; }
  [role='tablist'] { display: flex; gap: 0.25rem; padding: 0.5rem 0.75rem 0; border-bottom: 1px solid var(--line); overflow-x: auto; outline: none; scrollbar-width: none; }
  [role='tab'] { display: inline-flex; flex: none; gap: 0.4rem; padding: 0.5rem 0.7rem; border: 0; border-bottom: 2px solid transparent; background: none; color: var(--ink-2); font-weight: 500; }
  [role='tab']:hover { color: var(--ink); }
  [role='tab'][aria-selected='true'] { border-color: var(--ink); color: var(--ink); }
  [role='tab'] .quiet { font-weight: 400; }
  [role='tab']:focus-visible { outline-offset: -2px; }
  #tab-body { padding: 0.75rem; }
  @media (max-width: 64rem) {
    .split { grid-template-columns: minmax(0, 1fr); }
    .split .side { position: fixed; z-index: 8; inset: auto 0 0 0; max-height: 72vh; border-radius: 8px 8px 0 0; box-shadow: var(--lift); }
  }
  @media (max-width: 40rem) {
    .replay { flex-wrap: wrap; }
    .replay input { order: 1; flex-basis: 100%; }
  }
</style>
