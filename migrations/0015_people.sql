-- The two people of the app, and the Spotify account of each. Both columns are unique, so there is never a third.
-- Who got the daily email until now is Rareș.
CREATE TABLE people (
	name TEXT PRIMARY KEY CHECK (name IN ('Rareș', 'Paula')),
	spotify_id TEXT NOT NULL UNIQUE
);
INSERT INTO people (name, spotify_id) SELECT 'Rareș', user_id FROM owner LIMIT 1;
