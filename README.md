# concert-watch

Watches your favourite bands for tour announcements and emails you when there is something worth travelling for.

Version 2 is being rebuilt from scratch. Version 1 is on the branch `decommissioned`.

## On a developer's computer

`npm run dev`, then open `http://127.0.0.1:8787/concerts`. Connecting Spotify needs `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in `.dev.vars`, and `npx wrangler d1 migrations apply DB --local` once.

## Claude jobs

The app queues work in the table `jobs`. Every minute it starts the Claude task if a job has had no start yet, timed out, or was started a day ago with nothing to show. Claude takes jobs with `next_job` and returns them with `finish_job`, over a connector at `/mcp/<MCP_AUTH_TOKEN>` on the Worker's `workers.dev` address. A page that it cannot open itself, it can ask the app to read with `read_page`, while it holds a job. When the connector's tools change, its tool list on claude.ai has to be refreshed. The task is started with the secrets `CLAUDE_TASK_URL` and `CLAUDE_TASK_TOKEN`.

To check the whole way through on the live app, add a test job:

```sh
npx wrangler d1 execute DB --remote --command "INSERT INTO jobs (type, input) VALUES ('test', json_object('word', 'banana'))"
```

A few minutes later, read what happened. `start_status` is what the start answered (200 is good, 0 is no answer), and `seconds_to_start` runs from the start to Claude taking the job.

```sh
npx wrangler d1 execute DB --remote --command "SELECT id, start_status, (taken_at - fired_at) / 1000.0 AS seconds_to_start, (finished_at - taken_at) / 1000.0 AS seconds_working, attempts, result FROM jobs WHERE type = 'test' ORDER BY id"
```

The connector's key is part of its address. That is why invocation logs are off in `wrangler.jsonc`, and why the connector's code logs nothing. `wrangler tail` prints request addresses, so do not paste its output anywhere.
