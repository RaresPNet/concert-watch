-- Who has ever watched a band. Paula's welcome page is shown until she is in here, and never again after.
CREATE TABLE has_watched (user_id TEXT PRIMARY KEY);
INSERT INTO has_watched SELECT DISTINCT user_id FROM watches;
