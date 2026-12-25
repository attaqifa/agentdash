import { it, expect } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { showToast, toastXml } from '../src/notify/toast.js';

const toast = { title: 'Claude needs your OK', body: 'Fix <a> & "b" \u00e9 \u{1F600}\u0001', url: 'http://127.0.0.1:4/#/s/claude%3Aa' };

it('escapes everything from a session and stays ASCII', () => {
  const xml = toastXml(toast);
  expect(xml).toContain('<text>Fix &lt;a&gt; &amp; &quot;b&quot; &#233; &#128512;</text>');
  expect(xml).toContain('launch="http://127.0.0.1:4/#/s/claude%3Aa"');
  expect(/^[\x20-\x7e]*$/.test(xml)).toBe(true);
});

const fake = (code: number, seen: { args: string[]; stdin: string }) => ((_cmd: string, args: string[]) => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough() });
  seen.args = args;
  child.stdin.on('data', (c) => { seen.stdin += c; });
  child.stdin.on('end', () => child.emit('close', code));
  return child;
}) as never;

it('passes the toast on stdin, never on the command line', async () => {
  const seen = { args: [] as string[], stdin: '' };
  await showToast(toast, fake(0, seen));
  expect(seen.stdin).toBe(toastXml(toast));
  expect(seen.args.join(' ')).not.toContain('needs your OK');
});

it('fails when PowerShell fails', async () => {
  await expect(showToast(toast, fake(1, { args: [], stdin: '' }))).rejects.toThrow('PowerShell 1');
});
