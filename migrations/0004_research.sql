-- A band's research job is its row in `jobs`, and holds what Claude suggested in `result`.
-- Every minute the app looks for watched bands that have no such job.
CREATE INDEX jobs_research ON jobs (input ->> 'artist_id') WHERE type = 'research';
