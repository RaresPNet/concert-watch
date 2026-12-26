-- The address of each artist's photo on Spotify's image server. The image itself is not stored.
ALTER TABLE spotify_artists ADD COLUMN photo TEXT;
ALTER TABLE artists ADD COLUMN photo TEXT;
-- The earliest time, in milliseconds since 1970, to ask Spotify for a missing photo again.
ALTER TABLE artists ADD COLUMN photo_after INTEGER NOT NULL DEFAULT 0;
-- Looked at every minute, so artists with a photo are left out.
CREATE INDEX artists_without_photo ON artists (photo_after) WHERE photo IS NULL AND spotify_id IS NOT NULL;
