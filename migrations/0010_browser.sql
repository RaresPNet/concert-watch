-- Each time that the headless browser opened a page: the UTC day, and the browser time in milliseconds. The
-- time is reserved before the call, so the sum of a day never passes the app's own limit.
CREATE TABLE browser_calls (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	source_id INTEGER NOT NULL,
	day TEXT NOT NULL,
	ms INTEGER NOT NULL
);
CREATE INDEX browser_calls_day ON browser_calls (day);
-- 1 when the browser opens the page next, 2 when it did so last. The state of a reading can now also be `browser`
-- (its text has no coming date, so the browser opens it next), `unrendered` (the browser failed), `used_up`
-- (no browser time is left that day), `too_often` (the browser tried the page often enough that day), `missing`
-- (no coming date this time, so it is tried again) or `bare` (none, and a list may not have loaded).
ALTER TABLE readings ADD COLUMN browser INTEGER NOT NULL DEFAULT 0;
-- Pages that opened and gave no coming date are read once more, now with the browser. After 15 minutes, because
-- until the new code is deployed the old code still runs every minute.
UPDATE readings SET tries = 0, again_at = (unixepoch() + 900) * 1000
WHERE again_at IS NULL AND (state = 'empty' OR (state IN ('code', 'claude')
	AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.id = job_id AND finished_at IS NULL)
	AND NOT EXISTS (SELECT 1 FROM evidence JOIN events ON events.id = event_id WHERE evidence.source_id = readings.source_id
		AND evidence.read_at >= coalesce(readings.read_at, 0) AND coalesce(end_date, date) >= date('now'))));
