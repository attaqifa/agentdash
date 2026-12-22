import { it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { LineReader, LogRemoved } from '../src/content/lines.js';

let file: string; let reader: LineReader;
beforeEach(() => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ad-lines-')), 'log.jsonl');
  reader = new LineReader();
});

it('reads lines by number, with CRLF and characters of several bytes', async () => {
  fs.writeFileSync(file, 'one\r\ndüa 🚦\n\nfour\nhalf');
  expect(await reader.count(file)).toBe(4);
  expect(await reader.read(file, 1, 2)).toEqual(['one', 'düa 🚦']);
  expect(await reader.read(file, 3, 99)).toEqual(['', 'four']);
  expect(await reader.read(file, 5, 9)).toEqual([]);
});
it('sees lines added later, and starts over when the log was replaced', async () => {
  fs.writeFileSync(file, 'a\nb');
  expect(await reader.read(file, 1, 9)).toEqual(['a']);
  fs.appendFileSync(file, 'b\nc\n');
  expect(await reader.read(file, 1, 9)).toEqual(['a', 'bb', 'c']);
  fs.writeFileSync(file, 'x\n');
  expect(await reader.read(file, 1, 9)).toEqual(['x']);
});
it('stops near the byte limit but always returns a line', async () => {
  fs.writeFileSync(file, ('y'.repeat(100) + '\n').repeat(50));
  expect((await reader.read(file, 1, 50, 1000)).length).toBeLessThanOrEqual(9);
  expect(await reader.read(file, 1, 50, 10)).toHaveLength(1);
});
it('follows a log that Codex compressed', async () => {
  fs.writeFileSync(file, 'a\nb\n');
  await reader.count(file);
  fs.writeFileSync(`${file}.zst`, zstdCompressSync(Buffer.from('a\nb\nc\n')));
  fs.rmSync(file);
  expect(await reader.read(file, 2, 3)).toEqual(['b', 'c']);
});
it('says when the log is gone', async () => {
  await expect(reader.read(file, 1, 1)).rejects.toBeInstanceOf(LogRemoved);
});
