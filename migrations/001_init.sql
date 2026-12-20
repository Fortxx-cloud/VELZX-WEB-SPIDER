-- VELZX-WEB-SPIDER schema 001
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY,
  public_id TEXT UNIQUE NOT NULL,
  start_url TEXT NOT NULL,
  depth INTEGER NOT NULL DEFAULT 3,
  max_pages INTEGER NOT NULL DEFAULT 200,
  rate_limit INTEGER NOT NULL DEFAULT 10,
  user_agent TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','paused','stopped','done','failed')),
  started_at TEXT NOT NULL,
  updated_at TEXT,
  finished_at TEXT,
  jsonl_path TEXT,
  resume_path TEXT,
  pid INTEGER
);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  status_code INTEGER,
  title TEXT,
  depth INTEGER DEFAULT 0,
  content_length INTEGER,
  content_type TEXT,
  parent_url TEXT,
  error TEXT,
  body TEXT,
  UNIQUE(run_id, url)
);
CREATE INDEX IF NOT EXISTS idx_pages_run ON pages(run_id);
CREATE INDEX IF NOT EXISTS idx_pages_status ON pages(status_code);

CREATE TABLE IF NOT EXISTS edges (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  from_url TEXT NOT NULL,
  to_url TEXT NOT NULL,
  PRIMARY KEY (run_id, from_url, to_url)
);

CREATE TABLE IF NOT EXISTS queue (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','active','done','failed')),
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_queue_run ON queue(run_id, state);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  run_id INTEGER REFERENCES runs(id) ON DELETE CASCADE,
  ts TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL,
  message TEXT
);

CREATE VIRTUAL TABLE IF NOT EXISTS pages_fts USING fts5(url, title, body);