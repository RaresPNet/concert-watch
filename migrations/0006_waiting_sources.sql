-- A pasted link now waits for "Approve" before it is read. `waiting` marks such a page: it is known,
-- but neither approved nor removed, and it can never be both waiting and approved. Every row that
-- exists has been decided, so it gets 0 and stays as it is.
ALTER TABLE sources ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0 CHECK (waiting IN (0, 1) AND approved + waiting <= 1);
-- `seen` is the newest research job with pages that the person saw when approving this one. Pages that
-- only later jobs found are new. What was approved until now counts as approved after the first job
-- with the input of the band's newest one: "Not this band" changes the input, a copied job does not.
ALTER TABLE sources ADD COLUMN seen INTEGER NOT NULL DEFAULT 0;
UPDATE sources SET seen = coalesce((SELECT min(id) FROM jobs WHERE type = 'research' AND input =
	(SELECT input FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = sources.artist_id ORDER BY id DESC LIMIT 1)), 0)
WHERE approved = 1;
