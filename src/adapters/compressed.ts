import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { constants, zstdDecompressSync } from 'node:zlib';

/** Codex compresses finished rollouts to `.jsonl.zst`. Such a file is written once, so it is read whole. */
export function isCompressed(path: string): boolean {
  return path.endsWith('.zst');
}

/** The decompressed bytes of a `.zst` log. */
export async function readDecompressed(path: string): Promise<Buffer> {
  return zstdDecompressSync(await readFile(path));
}

/** The decompressed bytes of a `.zst` log, synchronously (for listing files). */
export function readDecompressedSync(path: string): Buffer {
  return zstdDecompressSync(readFileSync(path));
}

/**
 * The first complete line of a `.zst` log, or null when it has none. Decompresses only the first
 * `chunk` bytes when the line ends inside them (zstd can flush a partial frame), else the whole file.
 */
export function firstLineCompressed(path: string, chunk = 65536): string | null {
  const fd = openSync(path, 'r');
  let head: Buffer;
  try {
    const buf = Buffer.alloc(chunk);
    head = buf.subarray(0, readSync(fd, buf, 0, chunk, 0));
  } finally {
    closeSync(fd);
  }
  try {
    const out = zstdDecompressSync(head, { finishFlush: constants.ZSTD_e_flush });
    const nl = out.indexOf(0x0a);
    if (nl >= 0) return out.subarray(0, nl).toString('utf8');
  } catch {
    /* fall through to the whole file */
  }
  const all = readDecompressedSync(path);
  const nl = all.indexOf(0x0a);
  return nl < 0 ? null : all.subarray(0, nl).toString('utf8');
}
