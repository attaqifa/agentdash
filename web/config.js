/** What Claude Code and Codex are set up with, for you and in one project. This page only reads. */
import { $, $$, api, big, day, esc, fail, plural, projectName, put, saved, well } from './lib.js';
import { morph } from './motion.js';

const SCOPE = { you: 'Everywhere', project: 'This project', local: 'This project, only you', 'built in': 'Built in' };
const TOOL = { claude: 'Claude Code', codex: 'Codex' };
const LISTS = [
  ['skill', 'Skills', 'At the start an agent sees only the name and the description. The whole text is read when the skill is used.'],
  ['agent', 'Subagents', 'Helpers with instructions of their own.'],
  ['command', 'Commands', 'Prompts you start with a slash.'],
  ['rules', 'Rule files', ''],
];

export function configScreen(el, { query }) {
  let project = query.get('project') ?? '';
  let harness = saved.get('config', 'claude') === 'codex' ? 'codex' : 'claude';
  let c = null;
  let alive = true;
  let run = 0;
  let from = null; // what opened the panel, to give the focus back
  el.innerHTML = `<div class="pagehead"><h1>Config</h1><div class="seg" id="ch" role="group" aria-label="Tool"><button data-h="claude">Claude Code</button><button data-h="codex">Codex</button></div></div>
    <p class="trouble" id="fail" hidden></p>
    <div class="filters"><select id="cp" aria-label="Project"><option value="">Without a project</option></select><p class="meta" id="cs">Reading your settings</p></div><div id="cfg"></div><aside class="side-p" id="doc" aria-label="File" tabindex="-1" hidden></aside>`;
  const where = (s) => `<td class="muted">${SCOPE[s]}</td>`;
  const table = (head, rows) => `<div class="scroll"><table class="rows"><thead><tr>${head.map((h) => `<th class="${h.startsWith('#') ? 'num' : ''}">${h.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const sheet = (title, count, text, body) => `<section class="sheet" data-key="${title}"><h2>${title}${count === null ? '' : ` <small class="muted">${count}</small>`}</h2>${text ? `<p class="meta">${text}</p>` : ''}${body}</section>`;
  const open = (d) => `<button class="lnk" data-doc="${esc(d.path)}" data-k="${esc(d.path)}" title="${esc(d.path)}">${esc(d.name)}</button>`;

  function draw() {
    for (const b of $$('#ch button', el)) b.setAttribute('aria-pressed', b.dataset.h === harness);
    if (!c) return;
    const h = c.harnesses.find((x) => x.harness === harness);
    if (!h.found && !h.docs.length) { morph($('#cfg', el), `<section class="sheet"><p class="empty">${TOOL[harness]} was not found at <span class="mono">${esc(h.home)}</span>.</p></section>`); return; }
    const of = (kind) => h.docs.filter((d) => d.kind === kind);
    const start = of('instructions');
    let o = h.problems.length ? `<section class="sheet" data-key="problems"><h2>Could not be read</h2>${h.problems.map((p) => `<p class="bad">${esc(p)}</p>`).join('')}</section>` : '';
    o += sheet('Main settings', null, '', `<dl class="facts3">${h.facts.map((f) => `<div><dt>${esc(f.name)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>`);
    o += sheet('Instructions', start.length, start.length ? `Every session starts with these: about ${big(start.reduce((n, d) => n + d.tokens, 0))} tokens${c.project ? '' : ', and those of the project'}.` : '', start.length ? table(['File', 'Where', '#Lines', '#Tokens, about'], start.map((d) => `<tr data-key="${esc(d.path)}"><td class="w">${open(d)}</td>${where(d.scope)}<td class="num" data-l="lines">${d.lines}</td><td class="num" data-l="tokens">${big(d.tokens)}</td></tr>`)) : '<p class="empty">No instruction file here.</p>');
    o += sheet('MCP servers', h.servers.length, h.servers.length ? `Addresses are shortened and keys are left out. Calls are from the last ${c.days} days.` : '', h.servers.length ? table(['Server', 'Runs', 'Where', '#Calls', 'Last used'], h.servers.map((s, i) => `<tr data-key="${i} ${esc(s.name)}"><td><b>${esc(s.name)}</b>${s.enabled ? '' : '<small class="bad">Turned off</small>'}</td><td class="w"><span class="mono">${esc(s.target)}</span>${s.secrets.length ? `<small title="${esc(s.secrets.join(', '))}">With ${esc(s.secrets.slice(0, 3).join(', '))}${s.secrets.length > 3 ? ` and ${s.secrets.length - 3} more` : ''}</small>` : ''}</td>${where(s.scope)}<td class="num" data-l="calls">${s.calls.toLocaleString('en-US')}</td><td>${s.lastMs ? day(s.lastMs) : `<span class="muted">Not in ${c.days} days</span>`}</td></tr>`)) : '<p class="empty">None in the settings files.</p>');
    for (const [kind, title, text] of LISTS) {
      const l = of(kind);
      if (l.length) o += sheet(title, l.length, text, table(['Name', 'What it is for', 'Where', '#Tokens, about'], l.map((d) => `<tr data-key="${esc(d.path)}"><td>${open(d)}</td><td class="w">${esc(d.description) || '<span class="muted">No description</span>'}</td>${where(d.scope)}<td class="num" data-l="tokens">${big(d.tokens)}</td></tr>`)));
    }
    // One program often listens to many events; then it is one row.
    const hooks = new Map();
    for (const k of h.hooks) {
      const id = `${k.scope}|${k.matcher}|${k.run}`;
      if (hooks.has(id)) hooks.get(id).events.push(k.event); else hooks.set(id, { ...k, events: [k.event] });
    }
    if (h.hooks.length) o += sheet('Hooks', hooks.size, 'Programs that run by themselves when something happens.', table(['When', 'Only for', 'Runs', 'Where'], [...hooks.values()].map((k, i) => `<tr data-key="hook${i}"><td class="w">${esc([...new Set(k.events)].join(', '))}</td><td>${k.matcher && k.matcher !== '*' ? `<span class="mono">${esc(k.matcher)}</span>` : '<span class="muted">Everything</span>'}</td><td class="w mono">${esc(k.run)}</td>${where(k.scope)}</tr>`)));
    if (h.rules.length) o += sheet('Permissions', h.rules.length, '', table(['', 'Rule', 'Where'], h.rules.map((r, i) => `<tr data-key="rule${i}"><td>${{ allow: 'Allowed', ask: 'Asks first', deny: '<span class="bad">Forbidden</span>' }[r.effect]}</td><td class="w mono">${esc(r.rule)}</td>${where(r.scope)}</tr>`)));
    if (h.plugins.length) o += sheet('Plugins', h.plugins.length, '', table(['Plugin', 'State', 'Where'], h.plugins.map((p, i) => `<tr data-key="plugin${i}"><td class="w">${esc(p.name)}</td><td>${p.enabled ? 'On' : '<span class="muted">Off</span>'}</td>${where(p.scope)}</tr>`)));
    morph($('#cfg', el), o);
  }
  async function load() {
    const mine = ++run;
    try {
      const v = await api(`/api/configuration?project=${encodeURIComponent(project)}`);
      if (!alive || mine !== run) return;
      c = v;
      const pick = $('#cp', el);
      if (put(pick, `<option value="">Without a project</option>${c.projects.map((p) => `<option value="${esc(p)}">${esc(projectName(p))}</option>`).join('')}`) || pick.value !== (c.project ?? '')) pick.value = c.project ?? '';
      put($('#cs', el), 'agentdash only reads these files. Change them in the tool itself or in an editor.');
      draw();
      well($('#fail', el));
    } catch (e) {
      if (!alive || mine !== run) return;
      if (!c) put($('#cs', el), '');
      fail($('#fail', el), 'Your settings could not be read.', e, load);
    }
  }
  const panel = $('#doc', el);
  function close() {
    if (panel.hidden) return false;
    panel.hidden = true;
    from?.focus();
    return true;
  }
  async function show(button) {
    const file = button.dataset.doc;
    from = button;
    panel.hidden = false;
    put(panel, `<div class="hd"><h2>${esc(button.textContent)}</h2><button class="btn" id="docx">Close</button></div><p class="meta mono">${esc(file)}</p><pre id="doct">Reading</pre>`);
    panel.focus({ preventScroll: true });
    const read = async () => {
      try {
        const d = await api(`/api/configuration/text?project=${encodeURIComponent(project)}&path=${encodeURIComponent(file)}`);
        if (from === button) $('#doct', panel).textContent = d.text + (d.cut ? '\n\n(The rest is left out here.)' : '');
      } catch (e) { if (from === button) { const box = $('#doct', panel); box._html = null; fail(box, 'This file could not be read.', e, read); } }
    };
    await read();
  }
  $('#cp', el).onchange = (e) => {
    project = e.target.value;
    history.replaceState(null, '', `#/config${project ? `?project=${encodeURIComponent(project)}` : ''}`);
    close();
    void load();
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.h) { harness = b.dataset.h; saved.set('config', harness); close(); draw(); }
    else if (b.dataset.doc) void show(b);
    else if (b.id === 'docx') close();
  });
  // Settings change in an editor, so look again when you come back from it.
  const back = () => { if (!document.hidden) void load(); };
  document.addEventListener('visibilitychange', back);
  draw();
  void load();
  return { stop: () => { alive = false; document.removeEventListener('visibilitychange', back); }, query: (q) => { project = q.get('project') ?? ''; close(); void load(); }, key: (e) => { if (e.key === 'Escape' && close()) e.preventDefault(); } };
}
