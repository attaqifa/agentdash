/** Preferences of this browser, live quota, and the state of what agentdash reads. */
import { $, $$, api, clamp, copy, day, esc, fail, gauge, glyph, hhmm, hush, mark, NAME, offer, parts, put, rateNote, saved, setMoney, toggle } from './lib.js';
import { applyTheme, reportFocus } from './app.js';

const KEYS = [['Ctrl K', 'Search sessions and actions'], ['/', 'The same; on Sessions, search the list'], ['?', 'Show these keys'], ['1 to 6', 'Overview, Sessions, Recap, Usage, Config, Settings'], ['j and k', 'Next and previous session on Overview'], ['Enter', 'Open that session'], ['← and →', 'One step back or forward in a session'], ['Space', 'Play or pause the replay'], ['f', 'Next failed check'], ['c', 'Copy the folder of an open session, or the command that resumes a closed one'], ['z', 'Undo Done or Set aside'], ['Esc', 'Close the details, then go back to Overview']];

const PARTS = [['general', 'sliders', 'General'], ['notifications', 'bell', 'Notifications'], ['connections', 'plug', 'Connections'], ['data', 'data', 'Your data'], ['keys', 'keys', 'Keyboard']];
const partOf = (q) => (q.has('keys') ? 'keys' : PARTS.find((p) => p[0] === q.get('part'))?.[0] ?? 'general');

const currencyName = new Intl.DisplayNames('en', { type: 'currency' });

/** Each alert: its drawing, its name, what happened then, the words around its number, and the number it starts with, its least and its most. */
const ALERTS = [
  ['stuckMinutes', 'clock', 'An agent seems stuck', 'It should be working, but nothing happened for this long.', 'minutes', 15, 2, 240],
  ['failures', 'repeat', 'The same command keeps failing', 'It failed this many times in a row.', 'times', 3, 2, 10],
  ['contextPct', 'book', 'A conversation is almost full', 'When it is full, the agent shortens what came before and forgets details.', '% full', 80, 30, 99],
  ['quotaPct', 'gauge', 'Your quota runs out', 'You used this much of it, or at this pace it ends before the reset.', '% used', 90, 10, 99],
];

export function settingsScreen(el, { query }) {
  let part = partOf(query);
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
    const c = health?.currency;
    const mb = a ? a.bytes / 1e6 : 0;
    const cmd = (c) => `<div class="cmdline"><code>${c}</code><button class="btn" data-copy="${c}" data-k="cmd ${c}">Copy</button></div>`;
    const opt = (title, text, control, more = '') => `<div class="opt"><div><h3>${title}</h3><p>${text}</p>${more}</div>${control}</div>`;
    const blocked = can && Notification.permission === 'denied';
    const face = (k) => `<span class="mini ${k}"><i></i><i></i><i></i></span>`;
    const page = {
      general: () => `<section class="sheet"><h2>Appearance</h2><div class="themes" role="group" aria-label="Appearance">${[['auto', 'Same as your system'], ['light', 'Light'], ['dark', 'Dark']].map(([k, n]) => `<button data-t="${k}" data-k="t${k}" aria-pressed="${theme === k}">${k === 'auto' ? `<span class="halves">${face('light')}${face('dark')}</span>` : face(k)}${n}</button>`).join('')}</div></section>
        ${c ? `<section class="sheet"><h2>Currency</h2><p>List prices are in US dollars. agentdash can show what your tokens are worth in another currency.</p>
        ${opt('Get exchange rates', 'When this is on, agentdash asks frankfurter.dev for the rates of the European Central Bank, at most twice a day. Nothing about you or your sessions is sent. When it is off, the last rates stay in use.', toggle(c.online, 'Get exchange rates', 'id="rates" data-k="rates"'), c.problem ? `<p class="bad">Last try: ${esc(c.problem)}.</p>` : '')}
        ${opt('Show values in', c.codes.length > 1 ? `Every amount uses the latest rate, also for older days.${rateNote()} CSV files stay in US dollars.` : 'Turn on exchange rates first to choose another currency.', `<select id="currency" data-k="currency" aria-label="Show values in"${c.codes.length > 1 ? '' : ' disabled'}>${c.codes.map((k) => `<option value="${esc(k)}"${k === c.code ? ' selected' : ''}>${esc(k)}, ${esc(currencyName.of(k))}</option>`).join('')}</select>`)}</section>` : ''}
        ${health?.autostart?.supported ? `<section class="sheet"><h2>Start with Windows</h2><p>${health.autostart.enabled ? 'This is <b>on</b>. agentdash starts by itself when you log in. To turn it off, run this in a terminal:' : 'This is <b>off</b>. When it is on, agentdash starts by itself when you log in. To turn it on, run this in a terminal; it shows what it adds and asks first:'}</p>${cmd(`agentdash setup --autostart${health.autostart.enabled ? ' --remove' : ''}`)}<p class="meta">To stop agentdash, run <code>agentdash stop</code>.</p></section>` : ''}`,
      notifications: () => `<section class="sheet"><h2>Tell me when an agent needs me</h2><p>You get a message when an agent asks for your OK, asks a question, or is done.</p>
        <div class="toast" role="img" aria-label="Example of a notification: Claude Code needs your OK, Fix the login page">${glyph('bell')}<div><b>Claude Code needs your OK</b><span>Fix the login page</span></div><small>Example</small></div>
        ${n?.supported ? opt('Windows notifications', 'Also when this page is closed. A click opens the session. Windows shows them under the name Windows PowerShell.', toggle(n.enabled, 'Windows notifications', 'id="nserver" data-k="nserver"'), `${n.problem ? `<p class="bad">Last try: ${esc(n.problem)}.</p>` : ''}<button class="lnk" id="ntest" data-k="ntest">Send a test</button>`) : ''}
        ${opt('Browser notifications', n?.enabled ? 'Not needed while Windows notifications are on, so these stay silent.' : 'Only while this page is open in the background.', toggle(notify, 'Browser notifications', `id="notify" data-k="notify"${blocked ? ' aria-describedby="nblocked"' : ''}`, !can || blocked), blocked ? '<p class="bad" id="nblocked">This browser blocks notifications for this address. Allow them in the site settings first.</p>' : '')}
        <p class="meta">A question waits 10 seconds before it is sent, and work under a minute is not announced.</p></section>
      ${health?.alerts ? `<section class="sheet"><h2>Warn me when</h2><p>Warnings show on Overview${n?.supported ? ', and as a Windows notification when those are on' : ''}.</p>${ALERTS.map(([k, sign, t, p, unit, or, min, max]) => { const v = health.alerts[k]; return `<div class="opt alert1">${glyph(sign)}<div><h3>${t}</h3><p>${p}</p>${v !== null && unit[0] === '%' ? `<div class="limit" aria-hidden="true">${gauge(v, null, '')}<small style="left:${v}%">Warns from here</small></div>` : ''}</div><label>${v === null ? '' : `<input type="number" data-limit="${k}" data-k="l${k}" min="${min}" max="${max}" value="${v}" aria-label="${t}, ${unit}">${unit}`}</label>${toggle(v !== null, t, `data-alert="${k}" data-or="${or}" data-k="x${k}"`)}</div>`; }).join('')}</section>` : ''}`,
      connections: () => `<section class="sheet"><h2>See when Codex waits for your OK</h2><p>Without this, a Codex session that waits for you looks as if it is still working. Run this once in a terminal:</p>${cmd('agentdash setup --codex-hooks')}</section>
      <section class="sheet"><h2>See your Claude quota</h2><p>Codex writes its quota to its logs, so it shows here by itself. Claude Code does not. There are two ways to get it:</p>
        <div class="way"><h3>1. Through the status line <span class="tag">Safe choice</span></h3><p>Claude Code hands its quota to agentdash while you use it in a terminal. Setup shows the change first and asks before it writes anything.</p>${cmd('agentdash setup --claude-statusline')}</div>
        <div class="way"><h3>2. By asking Anthropic directly</h3><p>agentdash can read Claude's saved login and ask Anthropic for your quota every five minutes while Claude is active. That address is undocumented and may stop working. Anthropic's terms say subscription tokens may not be used in other tools, so the risk is on your account.</p>
        ${q ? (q.enabled ? `<p><b>On</b>${q.acceptedAt ? ` since ${day(q.acceptedAt)} ${hhmm(q.acceptedAt)}` : ''}.${q.problem ? ` <span class="bad">Last try: ${esc(q.problem)}.</span>` : ''}</p><button class="btn" id="qoff" data-k="qoff">Turn it off</button>` : asking ? `<label class="chk"><input type="checkbox" id="accept" data-k="accept">I understand the risk to my account and want this on</label><div class="acts2"><button class="btn main" id="qon" data-k="qon" disabled>Turn it on</button><button class="btn" id="qno" data-k="qno">Cancel</button></div>` : `${q.disabledReason ? `<p>It turned itself off: ${esc(q.disabledReason)}.</p>` : ''}<button class="btn" id="qask" data-k="qask">Turn it on</button>`) : '<p>Not available.</p>'}</div></section>`,
      data: () => `<section class="sheet"><h2>Where it stays</h2><p>Your logs and everything made from them stay on this computer. Passwords and keys are hidden before anything is stored or shown.</p></section>
      ${a ? `<section class="sheet"><h2>Keep old conversations</h2>${opt('Conversation archive', 'Claude Code deletes its logs after a while. agentdash keeps a small copy, so you can still read old sessions. Pictures and full copies of files are left out.', toggle(a.enabled, 'Conversation archive', 'id="arch" data-k="arch"'), `<p>${a.logs ? `${a.logs.toLocaleString('en-US')} conversations kept in ${mb < 10 ? mb.toFixed(1) : Math.round(mb).toLocaleString('en-US')} MB. ${a.onlyHere ? `${a.onlyHere.toLocaleString('en-US')} of them exist only here.` : 'All originals still exist.'}` : 'Nothing is kept yet.'}${a.enabled && a.waiting ? ` ${a.waiting.toLocaleString('en-US')} still to copy.` : ''}</p>${a.problem ? `<p class="bad">Last try: ${esc(a.problem)}.</p>` : ''}${a.enabled ? '' : '<p>Copies that exist stay, but nothing new is added.</p>'}`)}</section>` : ''}
      <section class="sheet"><h2>What agentdash reads</h2>${health ? `<div class="scroll"><table class="rows"><thead><tr><th>Tool</th><th>Folder</th><th class="num">Files</th><th>Last read</th></tr></thead><tbody>${health.adapters.map((a) => `<tr><td>${mark(a.harness)}${NAME[a.harness]}${a.harnessVersion ? `<small>${esc(a.harnessVersion)}</small>` : ''}</td><td class="mono">${esc(a.root)}${a.found ? '' : '<small class="bad">Not found</small>'}</td><td class="num">${a.files}${a.filesMissing ? `<small>${a.filesMissing} gone</small>` : ''}</td><td>${a.lastReadMs ? `${day(a.lastReadMs)} ${hhmm(a.lastReadMs)}` : 'Never'}</td></tr>`).join('')}</tbody></table></div><ul class="meta">${health.adapters.map((a) => `<li>${NAME[a.harness]}: ${a.linesRead.toLocaleString('en-US')} lines read, ${a.linesSkipped ? `${a.linesSkipped.toLocaleString('en-US')} not understood` : 'all understood'}${a.olderFormatFiles ? `, ${a.olderFormatFiles} files in an old format` : ''}.</li>`).join('')}</ul><p class="meta">agentdash ${esc(health.version)} keeps its own data in <span class="mono">${esc(health.dataDir)}</span></p>` : '<p>Reading</p>'}</section>`,
      keys: () => `<section class="sheet" id="keys" tabindex="-1" aria-label="Keyboard"><h2>Keyboard shortcuts</h2><dl class="keys">${KEYS.map(([k, t]) => `<div><dt>${k.split(/( and | to )/).map((x) => (/^ /.test(x) ? x : x.split(' ').map((y) => `<kbd>${y}</kbd>`).join(' '))).join('')}</dt><dd>${t}</dd></div>`).join('')}</dl></section>`,
    };
    put(el, `<div class="pagehead"><h1>Settings</h1></div><p class="trouble" id="fail" hidden></p><div class="sides settings">${parts(PARTS, part, 'Parts of the settings')}<div>${page[part]()}</div></div>`);
    if (lost) fail($('#fail', el), 'Some settings could not be loaded.', lost, load);
  }
  /** Whoever asks for the keys is taken there. */
  function showKeys() {
    if (!toKeys) return;
    toKeys = false;
    $('#keys', el).focus({ preventScroll: true });
  }
  async function load() {
    try { health = await api('/api/health'); if (health.currency) setMoney(health.currency); lost = null; } catch (e) { lost = e; }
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
  const setCurrency = (what, body) => act(what, async () => { health.currency = (await api('/api/settings/currency', body)).currency; setMoney(health.currency); });
  const archive = (enabled) => act('The archive was not changed.', async () => { health.archive = (await api('/api/settings/archive', { enabled })).archive; });
  el.onchange = (e) => {
    const { limit } = e.target.dataset;
    if (limit) {
      const v = e.target.valueAsNumber;
      // Out of range goes back to the nearest number that works.
      const next = Number.isFinite(v) ? clamp(Math.round(v), Number(e.target.min), Number(e.target.max)) : health.alerts[limit];
      const was = health.alerts[limit];
      const [, , title, , unit] = ALERTS.find(([k]) => k === limit);
      e.target.value = next;
      void setAlert(limit, next).then((saved) => {
        if (saved && Number.isFinite(v) && Math.round(v) !== next) offer(`"${title}" takes ${e.target.min} to ${e.target.max} ${unit}, so it is now ${next}.`, 'Undo', () => setAlert(limit, was));
      });
    }
    // A choice that was not saved does not stay on screen as if it were.
    if (e.target.id === 'currency') void setCurrency('The currency was not changed.', { code: e.target.value }).then(() => { const s = $('#currency', el); if (alive && s) s.value = health.currency.code; });
    if (e.target.id === 'accept') $('#qon', el).disabled = !e.target.checked;
  };
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.copy) void copy(b.dataset.copy, b);
    else if (b.dataset.part) {
      part = b.dataset.part;
      history.replaceState(null, '', part === 'keys' ? '#/settings?keys' : `#/settings?part=${part}`);
      draw();
    }
    else if (b.dataset.alert) void setAlert(b.dataset.alert, health.alerts[b.dataset.alert] === null ? Number(b.dataset.or) : null);
    else if (b.dataset.t) { saved.set('theme', b.dataset.t); applyTheme(); draw(); }
    else if (b.id === 'qask') { asking = true; draw(); }
    else if (b.id === 'qno') { asking = false; draw(); }
    else if (b.id === 'qon' && $('#accept', el).checked) void setQuota(true);
    else if (b.id === 'qoff') void setQuota(false);
    else if (b.id === 'nserver') void notifications('Notifications were not changed.', '/api/settings/notifications', { enabled: !health.notifications.enabled });
    else if (b.id === 'rates') void setCurrency('Exchange rates were not changed.', { online: !health.currency.online });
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
  return { query: (q) => { part = partOf(q); toKeys = q.has('keys'); draw(); showKeys(); }, stop: () => { alive = false; if (permission) permission.onchange = null; } };
}
