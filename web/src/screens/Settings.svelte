<script lang="ts">
  import type { AdapterHealth } from '../../../src/engine.js';
  import type { Tables } from '../../../src/metrics/tables.js';
  import type { LiveQuotaState } from '../../../src/quota/live-claude.js';
  import { ApiError, post } from '../lib/api.js';
  import { ago, count, plural } from '../lib/format.js';
  import { clock } from '../lib/live.svelte.js';
  import { modelName } from '../lib/names.js';
  import { anySession, resource } from '../lib/resource.svelte.js';
  import { setTheme, theme, type Theme } from '../lib/theme.svelte.js';
  import Harness from '../parts/Harness.svelte';
  import Problem from '../parts/Problem.svelte';
  import Skeleton from '../parts/Skeleton.svelte';
  import Connections from '../settings/Connections.svelte';
  import LiveQuota from '../settings/LiveQuota.svelte';
  let { title = $bindable() }: { title?: string } = $props();
  $effect(() => { title = 'Settings'; });

  const health = resource<{ version: string; dataDir: string; adapters: AdapterHealth[] }>(() => '/api/health', anySession);
  const settings = resource<{ showContent: boolean; setupHintClosed: boolean; liveClaudeQuota: LiveQuotaState | null }>(() => '/api/settings');
  const tables = resource<Tables>(() => '/api/tables');

  let error = $state.raw<ApiError | null>(null);
  async function showContent(on: boolean) {
    error = null;
    try { await post('/api/settings', { showContent: on }); } catch (e) { error = e as ApiError; }
    settings.reload();
  }
  const THEMES: Array<[Theme, string]> = [['system', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']];
  const dir = $derived(health.data?.dataDir ?? '');
  const file = (name: string) => (dir.includes('\\') ? `${dir}\\${name}` : `${dir}/${name}`);
  const price = (n: number) => `$${n.toFixed(Math.max(2, String(n).split('.')[1]?.length ?? 0))}`;
</script>

<h1>Settings</h1>

<div class="page">
<div>
  <section class="panel" id="connections"><h2>Connections</h2>
    <Connections />
  </section>

  {#if settings.data?.liveClaudeQuota}
    <section class="panel" id="quota"><h2>Live Claude quota</h2>
      <LiveQuota of={settings.data.liveClaudeQuota} changed={settings.reload} />
    </section>
  {/if}

  <section class="panel" id="logs"><h2>What agentdash reads</h2>
    {#if health.error && !health.data}<Problem error={health.error} retry={health.reload} />
    {:else if !health.data}<Skeleton rows={4} />
    {:else}
      {#each health.data.adapters as a (a.harness)}
        <div class="reader">
          <h3><Harness of={a.harness} label /></h3>
          {#if !a.found}<p class="quiet">No logs at <code>{a.root}</code>.</p>
          {:else}
            <p><code>{a.root}</code></p>
            <p class="quiet">
              {plural(a.files, 'log file')}, {plural(a.linesRead, 'line')}{a.lastReadMs === null ? '' : `, last read ${ago(clock.now - a.lastReadMs)}`}{a.harnessVersion ? `, written by version ${a.harnessVersion}` : ''}
            </p>
            {#if a.linesSkipped > 0}<p class="quiet small">{plural(a.linesSkipped, 'line')} could not be read and {a.linesSkipped === 1 ? 'was' : 'were'} skipped.</p>{/if}
            {#if a.olderFormatFiles > 0}<p class="quiet small">{plural(a.olderFormatFiles, 'file')} in an older format that agentdash does not read.</p>{/if}
            {#if a.filesMissing > 0}<p class="quiet small">{plural(a.filesMissing, 'log')} deleted since agentdash read {a.filesMissing === 1 ? 'it' : 'them'}. The numbers are kept.</p>{/if}
          {/if}
        </div>
      {/each}
      <p class="quiet small">agentdash {health.data.version} keeps its own index in <code>{dir}</code>. It never writes to a log.</p>
    {/if}
  </section>

  <section class="panel" id="prices"><h2>Prices and context windows</h2>
    {#if tables.error && !tables.data}<Problem error={tables.error} retry={tables.reload} />
    {:else if !tables.data || !health.data}<Skeleton rows={5} />
    {:else}
      <p class="quiet">API value is what the tokens would cost at list prices, not what you pay. US dollars per million tokens.</p>
      <div class="scroll"><table>
        <thead><tr><th>Model</th><th class="n">Input</th><th class="n">Output</th><th class="n">Cache read</th><th class="n">Cache write, 5 min</th><th class="n">Cache write, 1 h</th><th class="n">Context</th><th>Checked</th></tr></thead>
        <tbody>
          {#each [...new Set([...Object.keys(tables.data.prices), ...Object.keys(tables.data.context)])] as m}
            {const p = $derived(tables.data.prices[m])}
            {const size = $derived(tables.data.context[m])}
            <tr><td title={m}>{modelName(m)}</td>
              {#if p}<td class="n">{price(p.input)}</td><td class="n">{price(p.output)}</td><td class="n">{price(p.cacheRead)}</td><td class="n">{price(p.cacheWrite5m)}</td><td class="n">{price(p.cacheWrite1h)}</td>{:else}<td colspan="5" class="n quiet">No price</td>{/if}
              <td class={['n', { quiet: size === undefined }]}>{size === undefined ? 'Not known' : count(size)}</td>
              <td class="quiet">{#if p?.source?.startsWith('https://')}<a href={p.source} target="_blank" rel="noreferrer">{p.checked ?? 'Source'}</a>{:else if p}{p.checked ?? 'Your own price'}{/if}</td></tr>
          {/each}
        </tbody>
      </table></div>
      <p class="quiet small">To change or add a model, write it in <code>{file('prices.json')}</code> or <code>{file('context.json')}</code> and start agentdash again.</p>
    {/if}
  </section>
</div>
<div>
  <section class="panel" id="theme"><h2>Theme</h2>
    <div class="themes" role="radiogroup" aria-label="Theme">
      {#each THEMES as [v, name]}<label class="switch"><input type="radio" name="theme" checked={theme.value === v} onchange={() => setTheme(v)} /><span>{name}</span></label>{/each}
    </div>
  </section>

  <section class="panel" id="privacy"><h2>Transcripts</h2>
    <label class="switch"><input type="checkbox" checked={settings.data?.showContent ?? true} disabled={!settings.data} onchange={(e) => void showContent(e.currentTarget.checked)} />
      <span><b>Show transcripts, diffs and command output</b><span class="quiet">They are read from the harness's log when you open them, and never copied. Turn this off before you share your screen.</span></span></label>
    {#if error}<Problem {error} />{/if}
  </section>
</div>
</div>

<style>
  h1 { padding: 0.75rem 0 1rem; }
  .page { display: grid; gap: 1rem; max-width: 62rem; }
  .page > div { display: grid; gap: 1rem; align-content: start; min-width: 0; }
  @media (min-width: 76rem) { .page { grid-template-columns: minmax(0, 62rem) minmax(16rem, 24rem); max-width: none; } }
  section { display: grid; gap: 0.9rem; padding: 1.25rem clamp(1rem, 2.5vw, 1.75rem) 1.5rem; scroll-margin-top: 1rem; }
  section > :global(*) { min-width: 0; }
  code { overflow-wrap: anywhere; }
  .switch { display: flex; align-items: baseline; gap: 0.6rem; max-width: 66ch; }
  .switch input { flex: none; }
  .switch b, .switch .quiet { display: block; }
  .switch b { font-weight: 550; }
  .themes { display: flex; flex-wrap: wrap; gap: 0.5rem 1.75rem; }
  .reader { display: grid; gap: 0.15rem; }
  .reader + .reader { margin-top: 0.5rem; }
  .scroll { overflow-x: auto; }
  td, th { padding: 0.4rem 1.1rem 0.4rem 0; white-space: nowrap; }
  td { border-top: 1px solid var(--line); }
  .n { text-align: right; }
</style>
