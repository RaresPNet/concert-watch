-- The people who connected Spotify, and the tokens that read their library.
CREATE TABLE users (
	id TEXT PRIMARY KEY,
	access_token TEXT NOT NULL,
	refresh_token TEXT NOT NULL,
	expires_at INTEGER NOT NULL
);

-- A browser that stays connected. Only a hash of the cookie is stored.
CREATE TABLE sessions (
	token_hash TEXT PRIMARY KEY,
	user_id TEXT NOT NULL,
	expires_at INTEGER NOT NULL
);

-- How far the reading of one library has come. `step` stops two tabs from counting a page twice.
-- The last four columns show how many artist ranks Spotify gives, as plain numbers.
CREATE TABLE imports (
	user_id TEXT PRIMARY KEY,
	step INTEGER NOT NULL DEFAULT 0,
	phase TEXT NOT NULL DEFAULT 'followed',
	cursor TEXT NOT NULL DEFAULT '',
	saved_read INTEGER NOT NULL DEFAULT 0,
	saved_total INTEGER NOT NULL DEFAULT 0,
	year_ranks INTEGER,
	year_total INTEGER,
	half_ranks INTEGER,
	half_total INTEGER
);

CREATE TABLE spotify_artists (
	user_id TEXT NOT NULL,
	artist_id TEXT NOT NULL,
	name TEXT NOT NULL,
	followed INTEGER NOT NULL,
	year_rank INTEGER,
	half_rank INTEGER,
	saved_songs INTEGER NOT NULL,
	PRIMARY KEY (user_id, artist_id)
);
