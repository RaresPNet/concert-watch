-- Work queued for Claude. Times are milliseconds since 1970.
-- A job waits while finished_at is empty, attempts is below 3 and expires_at is empty or past.
-- fired_at and start_status say when the app last started the Claude task for it and what that
-- answered (0 when it did not answer). taken_at minus fired_at is how long Claude took to start.
CREATE TABLE jobs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	type TEXT NOT NULL,
	input TEXT NOT NULL CHECK (json_valid(input)),
	created_at INTEGER NOT NULL DEFAULT (CAST(unixepoch('subsec') * 1000 AS INTEGER)),
	attempts INTEGER NOT NULL DEFAULT 0,
	fired_at INTEGER,
	start_status INTEGER,
	taken_at INTEGER,
	expires_at INTEGER,
	finished_at INTEGER,
	result TEXT
);

-- Looked at every minute, so finished jobs are left out.
CREATE INDEX jobs_open ON jobs (id) WHERE finished_at IS NULL;
