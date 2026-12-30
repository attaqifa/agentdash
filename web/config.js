/** What Claude Code and Codex are set up with, for you and in one project. This page only reads. */
import { $, $$, api, big, day, esc, fail, parts, projectName, put, saved, well } from './lib.js';
import { morph } from './motion.js';

const SCOPE = { you: 'Everywhere', project: 'This project', local: 'This project, only you', 'built in': 'Built in' };
const TOOL = { claude: 'Claude Code', codex: 'Codex' };
/** What each main setting decides, in a sentence. */
const MEANS = {
  Model: 'Answers when you do not pick another one.',
  Reasoning: 'How long the model thinks before it answers.',
  'Asks before it acts': 'Whether you have to say OK before it changes files or runs commands.',
  Sandbox: 'What its commands may touch on this computer.',
  'Keeps its history': 'Older conversations are deleted by Claude Code.',
  'Status line': 'A program that fills the line under your prompt.',
  Hooks: 'Programs that run by themselves.',
  'Trusted folders': 'Folders you told Codex it can trust.',
  'This folder': 'Whether you told Codex it can trust this project.',
};
/** The kinds of files, each with its drawing, its name and what it is. */
const LISTS = [
  ['skill', 'book', 'Skills', 'Know-how for one kind of task. The agent opens a skill by itself when your request fits its description.'],
  ['agent', 'people', 'Subagents', 'Helpers with instructions of their own. The agent hands them a part of the work.'],
  ['command', 'slash', 'Commands', 'Prompts you saved. You start one by typing / and its name.'],
  ['rules', 'page', 'Rule files', ''],
];
const RULES = { claude: 'More instructions, split over several files.', codex: 'Which commands Codex may run.' };
/** A session from left to right. Each part lights up where it plays a role, with a word on what happens there. */
const STAGES = ['Session starts', 'You send a prompt', 'Agent works', 'Answer is ready'];
const ROLE = {
  instructions: ['Read in full'],
  skill: ['Sees name and description', '', 'Opens the ones that fit'],
  servers: ['Connects', '', 'Uses their tools'],
  agent: ['', '', 'Hands over work'],
  command: ['', 'You type / and the name'],
  permissions: ['', '', 'Checked before each action'],
  plugins: ['Loaded'],
};
/** The moments a hook can listen to that are not in the middle of the work. */
const MOMENT = { SessionStart: 0, UserPromptSubmit: 1, Stop: 3, SessionEnd: 3 };

export function configScreen(el, { query }) {
  let project = query.get('project') ?? '';
  let harness = saved.get('config', 'claude') === 'codex' ? 'codex' : 'claude';
  let c = null;
  let alive = true;
  let run = 0;
  let part = saved.get('configpart', 'main');
  let from = null; // what opened the panel, to give the focus back
  el.innerHTML = `<div class="pagehead"><h1>Config</h1><div class="seg" id="ch" role="group" aria-label="Tool"><button data-h="claude">Claude Code</button><button data-h="codex">Codex</button></div></div>
    <p class="trouble" id="fail" hidden></p>
    <div class="filters"><label class="pick" for="cp">Show settings for</label><select id="cp"><option value="">All projects</option></select><p class="meta" id="cs">Reading your settings</p></div><div id="cfg"></div><aside class="side-p" id="doc" aria-label="File" tabindex="-1" hidden></aside>`;
  const stages = (role, over = '') => `<figure class="moments"><figcaption>${over || 'When it is used in a session'}</figcaption><ol>${STAGES.map((n, i) => `<li class="${role[i] ? 'on' : ''}"><b>${n}</b><small>${role[i] ? esc(role[i]) : ''}</small></li>`).join('')}</ol></figure>`;
  /** Where a thing is set is only worth a column when there is more than one answer. */
  const places = (list) => new Set(list.map((x) => x.scope)).size > 1;
  const where = (s, show) => (show ? `<td class="muted">${SCOPE[s]}</td>` : '');
  const size = (d, top) => `<td class="barc"><i style="width:${(d.tokens / top) * 100}%"></i></td><td class="num" data-l="tokens">${big(d.tokens)}</td>`;
  /** One thing alone has nothing to be compared with, so it gets no bar. */
  const largest = (l) => (l.length < 2 ? Infinity : Math.max(1, ...l.map((d) => d.tokens)));
  const table = (head, rows) => `<div class="scroll"><table class="rows"><thead><tr>${head.map((h) => `<th class="${h.startsWith('#') ? 'num' : ''}">${h.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const sheet = (title, text, role, body) => `<section class="sheet" data-key="${title}"><h2>${title}</h2>${text ? `<p class="meta">${text}</p>` : ''}${role ? stages(role) : ''}${body}</section>`;
  const open = (d) => `<button class="lnk" data-doc="${esc(d.path)}" data-k="${esc(d.path)}" title="${esc(d.path)}">${esc(d.name)}</button>`;

  function draw() {
    for (const b of $$('#ch button', el)) b.setAttribute('aria-pressed', b.dataset.h === harness);
    if (!c) return;
    const h = c.harnesses.find((x) => x.harness === harness);
    if (!h.found && !h.docs.length) { morph($('#cfg', el), `<section class="sheet"><p class="empty">${TOOL[harness]} was not found at <span class="mono">${esc(h.home)}</span>.</p></section>`); return; }
    const of = (kind) => h.docs.filter((d) => d.kind === kind);
    const start = of('instructions');
    // One program often listens to many events; then it is one row.
    const hooks = new Map();
    for (const k of h.hooks) {
      const id = `${k.scope}|${k.matcher}|${k.run}`;
      if (hooks.has(id)) hooks.get(id).events.push(k.event); else hooks.set(id, { ...k, events: [k.event] });
    }
    const list = [['main', 'sliders', 'Main settings'], ['instructions', 'page', 'Instructions', start.length], ['servers', 'plug', 'MCP servers', h.servers.length],
      ...LISTS.map(([kind, sign, name]) => [kind, sign, name, of(kind).length]).filter((x) => x[3]),
      ...[['hooks', 'bolt', 'Hooks', hooks.size], ['permissions', 'shield', 'Permissions', h.rules.length], ['plugins', 'puzzle', 'Plugins', h.plugins.length]].filter((x) => x[3])];
    // The other tool or project may not have the part that was open.
    const at = list.some((x) => x[0] === part) ? part : 'main';
    const body = {
      main: () => sheet('Main settings', '', null, `<dl class="means">${h.facts.map((f) => `<div><dt>${esc(f.name)}${MEANS[f.name] ? `<small>${MEANS[f.name]}</small>` : ''}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>`),
      instructions: () => {
        const many = places(start);
        const top = largest(start);
        return sheet('Instructions', `What you want ${TOOL[harness]} to know every time, such as how you work and what to avoid.${c.project ? '' : ' A project can add its own; pick one above to see them.'}`, ROLE.instructions, start.length ? table(['File', ...(many ? ['Applies to'] : []), '#Lines', '', '#Size in tokens'], start.map((d) => `<tr data-key="${esc(d.path)}"><td class="w">${open(d)}</td>${where(d.scope, many)}<td class="num" data-l="lines">${d.lines}</td>${size(d, top)}</tr>`)) : '<p class="empty">No instruction file here.</p>');
      },
      servers: () => {
        const many = places(h.servers);
        const top = Math.max(1, ...h.servers.map((s) => s.calls));
        return sheet('MCP servers', 'Services and programs that give the agent more tools, such as a browser or a database.', ROLE.servers, h.servers.length ? `${table(['Server', 'Address or program', ...(many ? ['Applies to'] : []), '', `#Used in ${c.days} days`, 'Last used'], h.servers.map((s, i) => `<tr data-key="${i} ${esc(s.name)}"><td><b>${esc(s.name)}</b>${s.enabled ? '' : '<small class="bad">Turned off</small>'}</td><td class="w"><span class="mono">${esc(s.target)}</span>${s.secrets.length ? `<small title="${esc(s.secrets.join(', '))}">With ${esc(s.secrets.slice(0, 3).join(', '))}${s.secrets.length > 3 ? ` and ${s.secrets.length - 3} more` : ''}</small>` : ''}</td>${where(s.scope, many)}<td class="barc"><i style="width:${(s.calls / top) * 100}%"></i></td><td class="num" data-l="calls">${s.calls.toLocaleString('en-US')}</td><td>${s.lastMs ? day(s.lastMs) : '<span class="muted">Not lately</span>'}</td></tr>`))}<p class="meta">Addresses are shortened, and keys are shown by name only.</p>` : '<p class="empty">None in the settings files.</p>');
      },
      hooks: () => {
        const all = [...hooks.values()];
        const many = places(all);
        const role = ['', '', '', ''].map((_, i) => [...new Set(h.hooks.map((k) => k.event).filter((e) => (MOMENT[e] ?? 2) === i))]).map((l) => (l.length > 3 ? `${l.length} events` : l.join(', ')));
        return sheet('Hooks', 'Programs that run by themselves when something happens in a session.', role, table(['When', 'Only for', 'Runs', ...(many ? ['Applies to'] : [])], all.map((k, i) => `<tr data-key="hook${i}"><td class="w">${esc([...new Set(k.events)].join(', '))}</td><td>${k.matcher && k.matcher !== '*' ? `<span class="mono">${esc(k.matcher)}</span>` : '<span class="muted">Everything</span>'}</td><td class="w mono">${esc(k.run)}</td>${where(k.scope, many)}</tr>`)));
      },
      permissions: () => {
        const many = places(h.rules);
        return sheet('Permissions', 'What the agent may do without asking, what it must ask for, and what it may never do.', ROLE.permissions, table(['', 'Rule', ...(many ? ['Applies to'] : [])], h.rules.map((r, i) => `<tr data-key="rule${i}"><td>${{ allow: 'Allowed', ask: 'Asks first', deny: '<span class="bad">Forbidden</span>' }[r.effect]}</td><td class="w mono">${esc(r.rule)}</td>${where(r.scope, many)}</tr>`)));
      },
      plugins: () => {
        const many = places(h.plugins);
        return sheet('Plugins', 'Packages that can bring skills, commands, hooks and servers along. What is inside is not listed here.', ROLE.plugins, table(['Plugin', 'State', ...(many ? ['Applies to'] : [])], h.plugins.map((p, i) => `<tr data-key="plugin${i}"><td class="w">${esc(p.name)}</td><td>${p.enabled ? 'On' : '<span class="muted">Off</span>'}</td>${where(p.scope, many)}</tr>`)));
      },
    };
    for (const [kind, , title, text] of LISTS) body[kind] = () => {
      const l = of(kind);
      const many = places(l);
      const top = largest(l);
      const role = kind !== 'rules' ? ROLE[kind] : harness === 'claude' ? ROLE.instructions : ROLE.permissions;
      return sheet(title, text || RULES[harness], role, table(['Name', ...(kind === 'rules' ? [] : ['What it is for']), ...(many ? ['Applies to'] : []), '', '#Size in tokens'], l.map((d) => `<tr data-key="${esc(d.path)}"><td class="${kind === 'rules' ? 'w' : ''}">${open(d)}</td>${kind === 'rules' ? '' : `<td class="w"><span class="two-lines" title="${esc(d.description)}">${esc(d.description) || '<span class="muted">No description</span>'}</span></td>`}${where(d.scope, many)}${size(d, top)}</tr>`)));
    };
    const o = `${h.problems.length ? `<section class="sheet" data-key="problems"><h2>Could not be read</h2>${h.problems.map((p) => `<p class="bad">${esc(p)}</p>`).join('')}</section>` : ''}<div class="sides" data-key="split">${parts(list, at, 'Parts of the setup')}<div>${body[at]()}</div></div>`;
    morph($('#cfg', el), o);
  }
  async function load() {
    const mine = ++run;
    try {
      const v = await api(`/api/configuration?project=${encodeURIComponent(project)}`);
      if (!alive || mine !== run) return;
      c = v;
      const pick = $('#cp', el);
      if (put(pick, `<option value="">All projects</option>${c.projects.map((p) => `<option value="${esc(p)}">${esc(projectName(p))}</option>`).join('')}`) || pick.value !== (c.project ?? '')) pick.value = c.project ?? '';
      put($('#cs', el), 'You can only look here. To change something, use the tool itself or an editor.');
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
    if (b.dataset.part) { part = b.dataset.part; saved.set('configpart', part); close(); draw(); }
    else if (b.dataset.h) { harness = b.dataset.h; saved.set('config', harness); close(); draw(); }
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
