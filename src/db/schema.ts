/** Entry i upgrades user_version i to i+1. Never edit a shipped entry; append a new one. */
export const MIGRATIONS: string[] = [
  `
CREATE TABLE source_file (
  path TEXT PRIMARY KEY,
  harness TEXT NOT NULL,
  session_id TEXT,
  agent_key TEXT,
  size INTEGER NOT NULL DEFAULT 0,
  mtime_ms INTEGER NOT NULL DEFAULT 0,
  offset INTEGER NOT NULL DEFAULT 0,
  lines_read INTEGER NOT NULL DEFAULT 0,
  lines_skipped INTEGER NOT NULL DEFAULT 0,
  fingerprint TEXT,
  state_json TEXT,
  present INTEGER NOT NULL DEFAULT 1,
  older_format INTEGER NOT NULL DEFAULT 0,
  last_read_ms INTEGER
);

CREATE TABLE session (
  id TEXT PRIMARY KEY,
  harness TEXT NOT NULL,
  key TEXT NOT NULL,
  harness_version TEXT,
  runs_in TEXT,
  runs_in_raw TEXT,
  cwd TEXT,
  project TEXT,
  repo_root TEXT,
  worktree TEXT,
  branch TEXT,
  model TEXT,
  title TEXT,
  title_source TEXT,
  start_ms INTEGER,
  last_event_ms INTEGER,
  last_turn TEXT,
  source_exists INTEGER NOT NULL DEFAULT 1,
  prompts INTEGER NOT NULL DEFAULT 0,
  steps INTEGER NOT NULL DEFAULT 0,
  steps_read INTEGER NOT NULL DEFAULT 0,
  steps_edit INTEGER NOT NULL DEFAULT 0,
  steps_command INTEGER NOT NULL DEFAULT 0,
  steps_subagent INTEGER NOT NULL DEFAULT 0,
  steps_other INTEGER NOT NULL DEFAULT 0,
  steps_failed INTEGER NOT NULL DEFAULT 0,
  commands INTEGER NOT NULL DEFAULT 0,
  commands_failed INTEGER NOT NULL DEFAULT 0,
  tests_run INTEGER NOT NULL DEFAULT 0,
  tests_failed INTEGER NOT NULL DEFAULT 0,
  files_read INTEGER NOT NULL DEFAULT 0,
  files_changed INTEGER NOT NULL DEFAULT 0,
  lines_added INTEGER NOT NULL DEFAULT 0,
  lines_removed INTEGER NOT NULL DEFAULT 0,
  commits INTEGER NOT NULL DEFAULT 0,
  compactions INTEGER NOT NULL DEFAULT 0,
  tok_input INTEGER NOT NULL DEFAULT 0,
  tok_output INTEGER NOT NULL DEFAULT 0,
  tok_cache_read INTEGER NOT NULL DEFAULT 0,
  tok_cache_write_5m INTEGER NOT NULL DEFAULT 0,
  tok_cache_write_1h INTEGER NOT NULL DEFAULT 0,
  tok_reasoning INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  context_tokens INTEGER,
  context_window INTEGER,
  context_window_source TEXT,
  api_value_usd REAL,
  unpriced_models TEXT
);

CREATE TABLE prompt (
  session_id TEXT NOT NULL,
  key TEXT NOT NULL,
  seq INTEGER,
  start_ms INTEGER,
  end_ms INTEGER,
  first_line TEXT,
  interrupted INTEGER NOT NULL DEFAULT 0,
  turn_ended INTEGER NOT NULL DEFAULT 0,
  steps INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  source_path TEXT,
  source_line INTEGER,
  PRIMARY KEY (session_id, key)
);

CREATE TABLE step (
  session_id TEXT NOT NULL,
  key TEXT NOT NULL,
  agent_key TEXT,
  spawned_agent_key TEXT,
  prompt_seq INTEGER,
  type TEXT,
  tool TEXT,
  mcp_server TEXT,
  start_ms INTEGER,
  end_ms INTEGER,
  result TEXT,
  exit_code INTEGER,
  command TEXT,
  is_test INTEGER NOT NULL DEFAULT 0,
  is_commit INTEGER NOT NULL DEFAULT 0,
  lines_added INTEGER NOT NULL DEFAULT 0,
  lines_removed INTEGER NOT NULL DEFAULT 0,
  source_path TEXT,
  source_line INTEGER,
  PRIMARY KEY (session_id, key)
);

CREATE TABLE step_file (
  session_id TEXT NOT NULL,
  step_key TEXT NOT NULL,
  path TEXT NOT NULL,
  op TEXT,
  lines_added INTEGER NOT NULL DEFAULT 0,
  lines_removed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, step_key, path)
);

CREATE TABLE usage (
  session_id TEXT NOT NULL,
  key TEXT NOT NULL,
  agent_key TEXT,
  model TEXT,
  at_ms INTEGER,
  prompt_seq INTEGER,
  input INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0,
  cache_read INTEGER NOT NULL DEFAULT 0,
  cache_write_5m INTEGER NOT NULL DEFAULT 0,
  cache_write_1h INTEGER NOT NULL DEFAULT 0,
  reasoning INTEGER NOT NULL DEFAULT 0,
  context_tokens INTEGER,
  context_window INTEGER,
  source_path TEXT,
  source_line INTEGER,
  PRIMARY KEY (session_id, key)
);

CREATE TABLE quota_snapshot (
  id INTEGER PRIMARY KEY,
  harness TEXT NOT NULL,
  window TEXT NOT NULL,
  used_pct REAL,
  resets_at_ms INTEGER,
  observed_ms INTEGER NOT NULL,
  source TEXT NOT NULL,
  status TEXT,
  session_id TEXT,
  source_path TEXT,
  UNIQUE (harness, window, observed_ms, source)
);

CREATE TABLE compaction (
  session_id TEXT NOT NULL,
  key TEXT NOT NULL,
  at_ms INTEGER,
  trigger TEXT,
  pre_tokens INTEGER,
  post_tokens INTEGER,
  duration_ms INTEGER,
  source_path TEXT,
  PRIMARY KEY (session_id, key)
);

CREATE INDEX step_session_start ON step(session_id, start_ms);
CREATE INDEX usage_session_at ON usage(session_id, at_ms);
CREATE INDEX usage_at ON usage(at_ms);
CREATE INDEX quota_window_observed ON quota_snapshot(harness, window, observed_ms);
CREATE INDEX session_start ON session(start_ms);
CREATE INDEX step_file_path ON step_file(path);
CREATE INDEX step_source ON step(source_path);
CREATE INDEX usage_source ON usage(source_path);
CREATE INDEX prompt_source ON prompt(source_path);
`,
  `ALTER TABLE session ADD COLUMN context_model TEXT;`,
  `
CREATE TABLE live_signal (
  session_id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  since_ms INTEGER NOT NULL,
  detail TEXT,
  pid INTEGER,
  source TEXT NOT NULL
);

CREATE TABLE status_event (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  state TEXT NOT NULL,
  detail TEXT,
  source TEXT NOT NULL,
  UNIQUE (session_id, at_ms, state)
);

CREATE INDEX status_event_session ON status_event(session_id, at_ms);
`,
  // A step's own words for what it does, and which sessions a session was forked from.
  `
ALTER TABLE step ADD COLUMN label TEXT;
CREATE TABLE session_fork (
  session_id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  PRIMARY KEY (session_id, parent_id)
) WITHOUT ROWID;
`,
  // Every log that still exists is read again from its start, and the engine drops the rows it left before.
  `
UPDATE source_file SET offset = 0, state_json = NULL, fingerprint = NULL, lines_read = 0, lines_skipped = 0, mtime_ms = 0, last_read_ms = NULL;
`,
];

/** The copies of the logs. A chunk holds whole lines, compressed; line n of the copy is line n of the log. */
export const ARCHIVE_SCHEMA = `
CREATE TABLE IF NOT EXISTS archive.log (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  offset INTEGER NOT NULL DEFAULT 0,
  raw_bytes INTEGER NOT NULL DEFAULT 0,
  size INTEGER NOT NULL DEFAULT -1,
  mtime_ms INTEGER NOT NULL DEFAULT 0,
  fingerprint TEXT,
  archived_ms INTEGER
);
CREATE TABLE IF NOT EXISTS archive.chunk (
  log_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  raw_bytes INTEGER NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (log_id, seq)
);
`;
