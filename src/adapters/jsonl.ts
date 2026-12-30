import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { firstLineCompressed, isCompressed, readDecompressed } from './compressed.js';

const NL = 0x0a;

const BUDGET = 8 * 1024 * 1024;

/**
 * Reads the complete lines after `offset`, `maxBytes` at a time, stopping once the budget
 * (8 MiB, or maxBytes when larger) is used and a line has ended. A line still being written (no trailing \n) is held
 * back, and bytes are decoded only up to the last \n so a split UTF-8 character never decodes early.
 */
export async function readNewLines(
  path: string,
  offset: number,
  opts: { maxBytes?: number } = {},
): Promise<{ lines: string[]; newOffset: number }> {
  if (isCompressed(path)) return completeLines((await readDecompressed(path)).subarray(offset), offset);
  const chunkSize = Math.max(1, opts.maxBytes ?? BUDGET);
  const budget = Math.max(chunkSize, BUDGET);
  const fh = await open(path, 'r');
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    let pos = offset;
    let lastNl = -1; // index of the last \n within the collected bytes
    for (;;) {
      const want = chunkSize;
      const buf = Buffer.allocUnsafe(want);
      const { bytesRead } = await fh.read(buf, 0, want, pos);
      if (bytesRead === 0) break;
      const chunk = buf.subarray(0, bytesRead);
      const nl = chunk.lastIndexOf(NL);
      if (nl >= 0) lastNl = total + nl;
      chunks.push(chunk);
      total += bytesRead;
      pos += bytesRead;
      if (total >= budget && lastNl >= 0) break;
    }
    if (lastNl < 0) return { lines: [], newOffset: offset };
    const text = Buffer.concat(chunks, total).subarray(0, lastNl).toString('utf8');
    const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
    return { lines, newOffset: offset + lastNl + 1 };
  } finally {
    await fh.close();
  }
}

/** The complete lines of `bytes`, which start at `offset` in the file. */
function completeLines(bytes: Buffer, offset: number): { lines: string[]; newOffset: number } {
  const lastNl = bytes.lastIndexOf(NL);
  if (lastNl < 0) return { lines: [], newOffset: offset };
  const lines = bytes.subarray(0, lastNl).toString('utf8').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  return { lines, newOffset: offset + lastNl + 1 };
}

/** True when the byte just before `offset` is a newline (or offset is 0): the stored offset still sits on a line boundary. */
export async function endsLineAt(path: string, offset: number): Promise<boolean> {
  if (offset <= 0) return true;
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(1);
    const { bytesRead } = await fh.read(buf, 0, 1, offset - 1);
    return bytesRead === 1 && buf[0] === NL;
  } finally {
    await fh.close();
  }
}

/** sha1 hex of the first `length` bytes, used to notice a file that was replaced. */
export async function headFingerprint(path: string, length: number): Promise<string> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(Math.max(0, length));
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return createHash('sha1').update(buf.subarray(0, bytesRead)).digest('hex');
  } finally {
    await fh.close();
  }
}

/** The first complete line of a file, read in 64 KiB chunks; null when there is none yet. */
export function readFirstLine(file: string): string | null {
  if (isCompressed(file)) {
    try {
      return firstLineCompressed(file);
    } catch {
      return null;
    }
  }
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch {
    return null;
  }
  try {
    const chunks: Buffer[] = [];
    let pos = 0;
    for (;;) {
      const buf = Buffer.allocUnsafe(65536);
      const n = readSync(fd, buf, 0, buf.length, pos);
      if (n === 0) return null;
      const chunk = buf.subarray(0, n);
      const nl = chunk.indexOf(0x0a);
      if (nl >= 0) {
        chunks.push(chunk.subarray(0, nl));
        return Buffer.concat(chunks).toString('utf8');
      }
      chunks.push(chunk);
      pos += n;
    }
  } finally {
    closeSync(fd);
  }
}
