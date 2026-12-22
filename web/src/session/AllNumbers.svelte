<script lang="ts">
  import type { Field, Measured } from '../../../src/model/provenance.js';
  import type { SessionDetail } from '../../../src/queries/session.js';
  import { count, duration, percent, usd } from '../lib/format.js';
  import { modelName } from '../lib/names.js';
  let { of }: { of: SessionDetail }  = $props();

  interface Tokens { input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number; total: number }
  const n = $derived(of.numbers);
  const v = <T,>(f: Field) => n[f].value as T | null;
  const tokens = $derived(v<Tokens>('tokens'));
  const quota = $derived(v<{ fiveHour: Measured<number> & { splitAcross?: number }; sevenDay: Measured<number> }>('quotaShare'));
  const context = $derived(v<{ tokens: number; window: number; fill: number }>('contextFill'));
  const wait = $derived(v<number>('permissionWaitMs'));
  const turn = $derived(v<number>('yourTurnWaitMs'));
  const lines = $derived(v<{ added: number; removed: number }>('linesChanged'));
  const tests = $derived(v<{ run: number; failed: number }>('testsRun'));
  const share = (m: Measured<number> | undefined) => (m?.value == null ? null : percent(m.value / 100));

  type Row = [name: string, value: string | null, from: Pick<Measured<unknown>, 'mark' | 'origin' | 'missingModels'>];
  const groups = $derived.by((): Array<[string, Row[]]> => [
    ['Time', [
      ['Active time', duration(of.activeMs), n.activeMs],
      ['Waited for your permission', wait === null ? null : duration(wait), n.permissionWaitMs],
      ['Waited for your next prompt', turn === null ? null : duration(turn), n.yourTurnWaitMs],
    ]],
    ['Work', [
      ['Prompts', count(of.prompts), n.prompts],
      ['Steps', `${count(of.steps)}, ${count(of.stepsFailed)} failed`, n.steps],
      ['Commands that failed', v<number>('commandsFailed') === null ? null : count(v<number>('commandsFailed')!), n.commandsFailed],
      ['Test runs', tests ? `${count(tests.run)}, ${count(tests.failed)} failed` : null, n.testsRun],
      ['Files changed', count(of.filesChanged), n.filesChanged],
      ['Lines', lines ? `+${count(lines.added)} −${count(lines.removed)}` : null, n.linesChanged],
      ['Commits', count(of.commits), n.commits],
    ]],
    ['Tokens', [
      ['All tokens', tokens ? count(tokens.total) : null, n.tokens],
      ['Input, not cached', tokens ? count(tokens.input) : null, n.tokens],
      ['Read from cache', tokens ? count(tokens.cacheRead) : null, n.tokens],
      ['Written to cache', tokens ? count(tokens.cacheWrite5m + tokens.cacheWrite1h) : null, n.tokens],
      ['Output', tokens ? count(tokens.output) : null, n.tokens],
      ['Context at the end', context ? `${count(context.tokens)} of ${count(context.window)}, ${percent(context.fill)}` : null, n.contextFill],
      ['Compactions', count(of.compactions), n.compactions],
    ]],
    ['Cost', [
      ['API value', of.apiValueUsd.value === null ? null : usd(of.apiValueUsd.value), n.apiValueUsd],
      ['Share of the 5-hour quota', share(quota?.fiveHour), quota?.fiveHour ?? n.quotaShare],
      ['Share of the 7-day quota', share(quota?.sevenDay), quota?.sevenDay ?? n.quotaShare],
    ]],
  ]);
  const NAME = { recorded: 'Recorded', computed: 'Computed', not_recorded: 'Not known' } as const;
</script>

<p class="quiet intro">Recorded numbers stand in the harness's own log. Computed ones are worked out by agentdash from it. What nobody recorded stays empty; nothing here is an estimate.</p>
<div class="scroll">
  <table>
    <thead><tr><th>Number</th><th class="num">Value</th><th>Source</th><th>How</th></tr></thead>
    {#each groups as [name, rows]}
      <tbody>
        <tr><th colspan="4" scope="rowgroup" class="group">{name}</th></tr>
        {#each rows as [label, value, from]}
          <tr><td>{label}</td><td class="num">{value ?? '—'}</td><td class="quiet">{value === null ? NAME.not_recorded : NAME[from.mark]}</td><td class="quiet how">{from.missingModels?.length ? `No table entry for ${from.missingModels.map(modelName).join(', ')}` : from.origin}</td></tr>
        {/each}
      </tbody>
    {/each}
  </table>
</div>

<style>
  .intro { max-width: 70ch; margin-bottom: 0.75rem; padding: 0 0.5rem; }
  .scroll { overflow-x: auto; }
  td, th { padding: 0.35rem 1.25rem 0.35rem 0.5rem; vertical-align: top; }
  td { border-top: 1px solid var(--line); white-space: nowrap; }
  .group { padding-top: 1.1rem; color: var(--ink); font-size: var(--body); font-weight: 650; }
  .num { text-align: right; font-weight: 600; }
  th.num { font-weight: 500; }
  .how { white-space: normal; min-width: 18rem; font-size: var(--small); line-height: 1.6; }
</style>
