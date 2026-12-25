-- The bands people watch. Nothing here is thrown away when Spotify is connected again.
-- `artists` is one row per band, shared by everyone who watches it.
CREATE TABLE artists (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	spotify_id TEXT UNIQUE,
	name TEXT NOT NULL
);

-- `set_by_hand` marks a volume that the person chose, which no formula may change.
CREATE TABLE watches (
	user_id TEXT NOT NULL,
	artist_id INTEGER NOT NULL,
	volume INTEGER NOT NULL CHECK (volume BETWEEN 0 AND 100),
	set_by_hand INTEGER NOT NULL,
	PRIMARY KEY (user_id, artist_id)
);
