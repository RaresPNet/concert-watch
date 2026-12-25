# Database migrations

The database changes only through the numbered `.sql` files here, applied in order by `wrangler d1 migrations apply`. The database is empty, so there are none yet.

- Make a new one with `npx wrangler d1 migrations create DB <what_it_does>`. It is named like `0001_what_it_does.sql`.
- Never edit one that has been merged.
