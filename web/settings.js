/** Preferences of this browser, live quota, and the state of what agentdash reads. */
import { $, $$, api, clamp, copy, day, esc, fail, hhmm, hush, mark, NAME, offer, put, saved } from './lib.js';
import { applyTheme, reportFocus } from './app.js';

const KEYS = [['Ctrl K', 'Search sessions and actions'], ['/', 'The same; on Sessions, search the list'], ['?', 'Show these keys'], ['1 to 6', 'Overview, Sessions, Recap, Usage, Config, Settings'], ['j and k', 'Next and previous session on Overview'], ['Enter', 'Open that session'], ['Left and right', 'One step back or forward in a session'], ['Space', 'Play or pause the replay'], ['f', 'Next failed check'], ['c', 'Copy the resume command'], ['z', 'Undo Done or Set aside'], ['Esc', 'Close the details, then go back to Overview']];

/** Each alert: its name, what its number means, and the words around the number. */
const ALERTS = [
  ['stuckMinutes', 'No sign of life', 'An agent that should be working wrote nothing for this long.', 'minutes', 15, 2, 240],
  ['failures', 'Keeps failing', 'The same command failed this often in a row.', 'times', 3, 2, 10],
  ['contextPct', 'Context almost full', 'After this the agent soon sums up the conversation and loses detail.', '% full', 80, 30, 99],
  ['quotaPct', 'Quota runs out', 'This much of a window is used, or at this pace the limit comes before the reset.', '% used', 90, 10, 99],
];

export function settingsScreen(el, { query }) {
  let toKeys = query.has('keys');
  let alive = true;
  let health = null;
  let asking = false;
  let lost = null; // why the state of agentdash could not be read
  const can = 'Notification' in window;

  function draw() {
    if (!alive) return;
    const notify = saved.get('notify', '') === 'on' && can && Notification.permission === 'granted';
    const theme = saved.get('theme', 'auto');
    const q = health?.liveClaudeQuota;
    const n = health?.notifications;
    const a = health?.archive;
    const mb = a ? a.bytes / 1e6 : 0;
    put(el, `<div class="pagehead"><h1>Settings</h1></div><p class="trouble" id="fail" hidden></p><div class="settings">
      <section><h2>Appearance</h2><div class="seg" id="theme" role="group" aria-label="Appearance">${[['auto', 'Same as the system'], ['light', 'Light'], ['dark', 'Dark']].map(([k, n]) => `<button data-t="${k}" data-k="t${k}" aria-pressed="${theme === k}">${n}</button>`).join('')}</div></section>
      <section><h2>Notifications</h2><p>For when an agent asks for your OK, asks a question or finishes its work. The tab title always shows how many are waiting.</p>
        ${n?.supported ? `<div class="opt"><div><h3>From Windows, also when this page is closed</h3><p>Shows the session title under the name Windows PowerShell; a click opens the session. A question waits 10 seconds first, and turns under a minute stay silent.</p>${n.problem ? `<p class="bad">Last try: ${esc(n.problem)}.</p>` : ''}</div><b>${n.enabled ? 'On' : 'Off'}</b><button class="btn" id="nserver" data-k="nserver">${n.enabled ? 'Turn off' : 'Turn on'}</button><button class="btn" id="ntest" data-k="ntest">Send a test</button></div>` : ''}
        <div class="opt"><div><h3>From this browser, while this page is open</h3><p>${n?.enabled ? 'Not needed as long as the ones from Windows are on, so it stays silent.' : 'Works when the page is in the background.'}</p>${can && Notification.permission === 'denied' ? '<p class="bad" id="nblocked">This browser blocks notifications for this address. Allow them in the site settings first.</p>' : ''}</div><b>${notify ? 'On' : 'Off'}</b><button class="btn" id="notify" data-k="notify" ${can && Notification.permission !== 'denied' ? '' : 'disabled'} aria-describedby="nblocked">${notify ? 'Turn off' : 'Turn on'}</button></div></section>
      ${health?.alerts ? `<section class="wide"><h2>Alerts</h2><p>These show on Overview, and as a notification when the ones from Windows are on.</p><div class="alertbox">${ALERTS.map(([k, t, p, unit, or, min, max]) => { const v = health.alerts[k]; return `<div class="opt alert1"><div><h3>${t}</h3><p>${p}</p></div><label>${v === null ? '' : `<input type="number" data-limit="${k}" data-k="l${k}" min="${min}" max="${max}" value="${v}" aria-label="${t}, ${unit}">${unit}`}</label><b>${v === null ? 'Off' : 'On'}</b><button class="btn" data-alert="${k}" data-or="${or}" data-k="x${k}" aria-label="${v === null ? 'Turn on' : 'Turn off'}: ${t}">${v === null ? 'Turn on' : 'Turn off'}</button></div>`; }).join('')}</div></section>` : ''}
      ${health?.autostart?.supported ? `<section><h2>Start with Windows</h2><p>${health.autostart.enabled ? '<b>On</b>. agentdash starts in the background when you log in. To turn it off:' : '<b>Off</b>. agentdash can start in the background when you log in, so notifications work without a terminal. Setup shows what it adds and asks first:'}</p>${((c) => `<div class="cmdline"><code>${c}</code><button class="btn" data-copy="${c}">Copy</button></div>`)(`agentdash setup --autostart${health.autostart.enabled ? ' --remove' : ''}`)}<p>End it with <code>agentdash stop</code>.</p></section>` : ''}
      <section><h2>See when Codex waits for your OK</h2><p>Codex tells that it waits for your OK only through hooks. Without them, such a session looks like it is still working. Run this once in a terminal:</p><div class="cmdline"><code>agentdash setup --codex-hooks</code><button class="btn" data-copy="agentdash setup --codex-hooks">Copy</button></div></section>
      <section><h2>Claude quota</h2><p>Codex writes its quota to its logs, Claude Code does not. There are two ways to see it here.</p>
        <h3>Through the status line</h3><p>Claude Code hands its quota to a status line program. Setup shows the change first and asks before it writes anything. Works for sessions in a terminal.</p><div class="cmdline"><code>agentdash setup --claude-statusline</code><button class="btn" data-copy="agentdash setup --claude-statusline">Copy</button></div>
        <h3>By asking Anthropic directly</h3><p>agentdash can read Claude's saved login and ask Anthropic for your quota every five minutes while Claude is active. That address is undocumented and may stop working. Anthropic's terms say subscription tokens may not be used in other tools, so the risk is on your account.</p>
        ${q ? (q.enabled ? `<p><b>On</b>${q.acceptedAt ? ` since ${day(q.acceptedAt)} ${hhmm(q.acceptedAt)}` : ''}.${q.problem ? ` <span class="bad">Last try: ${esc(q.problem)}.</span>` : ''}</p><button class="btn" id="qoff" data-k="qoff">Turn it off</button>` : asking ? `<label class="chk"><input type="checkbox" id="accept" data-k="accept">I understand the risk to my account and want this on</label><div class="acts2"><button class="btn main" id="qon" data-k="qon" disabled>Turn it on</button><button class="btn" id="qno" data-k="qno">Cancel</button></div>` : `<p><b>Off</b>.${q.disabledReason ? ` It turned itself off: ${esc(q.disabledReason)}.` : ''}</p><button class="btn" id="qask" data-k="qask">Turn it on</button>`) : '<p>Not available.</p>'}</section>
      ${a ? `<section class="wide"><h2>Conversation archive</h2><p>Claude Code deletes its logs after a while. agentdash keeps a compressed copy of every conversation, so old sessions stay readable. Secrets are masked; pictures and full copies of files are left out.</p>
        <div class="opt"><div><p>${a.logs ? `${a.logs.toLocaleString('en-US')} logs kept in ${mb < 10 ? mb.toFixed(1) : Math.round(mb).toLocaleString('en-US')} MB. ${a.onlyHere ? `The original of ${a.onlyHere.toLocaleString('en-US')} is gone.` : 'All originals still exist.'}` : 'Nothing is kept yet.'}${a.enabled && a.waiting ? ` ${a.waiting.toLocaleString('en-US')} still to copy.` : ''}</p>${a.problem ? `<p class="bad">Last try: ${esc(a.problem)}.</p>` : ''}${a.enabled ? '' : '<p>Copies that exist stay, but nothing new is added.</p>'}</div><b>${a.enabled ? 'On' : 'Off'}</b><button class="btn" id="arch" data-k="arch">${a.enabled ? 'Turn off' : 'Turn on'}</button></div></section>` : ''}
      <section class="wide"><h2>What agentdash reads</h2><p>Everything stays on this computer. Secrets are masked before they are stored or shown.</p>${health ? `<div class="scroll"><table class="rows"><thead><tr><th>Source</th><th>Folder</th><th class="num">Files</th><th class="num">Lines read</th><th class="num">Not understood</th><th>Last read</th></tr></thead><tbody>${health.adapters.map((a) => `<tr><td>${mark(a.harness)}${NAME[a.harness]}${a.harnessVersion ? `<small>${esc(a.harnessVersion)}</small>` : ''}</td><td class="mono">${esc(a.root)}${a.found ? '' : '<small class="bad">Not found</small>'}</td><td class="num">${a.files}${a.filesMissing ? `<small>${a.filesMissing} gone</small>` : ''}</td><td class="num">${a.linesRead.toLocaleString('en-US')}</td><td class="num">${a.linesSkipped.toLocaleString('en-US')}${a.olderFormatFiles ? `<small>${a.olderFormatFiles} old files</small>` : ''}</td><td>${a.lastReadMs ? `${day(a.lastReadMs)} ${hhmm(a.lastReadMs)}` : 'Never'}</td></tr>`).join('')}</tbody></table></div><p class="meta">Index in <span class="mono">${esc(health.dataDir)}</span>, agentdash ${esc(health.version)}</p>` : '<p>Reading</p>'}</section>
      <section class="wide" id="keys" tabindex="-1" aria-label="Keys"><h2>Keys</h2><dl class="keys">${KEYS.map(([k, t]) => `<div><dt>${k}</dt><dd>${t}</dd></div>`).join('')}</dl></section></div>`);
    if (lost) fail($('#fail', el), 'Some settings could not be loaded.', lost, load);
  }
  /** The keys are at the end, so whoever asks for them is taken there. */
  function showKeys() {
    if (!toKeys) return;
    toKeys = false;
    $('#keys', el).focus({ preventScroll: true });
    $('#keys', el).scrollIntoView({ block: 'start' });
  }
  async function load() {
    try { health = await api('/api/health'); lost = null; } catch (e) { lost = e; }
    draw();
    showKeys();
  }
  /** Does what a button asks for. When it fails, that is said at the bottom of the window, wherever the button is. */
  async function act(what, run) {
    let ok = true;
    try { await run(); hush(); } catch (e) { ok = false; offer(`${what} ${e.message}`, 'Retry', () => act(what, run), 30_000); }
    draw();
    // A number that was not saved does not stay on screen as if it were.
    if (alive) for (const i of $$('[data-limit]', el)) i.value = health.alerts[i.dataset.limit];
    return ok;
  }
  const setQuota = (on) => act('Live quota was not changed.', async () => { health.liveClaudeQuota = (await api('/api/settings/live-claude-quota', on ? { enabled: true, accept: true } : { enabled: false })).liveClaudeQuota; asking = false; });
  const notifications = (what, path, body) => act(what, async () => { health.notifications = (await api(path, body)).notifications; await reportFocus(); });
  const setAlert = (rule, value) => act('The alert was not changed.', async () => { health.alerts = (await api('/api/settings/alerts', { [rule]: value })).alerts; });
  const archive = (enabled) => act('The archive was not changed.', async () => { health.archive = (await api('/api/settings/archive', { enabled })).archive; });
  el.onchange = (e) => {
    const { limit } = e.target.dataset;
    if (limit) {
      const v = e.target.valueAsNumber;
      // Out of range goes back to the nearest number that works.
      const next = Number.isFinite(v) ? clamp(Math.round(v), Number(e.target.min), Number(e.target.max)) : health.alerts[limit];
      const was = health.alerts[limit];
      const [, title, , unit] = ALERTS.find(([k]) => k === limit);
      e.target.value = next;
      void setAlert(limit, next).then((saved) => {
        if (saved && Number.isFinite(v) && Math.round(v) !== next) offer(`${title} takes ${e.target.min} to ${e.target.max} ${unit}, so it is now ${next}.`, 'Undo', () => setAlert(limit, was));
      });
    }
    if (e.target.id === 'accept') $('#qon', el).disabled = !e.target.checked;
  };
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.copy) void copy(b.dataset.copy, b);
    else if (b.dataset.alert) void setAlert(b.dataset.alert, health.alerts[b.dataset.alert] === null ? Number(b.dataset.or) : null);
    else if (b.dataset.t) { saved.set('theme', b.dataset.t); applyTheme(); draw(); }
    else if (b.id === 'qask') { asking = true; draw(); }
    else if (b.id === 'qno') { asking = false; draw(); }
    else if (b.id === 'qon' && $('#accept', el).checked) void setQuota(true);
    else if (b.id === 'qoff') void setQuota(false);
    else if (b.id === 'nserver') void notifications('Notifications were not changed.', '/api/settings/notifications', { enabled: !health.notifications.enabled });
    else if (b.id === 'arch') void archive(!health.archive.enabled);
    else if (b.id === 'ntest') void notifications('The test was not sent.', '/api/notifications/test', {});
    else if (b.id === 'notify') {
      if (saved.get('notify', '') === 'on' && Notification.permission === 'granted') saved.set('notify', '');
      else if ((await Notification.requestPermission()) === 'granted') saved.set('notify', 'on');
      draw();
    }
  };
  draw();
  void load();
  // Allowed or blocked in the browser itself: the button follows.
  let permission = null;
  navigator.permissions?.query({ name: 'notifications' }).then((p) => { permission = p; if (alive) p.onchange = draw; }, () => {});
  return { query: (q) => { toKeys = q.has('keys'); showKeys(); }, stop: () => { alive = false; if (permission) permission.onchange = null; } };
}
