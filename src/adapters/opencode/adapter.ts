import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import type { Adapter, SourceFile } from '../../model/types.js';
import { readFirstLine } from '../jsonl.js';
import { DB_NAME, OpencodeMirror } from './mirror.js';
import { createOpencodeParser, type OpencodeState } from './parse.js';

/** OpenCode's sessions: read from the database under `home`, by way of the copies in `mirrorDir`. A session and its subagents are one session. */
export function createOpencodeAdapter(home: string, mirrorDir: string): Adapter {
  const mirror = new OpencodeMirror(home, mirrorDir);
  const parents = new Map<string, string | null>();

  function parentOf(id: string): string | null {
    const known = parents.get(id);
    if (known !== undefined) return known;
    let parent: string | null = null;
    try {
      const first = JSON.parse(readFirstLine(mirror.fileOf(id)) ?? '') as { data?: { parent?: unknown } };
      if (typeof first.data?.parent === 'string') parent = first.data.parent;
    } catch {
      return null; // nothing in it yet
    }
    parents.set(id, parent);
    return parent;
  }
  function sourceOf(id: string): SourceFile {
    const seen = new Set([id]);
    let root = id;
    for (let p = parentOf(root); p !== null && !seen.has(p); p = parentOf(root)) { seen.add(p); root = p; }
    return { path: mirror.fileOf(id), harness: 'opencode', sessionKey: root, agentKey: id === root ? '' : id };
  }

  return {
    harness: 'opencode',
    root: home,
    detect: () => existsSync(path.join(home, DB_NAME)),
    refresh: async () => (await mirror.refresh()).map(sourceOf),
    listFiles() {
      let names: string[];
      try { names = readdirSync(mirrorDir); } catch { return []; }
      return names.filter((n) => n.endsWith('.jsonl')).sort().map((n) => sourceOf(n.slice(0, -'.jsonl'.length)));
    },
    createParser: (file, saved) => createOpencodeParser(file, (saved as OpencodeState | null) ?? null),
  };
}
