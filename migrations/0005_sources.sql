-- The pages of a band that a person has decided about. A suggestion nobody has decided about is
-- only in its research job. `added_by` is the person who pasted the link, and empty for a
-- suggestion. `reachable` says whether a pasted page could be opened.
CREATE TABLE sources (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	artist_id INTEGER NOT NULL,
	url TEXT NOT NULL,
	kind TEXT NOT NULL,
	added_by TEXT,
	approved INTEGER NOT NULL CHECK (approved IN (0, 1)),
	reachable INTEGER,
	UNIQUE (artist_id, url)
);
