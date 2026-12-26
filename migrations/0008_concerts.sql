-- How far the reading of each approved page has come. `state` is what the last try gave: trying (it did
-- not finish), unopened, empty (no coming date to read) or claude (the job `job_id` reads the text).
-- `again_at` is when the page may be opened again, and empty when it need not be. `opened_at` is when it
-- last opened, and `text` the part about concerts that it had then, to compare with the next time. `read_at` is the `opened_at` of the newest reading that is complete.
CREATE TABLE readings (
	source_id INTEGER PRIMARY KEY,
	state TEXT NOT NULL,
	tries INTEGER NOT NULL DEFAULT 1,
	again_at INTEGER,
	opened_at INTEGER,
	text TEXT,
	job_id INTEGER,
	read_at INTEGER
);
-- One concert of a band: its local date and its city, spelled in one way.
CREATE TABLE events (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	artist_id INTEGER NOT NULL,
	date TEXT NOT NULL,
	city_key TEXT NOT NULL,
	UNIQUE (artist_id, date, city_key)
);
-- What each page says about a concert, and the passage that says it. `doubt` is why code could not confirm
-- the date, and empty when it did. The page lists the concert as long as `read_at` is that of its reading.
CREATE TABLE evidence (
	event_id INTEGER NOT NULL,
	source_id INTEGER NOT NULL,
	read_at INTEGER NOT NULL,
	city TEXT NOT NULL,
	venue TEXT,
	end_date TEXT,
	passage TEXT NOT NULL,
	doubt TEXT,
	PRIMARY KEY (event_id, source_id)
);
