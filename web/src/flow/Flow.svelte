<script lang="ts">
  import type { PromptRow, StepRow } from '../../../src/queries/session.js';
  import { clock as timeOf, clockSeconds, count, duration, percent, short } from '../lib/format.js';
  import { stepLine, titleOf, type Track } from '../lib/names.js';
  import { agentLanes, busyTimes, marksOf, waitName, type Look, type Mark, type SessionData } from './model.js';
  import { buildScale, ticks } from './scale.js';

  let { data, now, live = false, root = null, playhead = null, selected = null, zoom = 1, compact = false, onstep, onprompt }: {
    data: SessionData; now: number; live?: boolean; root?: string | null; playhead?: number | null; selected?: string | null; zoom?: number;
    compact?: boolean; onstep?: (s: StepRow) => void; onprompt?: (p: PromptRow) => void;
  } = $props();

  const uid = $props.id();
  const PROMPT_H = 22;
  const ROW_H = 24;
  const AGENT_H = 13;
  const CONTEXT_H = 38;
  const AXIS_H = 22;
  const PAD = 8;
  const TRACKS: Array<[Track, string]> = [['read', 'Read'], ['edit', 'Edit'], ['run', 'Run'], ['other', 'Other']];

  let outer = $state(0);
  let innerWidth = $state(1280);
  let scroller = $state<HTMLElement>();
  const width = $derived(Math.max(40, outer * zoom - PAD * 2));

  const marks = $derived(marksOf(data.steps, now, live));
  const main = $derived(marks.filter((m) => m.step.agentKey === ''));
  const agents = $derived(agentLanes(marks));
  const agentRows = $derived(agents.reduce((n, a) => Math.max(n, a.row + 1), 0));
  const scale = $derived(buildScale(busyTimes(data, marks, now), width));
  const labels = $derived(ticks(scale));

  /** Only the tracks this session used, so a short session is not mostly empty lines. */
  const rows = $derived.by(() => {
    const used = TRACKS.filter(([t]) => t !== 'other' || main.some((m) => m.track === 'other'));
    return used.map(([track, name], i) => ({ track, name, y: PROMPT_H + i * ROW_H }));
  });
  const agentsY = $derived(PROMPT_H + rows.length * ROW_H + 2);
  const contextY = $derived(agentsY + (agentRows > 0 ? agentRows * AGENT_H + 6 : 0));
  const hasContext = $derived(!compact && data.marks.context.length > 1);
  const axisY = $derived(contextY + (hasContext ? CONTEXT_H + 4 : 0));
  const height = $derived(axisY + AXIS_H);

  /** An edit is as tall as its number of changed lines, on a log scale. */
  function tall(m: Mark): number {
    if (m.look === 'failed') return 18;
    if (m.look === 'passed') return 14;
    if (m.look === 'edit') return 5 + Math.min(1, Math.log10(1 + m.step.linesAdded + m.step.linesRemoved) / 2.5) * 13;
    return 9;
  }
  function bar(m: Mark, mid: number, h: number): string {
    const x = scale.x(m.from);
    const w = Math.max(2, scale.x(m.to) - x);
    return `M${x.toFixed(1)} ${(mid - h / 2).toFixed(1)}h${w.toFixed(1)}v${h.toFixed(1)}h${(-w).toFixed(1)}z`;
  }
  const paths = $derived.by(() => {
    const out: Record<Look, string> = { plain: '', edit: '', passed: '', failed: '', running: '' };
    const mid = new Map(rows.map((r) => [r.track, r.y + ROW_H / 2]));
    for (const m of main) out[m.look] += bar(m, mid.get(m.track)!, tall(m));
    for (const a of agents) for (const m of a.marks) out[m.look] += bar(m, agentsY + a.row * AGENT_H + AGENT_H / 2, m.look === 'failed' ? 10 : 6);
    return out;
  });

  const promptMarks = $derived.by(() => {
    let last = -Infinity;
    return data.prompts.filter((p) => p.startMs !== null).map((p) => {
      const x = scale.x(p.startMs!);
      const named = x - last >= 8 + String(p.seq).length * 8;
      if (named) last = x;
      return { p, x, named };
    });
  });

  const contextTop = $derived(data.marks.contextWindow ?? Math.max(1, ...data.marks.context.map((c) => c[1])));
  const contextLine = $derived.by(() => {
    if (!hasContext) return '';
    const y = (tokens: number) => contextY + CONTEXT_H - Math.min(1, tokens / contextTop) * (CONTEXT_H - 3);
    const [first, ...rest] = data.marks.context;
    return `M${scale.x(first![0]).toFixed(1)} ${y(first![1]).toFixed(1)}` + rest.map(([t, c]) => `H${scale.x(t).toFixed(1)}V${y(c).toFixed(1)}`).join('') + `H${width.toFixed(1)}`;
  });

  const waits = $derived(data.marks.waits.map((w) => {
    const x = scale.x(w.from);
    return { w, x, width: Math.max(3, scale.x(w.to ?? now) - x) };
  }));
  const chosen = $derived.by(() => {
    const m = selected === null ? undefined : marks.find((o) => o.step.key === selected);
    if (!m) return null;
    const lane = agents.find((a) => a.key === m.step.agentKey);
    const y = lane ? agentsY + lane.row * AGENT_H : rows.find((r) => r.track === m.track)?.y ?? 0;
    const x = scale.x(m.from);
    return { x: x - 3, y, w: Math.max(2, scale.x(m.to) - x) + 6, h: lane ? AGENT_H : ROW_H };
  });

  type Hit = { x: number; y: number } & ({ mark: Mark } | { prompt: PromptRow } | { wait: (typeof waits)[number]['w'] } | { context: number; at: number } | { fold: number });
  let hit = $state.raw<Hit | null>(null);
  /** Where the drawing starts in the window. The tip is fixed there, so the scrolling box cannot cut it off. */
  let origin = $state.raw({ x: 0, y: 0 });

  /** The nearest mark in the row under the pointer, so a 2 pixel mark is still easy to reach. */
  function find(x: number, y: number): Hit | null {
    const nearest = <T,>(list: T[], away: (v: T) => number, reach = 7): T | null => {
      let best: T | null = null;
      let least = reach;
      for (const v of list) { const d = away(v); if (d < least || (d === 0 && least === 0)) { best = v; least = d; } }
      return best;
    };
    const off = (m: Mark) => Math.max(0, scale.x(m.from) - x, x - Math.max(scale.x(m.from) + 2, scale.x(m.to)));
    if (y < PROMPT_H) {
      const p = nearest(promptMarks, (o) => Math.abs(o.x - x), 12);
      if (p) return { x: p.x, y: PROMPT_H, prompt: p.p };
    }
    const row = rows.find((r) => y >= r.y && y < r.y + ROW_H);
    const mark = row ? nearest(main.filter((m) => m.track === row.track), off)
      : y >= agentsY && y < agentsY + agentRows * AGENT_H ? nearest(agents.filter((a) => a.row === Math.floor((y - agentsY) / AGENT_H)).flatMap((a) => a.marks), off) : null;
    if (mark) return { x: Math.max(scale.x(mark.from), Math.min(x, scale.x(mark.to))), y: row ? row.y + ROW_H : y + 8, mark };
    const wait = waits.find((w) => x >= w.x - 3 && x <= w.x + w.width + 3 && y < contextY);
    if (wait) return { x, y: y + 12, wait: wait.w };
    if (hasContext && y >= contextY && y < axisY) {
      const t = scale.t(x);
      const c = data.marks.context.findLast((o) => o[0] <= t);
      if (c) return { x, y: axisY, context: c[1], at: t };
    }
    const fold = scale.parts.find((p) => p.fold && x >= p.x0 && x <= p.x1);
    return fold ? { x, y: y + 12, fold: fold.to - fold.from } : null;
  }
  function over(e: PointerEvent) {
    const box = (e.currentTarget as Element).getBoundingClientRect();
    origin = { x: box.left + PAD, y: box.top };
    hit = find(e.clientX - origin.x, e.clientY - origin.y);
  }
  function click(e: MouseEvent) {
    const box = (e.currentTarget as Element).getBoundingClientRect();
    const h = find(e.clientX - box.left - PAD, e.clientY - box.top);
    if (h && 'mark' in h) onstep?.(h.mark.step);
    else if (h && 'prompt' in h) onprompt?.(h.prompt);
  }

  const headX = $derived(playhead === null ? null : scale.x(playhead));
  // A zoomed flow scrolls along with the playhead.
  $effect(() => {
    if (headX === null || !scroller || zoom === 1) return;
    const { scrollLeft, clientWidth } = scroller;
    if (headX < scrollLeft + 40 || headX > scrollLeft + clientWidth - 80) scroller.scrollLeft = headX - clientWidth * 0.3;
  });

  const summary = $derived(`${count(data.steps.length)} steps over ${count(data.prompts.length)} prompts, ${count(data.steps.filter((s) => s.result === 'failed').length)} failed. The tabs below list them.`);
</script>

<svelte:window bind:innerWidth onscroll={() => { hit = null; }} />

<div class="flow">
  <div class="names" style:height="{height}px" aria-hidden="true">
    <span style:top="0" style:line-height="{PROMPT_H}px">Prompts</span>
    {#each rows as r}<span style:top="{r.y}px" style:line-height="{ROW_H}px">{r.name}</span>{/each}
    {#if agentRows > 0}<span style:top="{agentsY}px" style:line-height="{Math.max(AGENT_H, agentRows * AGENT_H)}px">Subagents</span>{/if}
    {#if hasContext}<span style:top="{contextY}px" style:line-height="{CONTEXT_H}px">Context</span>{/if}
  </div>
  <div class="scroll" bind:this={scroller} bind:clientWidth={outer} onscroll={() => { hit = null; }}>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
    <svg width={width + PAD * 2} {height} role="img" aria-label={summary} class={{ reach: hit !== null && ('mark' in hit || 'prompt' in hit) }}
      onpointermove={over} onpointerleave={() => { hit = null; }} onclick={click}>
      <defs>
        <pattern id="{uid}-wait" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="stripe" width="3" height="6" /></pattern>
      </defs>
      <g transform="translate({PAD} 0)">
        {#each promptMarks as m}<path class="turn" d="M{m.x.toFixed(1)} {PROMPT_H - 3}V{axisY}" />{/each}
        {#each scale.parts as p}
          {#if p.fold}
            {#if p.x1 - p.x0 >= 8}<path class="fold" d="M{((p.x0 + p.x1) / 2 - 4).toFixed(1)} {axisY + 3}l3 -7m2 7l3 -7" />{/if}
          {:else}
            {#each rows as r}<path class="rail" d="M{p.x0.toFixed(1)} {r.y + ROW_H / 2}H{Math.max(p.x0 + 1, p.x1).toFixed(1)}" />{/each}
            <path class="rail" d="M{p.x0.toFixed(1)} {axisY}H{Math.max(p.x0 + 1, p.x1).toFixed(1)}" />
          {/if}
        {/each}
        {#each waits as w}
          <rect class="wait" x={w.x} y={PROMPT_H} width={w.width} height={rows.length * ROW_H} />
          <rect fill="url(#{uid}-wait)" x={w.x} y={PROMPT_H} width={w.width} height={rows.length * ROW_H} />
        {/each}
        {#if hasContext}
          <path class="area" d="{contextLine}V{contextY + CONTEXT_H}H{scale.x(data.marks.context[0]![0]).toFixed(1)}Z" />
          <path class="line" d={contextLine} />
          {#each data.marks.compactions as c}<path class="compacted" d="M{scale.x(c.atMs).toFixed(1)} {contextY - 2}V{contextY + CONTEXT_H}" />{/each}
        {/if}
        <path class="plain" d={paths.plain} />
        <path class="edit" d={paths.edit} />
        <path class="passed" d={paths.passed} />
        <path class="running" d={paths.running} />
        <path class="failed" d={paths.failed} />
        {#each promptMarks as m}
          {#if m.named}<text class="seq" x={m.x} y={PROMPT_H - 8} text-anchor={m.x < 6 ? 'start' : 'middle'}>{m.p.seq}</text>{:else}<circle class="dot" cx={m.x} cy={PROMPT_H - 12} r="1.5" />{/if}
        {/each}
        {#each labels as l}<text class="time" x={l.x} y={axisY + 16}>{timeOf(l.t)}</text>{/each}
        {#if chosen}<rect class="chosen" x={chosen.x} y={chosen.y + 1} width={chosen.w} height={chosen.h - 2} rx="2" />{/if}
        {#if headX !== null}
          <rect class="veil" x={headX} y="0" width={Math.max(0, width - headX + PAD)} height={axisY - 1} />
          <path class="head" d="M{headX.toFixed(1)} 0V{axisY + 4}" />
        {/if}
      </g>
    </svg>
    {#if hit}
      <div class={['tip', { left: origin.x + hit.x > innerWidth * 0.6 }]} style:left="{origin.x + hit.x}px" style:top="{origin.y + hit.y + 6}px">
        {#if 'mark' in hit}
          {const s = $derived(hit.mark.step)}
          {const l = $derived(stepLine(s, root))}
          <p class="what"><span>{l.verb}</span> <span class={{ mono: l.code }}>{l.target}</span></p>
          <p class="quiet">
            {clockSeconds(hit.mark.from)}{#if s.startMs !== null && s.endMs !== null}, took {duration(s.endMs - s.startMs)}{:else if hit.mark.look === 'running'}, still running{/if}
            {#if s.linesAdded + s.linesRemoved > 0}<span class="good">+{s.linesAdded}</span> <span class="bad">−{s.linesRemoved}</span>{/if}
            {#if s.result === 'failed'}<span class="bad">failed{s.exitCode !== null ? ` with code ${s.exitCode}` : ''}</span>{/if}
          </p>
        {:else if 'prompt' in hit}
          <p class="what">{titleOf(hit.prompt.firstLine, 'Prompt')}</p>
          <p class="quiet">Prompt {hit.prompt.seq} at {timeOf(hit.prompt.startMs!)}, {count(hit.prompt.steps)} steps</p>
        {:else if 'wait' in hit}
          <p class="what">{waitName(hit.wait)} {duration((hit.wait.to ?? now) - hit.wait.from)}</p>
          {#if hit.wait.detail}<p class="quiet mono">{hit.wait.detail}</p>{/if}
        {:else if 'context' in hit}
          <p class="what">{short(hit.context)} tokens in context</p>
          <p class="quiet">{timeOf(hit.at)}{data.marks.contextWindow ? `, ${percent(hit.context / data.marks.contextWindow)} of ${short(data.marks.contextWindow)}` : ''}</p>
        {:else}<p>Nothing happened for {duration(hit.fold)}</p>{/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .flow { display: grid; grid-template-columns: 4.75rem minmax(0, 1fr); }
  .names { position: relative; font-size: var(--small); color: var(--ink-2); }
  .names span { position: absolute; left: 0; }
  .scroll { position: relative; overflow-x: auto; overflow-y: hidden; }
  svg { display: block; }
  .reach { cursor: pointer; }
  .rail { stroke: var(--quiet); }
  .turn { stroke: var(--line); }
  .fold { stroke: var(--mark); fill: none; }
  .plain { fill: var(--mark); }
  .edit { fill: var(--ink); }
  .passed { fill: var(--good); }
  .failed { fill: var(--bad); }
  .running { fill: var(--blue); animation: breathe 2s ease-in-out infinite; }
  .wait { fill: var(--signal); opacity: 0.35; }
  .stripe { fill: var(--signal); }
  .line { fill: none; stroke: var(--ink-2); stroke-width: 1.5; }
  .area { fill: var(--quiet); opacity: 0.35; }
  .compacted { stroke: var(--ink); stroke-dasharray: 2 2; }
  .seq { font-size: 12px; font-weight: 600; fill: var(--ink); }
  .dot { fill: var(--ink-2); }
  .time { font-size: 12px; fill: var(--ink-2); }
  .chosen { fill: none; stroke: var(--blue); stroke-width: 2; }
  .veil { fill: var(--veil); }
  .head { stroke: var(--ink); stroke-width: 1.5; }
  .tip {
    position: fixed; z-index: 5; width: max-content; max-width: min(26rem, 70vw); padding: 0.45rem 0.65rem; pointer-events: none;
    border-radius: var(--radius); background: var(--ink); color: var(--surface); box-shadow: var(--lift); font-size: var(--small); line-height: 1.4;
  }
  .tip.left { transform: translateX(-100%); }
  .tip .quiet { color: color-mix(in oklab, var(--surface) 78%, var(--ink)); }
  .tip .good { color: light-dark(#8ed6af, #1c6a43); }
  .tip .bad { color: light-dark(#f7a594, #a02c17); }
  .what { font-weight: 550; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
  .mono { font-family: var(--mono); font-weight: 400; }
  @keyframes breathe { 50% { opacity: 0.4; } }
</style>
