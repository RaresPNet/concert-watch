-- How many pages Claude has asked the app to read for a job, in all its tries.
ALTER TABLE jobs ADD COLUMN pages INTEGER NOT NULL DEFAULT 0;
