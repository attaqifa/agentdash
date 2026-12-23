import type { Db } from '../db/db.js';
import type { AdapterEvent, FileTouch, SourceFile } from '../model/types.js';
import { maskSecrets, firstLine, ownWords } from '../model/mask.js';
import { isGitCommit, isTestCommand } from '../model/commands.js';
import { runsInOf } from '../model/runs-in.js';
import { resolveRepo } from '../model/repo.js';

export function sessionIdOf(file: SourceFile): string {
  return `${file.harness}:${file.sessionKey}`;
}

const m = (s: string | undefined | null): string | null => (s === undefined || s === null ? null : maskSecrets(s));
const TITLE_RANK: Record<string, number> = { custom: 2, ai: 1 };

type MetaEvent = Extract<AdapterEvent, { kind: 'session_meta' }>;

function applyMeta(db: Db, sid: string, file: SourceFile, e: MetaEvent): void {
  const cur = db.prepare('SELECT cwd, title, title_source FROM session WHERE id = ?').get(sid) as {
    cwd: string | null; title: string | null; title_source: string | null;
  };
  for (const parent of e.forkedFrom ?? []) {
    db.prepare('INSERT OR IGNORE INTO session_fork (session_id, parent_id) VALUES (?, ?)').run(sid, `${file.harness}:${m(parent)}`);
  }
  // The main agent's latest value wins; a subagent or child thread only fills what is still empty.
  const main = file.agentKey === '';
  const set: Record<string, string | null> = {};
  const put = (col: string, v: string | null) => { if (v !== null) set[col] = v; };
  put('harness_version', m(e.harnessVersion));
  put('branch', m(e.branch));
  put('model', m(e.model));
  if (e.runsInRaw !== undefined) { put('runs_in_raw', m(e.runsInRaw)); put('runs_in', runsInOf(file.harness, e.runsInRaw)); }
  const cwd = m(e.cwd);
  if (cwd !== null && (main || cur.cwd === null) && cwd !== cur.cwd) {
    const repo = resolveRepo(e.cwd!);
    set.cwd = cwd;
    set.repo_root = m(repo?.root);
    set.worktree = m(repo?.worktree);
    set.project = repo?.root !== undefined ? m(repo.root) : cwd;
  }
  const cols = Object.keys(set).filter((c) => c !== 'cwd' && c !== 'repo_root' && c !== 'worktree' && c !== 'project');
  const assign = (c: string) => (main ? `${c} = ?` : `${c} = COALESCE(${c}, ?)`);
  const parts = cols.map(assign);
  const vals: Array<string | null> = cols.map((c) => set[c]!);
  if ('cwd' in set) {
    parts.push('cwd = ?', 'repo_root = ?', 'worktree = ?', 'project = ?');
    vals.push(set.cwd!, set.repo_root ?? null, set.worktree ?? null, set.project ?? null);
  }
  if (e.title !== undefined && e.titleSource !== undefined) {
    const rank = TITLE_RANK[e.titleSource] ?? 0;
    const curRank = TITLE_RANK[cur.title_source ?? ''] ?? 0;
    if (rank >= curRank && rank > 0) { parts.push('title = ?', 'title_source = ?'); vals.push(m(e.title), e.titleSource); }
  }
  if (parts.length === 0) return;
  db.prepare(`UPDATE session SET ${parts.join(', ')} WHERE id = ?`).run(...vals, sid);
}

function upsertFiles(db: Db, sid: string, stepKey: string, files: FileTouch[] | undefined): void {
  if (!files || files.length === 0) return;
  const st = db.prepare(`INSERT INTO step_file (session_id, step_key, path, op, lines_added, lines_removed) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (session_id, step_key, path) DO UPDATE SET
      op = CASE WHEN step_file.op = 'create' AND excluded.op = 'edit' THEN 'create' ELSE excluded.op END,
      lines_added = max(step_file.lines_added, excluded.lines_added),
      lines_removed = max(step_file.lines_removed, excluded.lines_removed)`);
  for (const f of files) st.run(sid, stepKey, m(f.path), f.op, f.added ?? 0, f.removed ?? 0);
  db.prepare(`UPDATE step SET
      lines_added = (SELECT COALESCE(sum(lines_added), 0) FROM step_file WHERE session_id = step.session_id AND step_key = step.key),
      lines_removed = (SELECT COALESCE(sum(lines_removed), 0) FROM step_file WHERE session_id = step.session_id AND step_key = step.key)
    WHERE session_id = ? AND key = ?`).run(sid, stepKey);
}

/** Writes one file's events into the index. The caller owns the transaction. Returns the touched session ids. */
export function applyEvents(db: Db, file: SourceFile, events: AdapterEvent[]): Set<string> {
  const touched = new Set<string>();
  if (events.length === 0) return touched;
  const sid = sessionIdOf(file);
  touched.add(sid);
  db.prepare('INSERT OR IGNORE INTO session (id, harness, key) VALUES (?, ?, ?)').run(sid, file.harness, m(file.sessionKey));
  const src = m(file.path);
  const agent = m(file.agentKey);
  for (const e of events) {
    const at = e.at ?? null;
    if (e.kind !== 'unknown' && at !== null) {
      db.prepare(`UPDATE session SET start_ms = min(COALESCE(start_ms, ?1), ?1), last_event_ms = max(COALESCE(last_event_ms, ?1), ?1) WHERE id = ?2`).run(at, sid);
    }
    switch (e.kind) {
      case 'session_meta':
        applyMeta(db, sid, file, e);
        break;
      case 'prompt':
        db.prepare(`INSERT INTO prompt (session_id, key, start_ms, first_line, source_path, source_line) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (session_id, key) DO UPDATE SET start_ms = excluded.start_ms, first_line = excluded.first_line,
            source_path = excluded.source_path, source_line = excluded.source_line`)
          .run(sid, m(e.key), at, firstLine(ownWords(e.text), 300), src, e.line);
        break;
      case 'step_start': {
        const cmd = m(e.command);
        const key = m(e.key)!;
        db.prepare(`INSERT INTO step (session_id, key, agent_key, spawned_agent_key, type, tool, mcp_server, start_ms, result, command, is_test, is_commit, source_path, source_line, label)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)
          ON CONFLICT (session_id, key) DO UPDATE SET agent_key = excluded.agent_key,
            spawned_agent_key = COALESCE(excluded.spawned_agent_key, step.spawned_agent_key), type = excluded.type, tool = excluded.tool,
            mcp_server = excluded.mcp_server, start_ms = excluded.start_ms, command = excluded.command, is_test = excluded.is_test,
            is_commit = excluded.is_commit, source_path = excluded.source_path, source_line = excluded.source_line, label = excluded.label`)
          .run(sid, key, agent, m(e.spawnedAgentKey), e.type, m(e.tool), m(e.mcpServer), at, cmd,
            cmd !== null && isTestCommand(cmd) ? 1 : 0, cmd !== null && isGitCommit(cmd) ? 1 : 0, src, e.line, e.label === undefined ? null : firstLine(e.label, 140));
        upsertFiles(db, sid, key, e.files);
        break;
      }
      case 'step_end': {
        const key = m(e.key)!;
        // Other commands can print a test summary too, so the output decides only for a test run.
        const testsFailed = e.testsFailed === true &&
          (db.prepare('SELECT is_test FROM step WHERE session_id = ? AND key = ?').get(sid, key) as { is_test: number } | undefined)?.is_test === 1;
        const result = e.ok && !testsFailed ? 'ok' : 'failed';
        db.prepare(`INSERT INTO step (session_id, key, agent_key, spawned_agent_key, type, start_ms, end_ms, result, exit_code, source_path, source_line)
          VALUES (?, ?, ?, ?, 'other', ?, ?, ?, ?, ?, ?)
          ON CONFLICT (session_id, key) DO UPDATE SET end_ms = excluded.end_ms, result = excluded.result,
            exit_code = excluded.exit_code, spawned_agent_key = COALESCE(excluded.spawned_agent_key, step.spawned_agent_key)`)
          .run(sid, key, agent, m(e.spawnedAgentKey), at, at, result, e.exitCode ?? null, src, e.line);
        upsertFiles(db, sid, key, e.files);
        break;
      }
      case 'usage':
        db.prepare(`INSERT INTO usage (session_id, key, agent_key, model, at_ms, input, output, cache_read, cache_write_5m, cache_write_1h, reasoning, context_tokens, context_window, source_path, source_line)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (session_id, key) DO UPDATE SET agent_key = excluded.agent_key, model = excluded.model, at_ms = excluded.at_ms,
            input = excluded.input, output = excluded.output, cache_read = excluded.cache_read, cache_write_5m = excluded.cache_write_5m,
            cache_write_1h = excluded.cache_write_1h, reasoning = excluded.reasoning, context_tokens = excluded.context_tokens,
            context_window = excluded.context_window, source_path = excluded.source_path, source_line = excluded.source_line`)
          .run(sid, m(e.key), agent, m(e.model), at, e.input, e.output, e.cacheRead, e.cacheWrite5m, e.cacheWrite1h,
            e.reasoning ?? 0, e.contextTokens ?? null, e.contextWindow ?? null, src, e.line);
        break;
      case 'quota':
        if (at === null) break;
        db.prepare(`INSERT OR IGNORE INTO quota_snapshot (harness, window, used_pct, resets_at_ms, observed_ms, source, status, session_id, source_path)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(file.harness, e.window, e.usedPct, e.resetsAt, at, e.source, m(e.status), sid, src);
        break;
      case 'compaction':
        db.prepare(`INSERT INTO compaction (session_id, key, at_ms, trigger, pre_tokens, post_tokens, duration_ms, source_path)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (session_id, key) DO UPDATE SET at_ms = excluded.at_ms, trigger = excluded.trigger, pre_tokens = excluded.pre_tokens,
            post_tokens = excluded.post_tokens, duration_ms = excluded.duration_ms, source_path = excluded.source_path`)
          .run(sid, m(e.key), at, m(e.trigger), e.preTokens ?? null, e.postTokens ?? null, e.durationMs ?? null, src);
        break;
      case 'interrupt':
      case 'turn_end': {
        if (at === null) break;
        const col = e.kind === 'interrupt' ? 'interrupted' : 'turn_ended';
        db.prepare(`UPDATE prompt SET ${col} = 1, end_ms = max(COALESCE(end_ms, ?1), ?1)
          WHERE session_id = ?2 AND key = (SELECT key FROM prompt WHERE session_id = ?2 AND start_ms <= ?1 ORDER BY start_ms DESC, key DESC LIMIT 1)`)
          .run(at, sid);
        break;
      }
      case 'unknown':
        break;
    }
  }
  return touched;
}

/** Deletes every row a source file produced, except session rows. Returns the touched session ids. */
export function deleteFileRows(db: Db, sourcePath: string): Set<string> {
  const p = maskSecrets(sourcePath);
  const touched = new Set<string>();
  for (const t of ['step', 'usage', 'prompt', 'compaction']) {
    for (const r of db.prepare(`SELECT DISTINCT session_id FROM ${t} WHERE source_path = ?`).all(p) as Array<{ session_id: string }>)
      touched.add(r.session_id);
  }
  db.prepare(`DELETE FROM step_file WHERE EXISTS (SELECT 1 FROM step WHERE step.source_path = ? AND step.session_id = step_file.session_id AND step.key = step_file.step_key)`).run(p);
  for (const t of ['step', 'usage', 'prompt', 'compaction']) db.prepare(`DELETE FROM ${t} WHERE source_path = ?`).run(p);
  return touched;
}
