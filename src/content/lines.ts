import { existsSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { isCompressed, readDecompressed } from '../adapters/compressed.js';

const NL = 0x0a;
const CHUNK = 4 * 1024 * 1024;
const MAX_FILES = 8;
/** Decompressed logs are kept in memory up to this much together. */
const MAX_HELD = 128 * 1024 * 1024;

interface Entry {
  size: number;
  mtimeMs: number;
  /** Byte offset of the start of every complete line, plus the end of the last one. */
  starts: number[];
  /** The whole text, only for a compressed log. */
  bytes: Buffer | null;
}

/** The log is no longer on disk. */
export class LogRemoved extends Error {}

/** Reads single lines out of large logs. It remembers where lines start, so a second read costs only those lines. */
export class LineReader {
  private readonly files = new Map<string, Entry>();

  private async entry(path: string): Promise<Entry> {
    let st;
    try {
      st = await stat(path);
    } catch {
      this.files.delete(path);
      throw new LogRemoved(path);
    }
    const old = this.files.get(path);
    this.files.delete(path);
    let e: Entry;
    if (old && old.size === st.size && old.mtimeMs === st.mtimeMs) e = old;
    else if (isCompressed(path)) {
      const bytes = await readDecompressed(path);
      e = { size: st.size, mtimeMs: st.mtimeMs, starts: [0], bytes };
      addStarts(e.starts, bytes, 0);
    } else {
      // A log only grows at its end. When it shrank it was replaced, so nothing known about it holds.
      const starts = old && old.size <= st.size ? old.starts : [0];
      await scan(path, starts);
      e = { size: st.size, mtimeMs: st.mtimeMs, starts, bytes: null };
    }
    this.files.set(path, e); // last in the map means most recently used
    let held = 0;
    for (const [p, f] of [...this.files].reverse()) {
      held += f.bytes?.length ?? 0;
      if (p !== path && held > MAX_HELD) this.files.delete(p);
    }
    while (this.files.size > MAX_FILES) this.files.delete(this.files.keys().next().value!);
    return e;
  }

  /** How many complete lines the log has. */
  async count(path: string): Promise<number> {
    return (await this.entry(this.where(path))).starts.length - 1;
  }

  /** Lines `from` to `to`, counted from 1 and both included, up to about `maxBytes` but at least one line. */
  async read(path: string, from: number, to: number, maxBytes = Infinity): Promise<string[]> {
    const file = this.where(path);
    const { starts, bytes } = await this.entry(file);
    const first = Math.max(1, from) - 1;
    let last = Math.min(to, starts.length - 1);
    if (first >= last) return [];
    while (last - 1 > first && starts[last]! - starts[first]! > maxBytes) last = first + Math.max(1, Math.floor((last - first) / 2));
    const a = starts[first]!;
    const b = starts[last]!;
    let buf: Buffer;
    if (bytes) buf = bytes.subarray(a, b);
    else {
      buf = Buffer.allocUnsafe(b - a);
      const fh = await open(file, 'r');
      try {
        const { bytesRead } = await fh.read(buf, 0, buf.length, a);
        buf = buf.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
    }
    return buf.toString('utf8').replace(/\r?\n$/, '').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  }

  /** Codex compresses finished logs, so the plain file the index knows may now be a .zst file. */
  private where(path: string): string {
    return !isCompressed(path) && !existsSync(path) && existsSync(`${path}.zst`) ? `${path}.zst` : path;
  }
}

function addStarts(starts: number[], chunk: Buffer, at: number): void {
  for (let i = chunk.indexOf(NL); i >= 0; i = chunk.indexOf(NL, i + 1)) starts.push(at + i + 1);
}

/** Adds the line starts after the last known one. */
async function scan(path: string, starts: number[]): Promise<void> {
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    let pos = starts.at(-1)!;
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
      if (bytesRead === 0) return;
      addStarts(starts, buf.subarray(0, bytesRead), pos);
      pos += bytesRead;
    }
  } finally {
    await fh.close();
  }
}
