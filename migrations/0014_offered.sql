-- The artists that the last complete reading of a library suggested. A later sync offers only others.
CREATE TABLE offered (
	user_id TEXT NOT NULL,
	artist_id TEXT NOT NULL,
	PRIMARY KEY (user_id, artist_id)
);
