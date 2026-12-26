-- Who gets the daily email, at the address in the secret OWNER_EMAIL. A signed-in person is a Spotify ID, and
-- no secret says which one is the owner. So it is the person who is connected, only when there is exactly one.
-- `waiting_since` is when today's email began to wait for pages that were still being read.
CREATE TABLE owner (
	user_id TEXT PRIMARY KEY,
	waiting_since INTEGER
);
INSERT INTO owner (user_id) SELECT id FROM users WHERE (SELECT count(*) FROM users) = 1;
-- One email of one person on one day in Romania, noted before it is sent. `state` is sending, sent or failed.
-- `dates` lists what is in it, each as artist:date. They count as sent only when `state` is sent.
CREATE TABLE emails (
	user_id TEXT NOT NULL,
	day TEXT NOT NULL,
	state TEXT NOT NULL,
	tries INTEGER NOT NULL,
	at INTEGER NOT NULL,
	dates TEXT NOT NULL,
	PRIMARY KEY (user_id, day)
);
-- 1 when the first reading of a page gave the date, so it was announced before the app looked.
ALTER TABLE events ADD COLUMN announced INTEGER NOT NULL DEFAULT 0;
UPDATE events SET announced = 1;
