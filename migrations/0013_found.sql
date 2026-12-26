-- When the app first saved the date, in milliseconds since 1970. The countdown on Home starts there.
ALTER TABLE events ADD COLUMN found_at INTEGER;
-- For dates saved before this, the oldest reading that is still noted is the closest there is.
UPDATE events SET found_at = (SELECT min(read_at) FROM evidence WHERE event_id = events.id);
