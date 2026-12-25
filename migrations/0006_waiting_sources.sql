-- A pasted link now waits for "Approve" before it is read. `waiting` marks such a page: it is known,
-- but neither approved nor removed, and it can never be both waiting and approved. Every row that
-- exists has been decided, so it gets 0 and stays as it is.
ALTER TABLE sources ADD COLUMN waiting INTEGER NOT NULL DEFAULT 0 CHECK (waiting IN (0, 1) AND approved + waiting <= 1);
