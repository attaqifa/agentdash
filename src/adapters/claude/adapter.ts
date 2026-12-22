import path from 'node:path';
import { existsSync, readdirSync, statSync } from 'node:fs';
import type { Adapter, SourceFile } from '../../model/types.js';
import { parseClaudeLine } from './parse.js';

const JSONL = /^(.+)\.jsonl$/;
const AGENT = /^agent-(.+)\.jsonl$/;

function list(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Claude Code logs under `home` (CLAUDE_CONFIG_DIR or ~/.claude). */
export function createClaudeAdapter(home: string): Adapter {
  const projects = path.join(home, 'projects');
  return {
    harness: 'claude',
    root: home,
    detect: () => existsSync(projects),
    listFiles(): SourceFile[] {
      const out: SourceFile[] = [];
      for (const enc of list(projects)) {
        const encDir = path.join(projects, enc);
        if (!isDir(encDir)) continue;
        for (const name of list(encDir)) {
          const p = path.join(encDir, name);
          const m = JSONL.exec(name);
          if (m && !isDir(p)) {
            out.push({ path: p, harness: 'claude', sessionKey: m[1]!, agentKey: '' });
            continue;
          }
          if (!isDir(p)) continue;
          const subDir = path.join(p, 'subagents');
          for (const sub of list(subDir)) {
            const a = AGENT.exec(sub);
            if (a) out.push({ path: path.join(subDir, sub), harness: 'claude', sessionKey: name, agentKey: a[1]! });
          }
        }
      }
      return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
    },
    createParser(file) {
      return { parse: (raw, n) => parseClaudeLine(raw, n, file.agentKey), state: () => ({}) };
    },
  };
}
