-- A band that was paused for a day after an interrupted upload does not have to wait any more.
UPDATE artists SET make_after = 0;
