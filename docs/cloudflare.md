# Cloudflare changes

Every change made to Cloudflare for this project, newest first. No secrets or account identifiers.

Settings in `wrangler.jsonc` and database migrations are recorded by git and are not repeated here.

| Date | Change | How |
|---|---|---|
| 2026-12-25 | Added a proxied placeholder record (`AAAA`, `100::`) for `raresp.net`, so that a Worker route can answer there. Email records were not changed. | Owner, dashboard |
| 2026-12-25 | Allowed the project's API token to edit Worker routes on `raresp.net`. | Owner, dashboard |
| 2026-12-25 | Dropped all v1 tables from the database `concert-watch`. v2 reuses the empty database. | `wrangler d1` |
| 2026-12-25 | Removed the v1 Worker's daily schedule. The v1 Worker stays online until the first v2 deploy replaces it. | `wrangler triggers deploy` |

## What v2 reuses

- the Worker, database, image storage and email binding named in `wrangler.jsonc`
- the existing domain and email setup, with two verified recipients
