import { it, expect, beforeEach } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, writeFile, appendFile } from 'node:fs/promises';
import { readNewLines } from '../src/adapters/jsonl.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'ad-')); });
it('holds back a line until it ends', async () => {   // Review Focus 1
  const f = path.join(dir, 'a.jsonl');
  await writeFile(f, '{"a":1}\n{"b":');
  const r1 = await readNewLines(f, 0);
  expect(r1).toEqual({ lines: ['{"a":1}'], newOffset: 8 });
  await appendFile(f, '2}\n');
  expect(await readNewLines(f, r1.newOffset)).toEqual({ lines: ['{"b":2}'], newOffset: 16 });
});
it('decodes a multi-byte character split across chunks', async () => {   // Review Focus 1
  const f = path.join(dir, 'b.jsonl');
  const line = JSON.stringify({ t: 'café ☕ ünï' });
  await writeFile(f, line + '\n' + line + '\n');
  const r = await readNewLines(f, 0, { maxBytes: 7 });
  expect(r.lines).toEqual([line, line]);
});
it('strips CR and keeps empty lines for numbering', async () => {
  const f = path.join(dir, 'c.jsonl');
  await writeFile(f, '{"a":1}\r\n\r\n{"b":2}\r\n');
  expect((await readNewLines(f, 0)).lines).toEqual(['{"a":1}', '', '{"b":2}']);
});
it('reads a line longer than maxBytes whole', async () => {
  const f = path.join(dir, 'd.jsonl');
  const big = JSON.stringify({ x: 'y'.repeat(20_000) });
  await writeFile(f, big + '\n');
  expect((await readNewLines(f, 0, { maxBytes: 4096 })).lines).toEqual([big]);
});
it('fingerprints the first bytes of a file', async () => {
  const { headFingerprint } = await import('../src/adapters/jsonl.js');
  const f = path.join(dir, 'e.jsonl');
  await writeFile(f, 'abcdef');
  expect(await headFingerprint(f, 3)).toBe('a9993e364706816aba3e25717850c26c9cd0d89d'); // sha1("abc")
});
it('reads complete lines from a zstd-compressed log', async () => {
  const { zstdCompressSync } = await import('node:zlib');
  const f = path.join(dir, 'a.jsonl.zst');
  await writeFile(f, zstdCompressSync(Buffer.from('{"a":1}\n{"b":2}\n{"c":')));
  expect(await readNewLines(f, 0)).toEqual({ lines: ['{"a":1}', '{"b":2}'], newOffset: 16 });
  expect(await readNewLines(f, 8)).toEqual({ lines: ['{"b":2}'], newOffset: 16 });
});
