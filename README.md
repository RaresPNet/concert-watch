# concert-watch

Watches your favourite bands for tour announcements and emails you when there is something worth travelling for.

Version 2 is being rebuilt from scratch. Version 1 is on the branch `decommissioned`.

## On a developer's computer

`npm run dev`, then open `http://127.0.0.1:8787/concerts`. Connecting Spotify needs `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in `.dev.vars`, and `npx wrangler d1 migrations apply DB --local` once.
