import { it, expect } from 'vitest';
import http from 'node:http';
import path from 'node:path';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { installRunner, runScript } from './runner-helper.js';

const TOKEN = 'a'.repeat(64);
const src = (p: string) => readFileSync(path.join(import.meta.dirname, '..', 'src', p), 'utf8').replace(/\r/g, '');
const payload = (o: Record<string, unknown>) => JSON.stringify({ session_id: 's1', turn_id: 't1', cwd: 'C:\\work', ...o });
async function listen(handler: http.RequestListener) {
  const s = http.createServer(handler);
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return { port: (s.address() as AddressInfo).port, close: () => { s.closeAllConnections(); s.close(); } };
}

it('spools an event when the server is off, without the prompt text', async () => {
  const r = installRunner('hook', { port: 1, token: TOKEN });
  const x = await runScript(r.script, ['codex'], payload({ hook_event_name: 'UserPromptSubmit', prompt: 'my secret plan' }));
  expect(x).toMatchObject({ code: 0, out: '', err: '' });
  expect(r.spool()).toHaveLength(1);
  expect(r.spool()[0]).not.toContain('secret plan');
  expect(JSON.parse(r.spool()[0]!)).toMatchObject({ v: 1, harness: 'codex', event: 'UserPromptSubmit', sessionId: 's1', turnId: 't1' });
}, 15_000);
it('forwards only the allowed fields', async () => {
  const r = installRunner('hook');
  await runScript(r.script, ['codex'], payload({
    hook_event_name: 'PermissionRequest', tool_name: 'shell', transcript_path: 'x', last_assistant_message: 'reply',
    tool_input: { command: 'deploy --token abc123secretvalue ' + 'x'.repeat(900), description: 'why' } }));
  const e = JSON.parse(r.spool()[0]!);
  expect(Object.keys(e).sort()).toEqual(['at', 'command', 'event', 'harness', 'sessionId', 'tool', 'turnId', 'v']);
  expect(e.command).toHaveLength(500);
  expect(e.command).not.toContain('abc123secretvalue');
  await runScript(r.script, ['codex'], payload({ hook_event_name: 'PostToolUse', tool_name: 'shell', tool_input: { command: 'ls' }, tool_response: 'output' }));
  expect(r.spool().map((s) => JSON.parse(s)).find((x) => x.event === 'PostToolUse').command).toBeUndefined();
});
it('handles tool output larger than a megabyte', async () => {
  const r = installRunner('hook');
  await runScript(r.script, ['codex'], payload({ tool_response: 'x'.repeat(3_000_000), hook_event_name: 'PostToolUse' }));
  expect(r.spool()).toHaveLength(1);
});
it('exits quietly on garbage', async () => {
  const r = installRunner('hook');
  for (const bad of ['not json', '', 'null', '{}', '{"hook_event_name":"Stop"}']) {
    expect(await runScript(r.script, ['codex'], bad)).toMatchObject({ code: 0, out: '', err: '' });
  }
  expect(r.spool()).toEqual([]);
});
it('posts to the running port with the token, and spools nothing', async () => {
  const got: Array<{ url?: string; auth?: string; body: any }> = [];
  const s = await listen((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => { got.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b) }); res.writeHead(204).end(); });
  });
  try {
    const r = installRunner('hook', { port: 1, token: TOKEN });
    writeFileSync(path.join(r.dir, 'run.json'), JSON.stringify({ port: s.port, pid: 1 }));
    expect((await runScript(r.script, ['codex'], payload({ hook_event_name: 'Stop' }))).code).toBe(0);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ url: '/api/hook', auth: `Bearer ${TOKEN}`, body: { event: 'Stop', sessionId: 's1' } });
    expect(r.spool()).toEqual([]);
  } finally { s.close(); }
});
it('gives up on a server that never answers', async () => {
  const s = await listen(() => {});
  try {
    const r = installRunner('hook', { port: s.port, token: TOKEN });
    const x = await runScript(r.script, ['codex'], payload({ hook_event_name: 'Stop' }));
    expect(x.code).toBe(0);
    expect(x.ms).toBeLessThan(2000);
    expect(r.spool()).toHaveLength(1);
  } finally { s.close(); }
});
it('stops adding to a full spool', async () => {
  const r = installRunner('hook');
  const dir = path.join(r.dir, 'spool');
  mkdirSync(dir);
  for (let i = 0; i < 2000; i++) writeFileSync(path.join(dir, `${i}.json`), '');
  await runScript(r.script, ['codex'], payload({ hook_event_name: 'Stop' }));
  expect(readdirSync(dir)).toHaveLength(2000);
}, 20_000);
it('needs nothing but Node, so the file can be copied alone', () => {
  for (const f of readdirSync(path.join(import.meta.dirname, '..', 'src', 'runners'))) {
    const from = [...src(`runners/${f}`).matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]!);
    expect(from.length).toBeGreaterThan(0);
    expect(from.filter((m) => !m.startsWith('node:'))).toEqual([]);
  }
});
it('masks with the same patterns as the index', () => {
  const block = (s: string) => /const PRIVATE_KEY[\s\S]*?\n\];/.exec(s)![0];
  expect(block(src('runners/hook.ts'))).toBe(block(src('model/mask.ts')));
});
