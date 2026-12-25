# How long the Claude task takes to start

**Question:** how long does the Claude task take to start once the app asks for it?

**Answer:** 6.3 to 7.7 seconds, 6.5 in the middle, over five tries.

**How:** measured on the live app on 2026-12-25. Five test jobs were added one at a time with `wrangler d1 execute`, each only after the one before was finished and 90 seconds had passed. The times come from the `jobs` table: `fired_at - created_at` (the app notices the job), `taken_at - fired_at` (start to taken) and `finished_at - taken_at` (working).

**Numbers,** in seconds:

| Job | App notices the job | Start to taken | Working |
|---|---|---|---|
| 1 | 43.0 | 6.5 | 2.1 |
| 2 | 13.1 | 6.4 | 2.2 |
| 3 | 1.4 | 7.7 | 2.5 |
| 4 | 9.1 | 6.3 | 2.5 |
| 5 | 16.5 | 6.8 | 2.4 |

- All five were finished at the first try, with nobody touching them.
- The wait of up to a minute before the start comes from the app looking once a minute.
- What went wrong first: the task started but had no `next_job`, because claude.ai still had version 1's tool list for the connector. Refreshing the tool list on claude.ai fixed it. This is needed again whenever the connector's tools change.

**Not measured:** real jobs with web research, and several jobs in one run.

**Recommendation:** keep the check once a minute and the time limit of 15 minutes.
