import path from 'node:path';
import { existsSync, readFileSync, statSync } from 'node:fs';

export interface RepoInfo {
  root: string;
  worktree: string | null;
}

const cache = new Map<string, RepoInfo | null>();

function resolveUncached(cwd: string): RepoInfo | null {
  if (!path.isAbsolute(cwd) || !existsSync(cwd)) return null;
  let dir = path.resolve(cwd);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    let st;
    try {
      st = statSync(dotGit);
    } catch {
      st = undefined;
    }
    if (st?.isDirectory()) return { root: dir, worktree: null };
    if (st?.isFile()) {
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(dotGit, 'utf8'));
      if (!m) return null;
      const gitdir = path.resolve(dir, m[1]!);
      let common = gitdir;
      try {
        common = path.resolve(gitdir, readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim());
      } catch {
        // a submodule-style .git file without commondir: its gitdir is the repo's own
        return { root: dir, worktree: null };
      }
      return { root: path.dirname(common), worktree: dir };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Finds the repo root (and worktree, when cwd is in a linked worktree). Memoized; never throws. */
export function resolveRepo(cwd: string): RepoInfo | null {
  if (cache.has(cwd)) return cache.get(cwd)!;
  let result: RepoInfo | null;
  try {
    result = resolveUncached(cwd);
  } catch {
    result = null;
  }
  cache.set(cwd, result);
  return result;
}
