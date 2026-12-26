-- Wide photos and their tinted versions. Only columns with defaults and new tables, so the old code keeps working.
-- `square`: the largest square photo on Spotify, empty when it has none. `header`: the wide photo of the artist
-- page on Spotify, empty when there is none; null while it has not been answered. `header_after`: the earliest
-- time, in milliseconds since 1970, to ask for a header again.
ALTER TABLE artists ADD COLUMN square TEXT;
ALTER TABLE artists ADD COLUMN header TEXT;
ALTER TABLE artists ADD COLUMN header_after INTEGER NOT NULL DEFAULT 0;
-- 1 when the square is used although there is a header.
ALTER TABLE artists ADD COLUMN use_square INTEGER NOT NULL DEFAULT 0;
-- The point that stays in the picture, from 0 to 1. The default is the one of design/photo-treatment.js.
ALTER TABLE artists ADD COLUMN focus_x REAL NOT NULL DEFAULT 0.5;
ALTER TABLE artists ADD COLUMN focus_y REAL NOT NULL DEFAULT 0.35;
-- After a failure, no browser tries to make this band's versions before this time.
ALTER TABLE artists ADD COLUMN make_after INTEGER NOT NULL DEFAULT 0;

-- One stored version. `name` is random and is its address. `made_from` is the source address, with the focus
-- point where it counts. `stored` is 1 once the image is there, `gone` once nobody watches the band.
CREATE TABLE photos (
	name TEXT PRIMARY KEY,
	artist_id INTEGER NOT NULL,
	kind TEXT NOT NULL,
	made_from TEXT NOT NULL,
	stored INTEGER NOT NULL DEFAULT 0,
	gone INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX photos_artist ON photos (artist_id);

-- One row: how many header calls were made on a UTC day, and until when none is made after a refusal.
CREATE TABLE header_asking (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	day TEXT NOT NULL,
	calls INTEGER NOT NULL,
	stopped_until INTEGER NOT NULL
);
INSERT INTO header_asking VALUES (1, '', 0, 0);
