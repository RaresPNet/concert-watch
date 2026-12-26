-- When today's email of one person began to wait for pages that were still being read. Who the two people
-- are is in `people`. The table `owner` is no longer used. It stays for now: the code from before still
-- reads it in the seconds between this migration and the deploy.
CREATE TABLE waiting (
	user_id TEXT PRIMARY KEY,
	since INTEGER NOT NULL
);
INSERT INTO waiting SELECT user_id, waiting_since FROM owner WHERE waiting_since IS NOT NULL;
