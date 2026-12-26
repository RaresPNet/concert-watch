-- A band that was paused for a day after an interrupted upload does not have to wait any more.
UPDATE artists SET make_after = 0;

-- What was emailed is noted by event, so that a second place on a day can still be sent. Every event of a band
-- and day that an email names counts as sent, whatever its state is now. The old entries stay.
UPDATE emails SET dates = (
	SELECT json_group_array(value) FROM (
		SELECT value FROM json_each(emails.dates)
		UNION
		SELECT 'event:' || events.id FROM json_each(emails.dates) JOIN events ON value = events.artist_id || ':' || events.date
	)
);

-- Until when the concerts of a person are not loaded again, after they held nothing to send.
CREATE TABLE looked (
	user_id TEXT PRIMARY KEY,
	again_at INTEGER NOT NULL
);
