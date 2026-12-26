-- The state of a reading can now also be `code`: the event data of the page was enough. `events` is that
-- data as the page had it, to compare with the next time.
ALTER TABLE readings ADD COLUMN events TEXT;
-- What a person said about a date that code could not confirm: 1 is a concert, 0 is not.
ALTER TABLE events ADD COLUMN decided INTEGER CHECK (decided IN (0, 1));
