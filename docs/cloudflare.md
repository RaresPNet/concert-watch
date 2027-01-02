# Cloudflare changes

Every change made to Cloudflare for this project, newest first. No secrets or account identifiers.

Settings in `wrangler.jsonc` and database migrations are recorded by git and are not repeated here.

| Date | Change | How |
|---|---|---|
| 2026-12-26 | First use of the image storage `IMAGES`: the tinted band photos. At most five small JPEGs per watched band and source, far below the free 10 GB, 1 million writes and 10 million reads a month. | The app |
| 2026-12-26 | New secret `RAPIDAPI_KEY`: asks Spotify Cover API for header images. | Owner, `npx wrangler secret put RAPIDAPI_KEY` |
| 2026-12-26 | New secret `PAULA_EMAIL`: where Paula's daily email goes. | Owner, `npx wrangler secret put PAULA_EMAIL` |
| 2026-12-26 | New optional secret `WELCOME_MESSAGE`: the message on Paula's first visit. Stored on 2026-12-29. | Owner, `npx wrangler secret put WELCOME_MESSAGE < welcome-message.txt` |
| 2026-12-25 | Added a proxied placeholder record (`AAAA`, `100::`) for `raresp.net`, so that a Worker route can answer there. Email records were not changed. | Owner, dashboard |
| 2026-12-25 | Allowed the project's API token to edit Worker routes on `raresp.net`. | Owner, dashboard |
| 2026-12-25 | Dropped all v1 tables from the database `concert-watch`. v2 reuses the empty database. | `wrangler d1` |
| 2026-12-25 | Removed the v1 Worker's daily schedule. The v1 Worker stays online until the first v2 deploy replaces it. | `wrangler triggers deploy` |

## Headless browser

The binding `BROWSER` in `wrangler.jsonc` lets the Worker open a page in Browser Run, Cloudflare's headless browser (once called Browser Rendering). It is used for pages whose text has no coming date, because their list can come from a script. Read in the documentation on 2026-12-26:

- **Cost:** none on the free plan. It has [10 minutes of browser time a day](https://developers.cloudflare.com/browser-run/limits/) and [no price for more](https://developers.cloudflare.com/browser-run/pricing/): after that, Cloudflare answers with status 429 until the next day in UTC. On the paid plan, more than 10 hours a month would cost money.
- **The app's own limits:** 6 minutes a day in all, 20 seconds for one call and 3 calls a day for one page. Of the 6 minutes, the pages that Claude asks for with `read_page` may take 2; they have source 0 in the table. They are in `src/browser.ts`. Each call is a row in the table `browser_calls`, written before the call starts. The 10 minutes are for the whole account, so other projects can use them up too.
- **Rate limit:** [one call every 10 seconds](https://developers.cloudflare.com/browser-run/limits/) on the free plan, read on 2027-01-02. Above it, the answer is status 429 with error code 2001, which the app takes as busy and not as the end of the day. The binding's answer has not been seen live.
- **Screenshots:** `read_page` takes them with the [snapshot action](https://developers.cloudflare.com/browser-run/quick-actions/snapshot/), which gives the HTML and the picture in one call. Same cost: browser time.
- **What it may load:** only addresses that a normal fetch may open, checked by a pattern on each address. The documentation does not say whether Browser Run refuses a public name that leads to a private address.
- **Setup:** [no API token is needed for the binding](https://developers.cloudflare.com/browser-run/quick-actions/), and the documentation names no switch in the dashboard.

## What v2 reuses

- the Worker, database, image storage and email binding named in `wrangler.jsonc`
- the existing domain and email setup, with two verified recipients
