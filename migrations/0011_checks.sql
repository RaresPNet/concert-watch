-- A person can mute a band, apart from its volume. A band that was at 0 was not checked, so it stays so.
ALTER TABLE watches ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
UPDATE watches SET muted = 1 WHERE volume = 0;
-- Pages are checked again. `done` is the state of the last complete reading, `checked_at` the last check,
-- `full` is 1 when the next check reads the page even if it is unchanged, and `etag` and `modified` are
-- what the site said about the version that it gave.
ALTER TABLE readings ADD COLUMN done TEXT;
ALTER TABLE readings ADD COLUMN checked_at INTEGER;
ALTER TABLE readings ADD COLUMN full INTEGER NOT NULL DEFAULT 0;
ALTER TABLE readings ADD COLUMN etag TEXT;
ALTER TABLE readings ADD COLUMN modified TEXT;
-- `sure` is 1 when the page confirmed the date at least once, and `seen_at` when it last listed it. A date
-- that was sure and is no longer listed is still shown, until it is over.
ALTER TABLE evidence ADD COLUMN sure INTEGER NOT NULL DEFAULT 0;
ALTER TABLE evidence ADD COLUMN seen_at INTEGER;
UPDATE evidence SET sure = 1 WHERE doubt IS NULL;
UPDATE readings SET done = state WHERE state IN ('code', 'claude', 'empty', 'bare') AND again_at IS NULL;
-- Pages that were read before get their next check within a week, so that they do not all come at once.
UPDATE readings SET again_at = (unixepoch() + 900 + abs(random() % 604800)) * 1000 WHERE again_at IS NULL;
