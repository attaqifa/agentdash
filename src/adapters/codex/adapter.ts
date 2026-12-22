import path from 'node:path';
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import type { Adapter, SourceFile } from '../../model/types.js';
import { firstLineCompressed, isCompressed } from '../compressed.js';
import { createCodexParser, type CodexState } from './parse.js';

const ROLLOUT = /^rollout-.*\.jsonl(?:\.zst)?$/;
const TRAILING_UUID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(?:\.zst)?$/i;

interface ThreadInfo {
  id: string;
  parent?: string;
}

function walk(dir: string, out: string[]): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    const p = path.join(dir, n);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(p, out);
    else if (ROLLOUT.test(n)) out.push(p);
  }
}

/** The first complete line of a file, read in 64 KiB chunks; null when there is none yet. */
function readFirstLine(file: string): string | null {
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

function fallbackId(file: string): string {
  const m = TRAILING_UUID.exec(path.basename(file));
  return m ? m[1]!.toLowerCase() : path.basename(file).replace(/\.jsonl(?:\.zst)?$/, '');
}

function threadOf(file: string): ThreadInfo | null {
  const first = readFirstLine(file);
  if (first === null) return null;
  try {
    const o = JSON.parse(first);
    if (o?.type === 'session_meta' && typeof o.payload?.id === 'string') {
      const parent = typeof o.payload.parent_thread_id === 'string' ? o.payload.parent_thread_id : undefined;
      return { id: o.payload.id, ...(parent ? { parent } : {}) };
    }
  } catch {
    // not JSON: fall back to the file name
  }
  return { id: fallbackId(file) };
}

/** Codex rollouts under `home` (CODEX_HOME or ~/.codex). A thread tree is one session keyed by its root. */
export function createCodexAdapter(home: string): Adapter {
  const cache = new Map<string, ThreadInfo>();
  const dirs = [path.join(home, 'sessions'), path.join(home, 'archived_sessions')];
  return {
    harness: 'codex',
    root: home,
    detect: () => dirs.some((d) => existsSync(d)),
    listFiles(): SourceFile[] {
      let paths: string[] = [];
      for (const d of dirs) walk(d, paths);
      // While Codex compresses a rollout both copies can exist for a moment: read the plain one.
      const listed = new Set(paths);
      paths = paths.filter((p) => !(isCompressed(p) && listed.has(p.slice(0, -'.zst'.length))));
      const infos = new Map<string, ThreadInfo>();
      for (const p of paths) {
        let info = cache.get(p);
        if (!info) {
          const read = threadOf(p);
          info = read ?? { id: fallbackId(p) };
          if (read) cache.set(p, read);
        }
        infos.set(p, info);
      }
      const parents = new Map<string, string | undefined>();
      for (const i of infos.values()) if (!parents.has(i.id) || i.parent) parents.set(i.id, i.parent);
      const rootOf = (id: string): string => {
        const seen = new Set<string>([id]);
        let cur = id;
        for (;;) {
          const parent = parents.get(cur);
          if (parent === undefined) return cur;
          if (!parents.has(parent)) return parent;
          if (seen.has(parent)) return [...seen].sort()[0]!; // a cycle: pick one stable root for all of it
          seen.add(parent);
          cur = parent;
        }
      };
      const out: SourceFile[] = [];
      for (const [p, info] of infos) {
        const root = rootOf(info.id);
        out.push({ path: p, harness: 'codex', sessionKey: root, agentKey: info.id === root ? '' : info.id });
      }
      return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
    },
    createParser(file, saved) {
      return createCodexParser(file, (saved as CodexState | null) ?? null);
    },
  };
}
