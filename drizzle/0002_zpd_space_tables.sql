CREATE TABLE issues (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_no INTEGER NOT NULL UNIQUE,
  topic_slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  domain TEXT NOT NULL,
  publish_date TEXT NOT NULL,
  next_publish_date TEXT NOT NULL,
  content_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  domain TEXT NOT NULL,
  hook TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'candidate',
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE quiz_state (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id INTEGER NOT NULL UNIQUE,
  answers_json TEXT NOT NULL DEFAULT '[null,null,null]',
  correct_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE preferences (
  id INTEGER PRIMARY KEY,
  scaffolding_level TEXT NOT NULL DEFAULT 'L1_intuition',
  lab_params_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE generation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  for_issue_no INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  detail TEXT NOT NULL DEFAULT '',
  requested_at INTEGER NOT NULL,
  finished_at INTEGER
);
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
DROP TABLE entries;
