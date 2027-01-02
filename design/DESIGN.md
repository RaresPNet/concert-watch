# concert-watch v2: design

Status: draft 8, 2026-12-25. Items marked **[proposed]** are Claude's suggestions, not yet confirmed by Rareș. Reference images are in `design/`, and `design/design_guide.md` describes the look.

## 1. What it is

A private web app for two people, Rareș and Paula. Each picks artists they care about. The app watches trusted pages for those artists and emails them when a real concert is announced.

**Phase 1 succeeds when** both people can add their artists without help, every emailed date is real, every concert date in an email links to the page it came from, and the emails look good every time.

The v1 failures that shaped this version:

- It announced that Tool were playing in Cugir, Romania.
- It could not find the right pages for a band, and correcting it was hard.
- Email quality varied because each one was written from scratch.

## 2. Scope

| Phase 1 | Phase 2 | Not planned |
|---|---|---|
| Private web app | "Plan this trip" for a chosen date | Email replies |
| Spotify import | Flight routes and rough prices | Buying tickets |
| Source research and review | "Best date" including travel cost | More users |
| Scheduled checks | Calendar availability | Recommending new artists |
| Templated emails | | |
| Seeing each other's artists | | |

No flight, route or travel-price code belongs in phase 1.

## 3. Main flows

### 3.1 Signing in

Spotify is the only login. The app knows two people, Rareș and Paula, by their Spotify accounts and greets each by name. The account that gets the daily email is Rareș, and the next account that connects is Paula. Every other account is refused, and nothing of it is saved. There are no passwords, emailed codes or invite codes.

### 3.2 Choosing artists

1. The user connects Spotify and presses "Sync my artists".
2. The app lists the artists they **follow** and their **most played** ones (the top 100 of the last year or of the last six months), each once, loudest first. An artist known only from saved songs is not listed. Each has a volume already set from their listening (section 4).
3. Artists known to have split up or died go in a separate "Probably not touring" list. They can still be picked, because bands reunite.
4. The user removes any they do not want, adjusts sliders, and presses "Start watching". Expect to pick about 50 artists per person, so up to 100 distinct artists.
5. An artist that is not listed can be added by name. The app looks the name up on Spotify. When several artists have that name, it offers each with its photo, a release and a link to its Spotify page. An accent makes another name.

A later sync only suggests newly followed or most played artists. It never removes an artist or changes a volume the user set.

Spotify logins expire after 6 months. This only affects syncing. Watching continues, and the button asks the user to reconnect.

### 3.3 Researching and reviewing

"Start watching" queues a research job per artist. Claude proposes:

- the exact identity (MusicBrainz ID), with a short description to tell similar names apart
- the official website and tour page
- the Ticketmaster artist ID, if there is one
- other pages worth watching, such as a promoter or venue
- a logo

An official site or tour page that Claude knows of but cannot open is suggested too, marked as such. The app tries to open it and says when it links to the band's Spotify artist. Such a band always needs a look, and only a press on that one page approves it.

**An artist is not watched until someone approves its sources.** Either person can approve for a shared artist, once for both.

**[proposed]** To keep 50 reviews quick, results are split in two:

- **Looks right:** independent sources agree on the identity and official site. Shown as a list with one "Approve all" button.
- **Needs a look:** similar names, no official site, or sources that disagree. Shown one card at a time to approve, edit or reject.

After approval, the first check records dates that are already announced. They appear in the app and in one "already on" email per batch, not as new announcements.

### 3.4 Checking for changes

Each approved source is checked on the schedule set by the artist's volume (section 4). An artist watched by both people is checked once, at the louder of the two volumes.

1. Ask the site whether the page changed, when it gave an `ETag` or `Last-Modified`. If it says no, stop. Else fetch the page. Use a headless browser only when the text of the page has no coming date; such a page is opened there at each check.
2. Extract the relevant content: the structured event data and the text about concerts.
3. Compare what is still to come with the last version. On a page about many bands, only what names this one counts. If nothing changed, note the time of the check and stop.
4. If something changed, code reads the event data.
5. Where that is not enough, queue a reading job for Claude.

One page is checked each minute, so a page that is due waits for its turn. A page that Claude is still reading is not checked. A check that fails keeps the dates and is tried again after an hour and after a day, and then at the normal time. "Check now" checks a page at once; a page whose last reading failed, or that has unconfirmed dates, is then read in full.

The raw page is never hashed, because ads, banners and scripts change constantly.

### 3.5 Deciding whether a date is real

A date is **confirmed** only when all of these are true:

- It came from an approved official source or from Ticketmaster under the approved artist ID.
- If Claude read it from a page, Claude supplied the exact passage it came from.
- Code found that passage in the saved page text, and the passage contains the date and the city. If the page leaves out the year, the day of the week beside the date can prove it: it fits this year, the next one, or neither.

Everything else is **unconfirmed**. It is shown in the app with its source and is never emailed as a concert. A user can confirm or dismiss it.

A confirmed date that a complete new reading no longer finds on any page is shown as "No longer listed", with the day it was last seen, until it is over. It is not reported as cancelled unless the source says so. A date that no page ever confirmed may disappear.

### 3.6 Email

Each person gets at most one email a day, and none when there is nothing new. Triggers:

- new confirmed dates, anywhere in Europe
- a date moved, changed venue, or was cancelled
- tickets go on sale within 3 days, when the sale date is known

**Contents, in order:**

1. **Subject:** the loudest artist's news, such as "Artist announced 18 European dates".
2. **Intro:** one or two sentences from Claude.
3. **One block per artist, loudest first:** photo (the wide one, pink when both watch the band and sepia otherwise; until it is made, the small one from Spotify), name, what changed, one line from Claude, and "You both follow them" when true.
4. **Dates in each block:** day and date, city, venue, ticket price and sale date when known, a ticket link, and the source.
5. **Long tours:** up to 5 dates, then a link to all of them in the app. Order: Romania first, then lowest known ticket price, then earliest date.
6. **Footer:** links to the app, to mute an artist, and to pause emails.

**Each concert is emailed once.** A second concert of a band on a day that was already emailed, in another city or venue, is emailed too; another spelling of the same concert is not. When a look finds nothing to send after all, that person's concerts are looked at again an hour later.

**Dates to check** end the email: for each band the number of new unconfirmed days and a link to its row in the app, with no date, place or source. Each is counted in one email only, and an email holds only this part when there is nothing confirmed to send.

**Every concert date shows its source**, for example "Listed on artist-site.com, seen 25 Dec", linked to that page. It uses the evidence already stored when the date was confirmed, so no extra research is needed.

The template is fixed HTML with a plain-text version. Code fills in all dates, venues, prices, images and links. Claude writes only the subject, intro and one line per artist, using only the facts it was given. Each has a length limit and a plain fallback, so the email still goes out if Claude is unavailable.

### 3.7 The two of you

- Each person can see the other's artists, but only change their own list.
- Shared artists get a pink heart after their name, on Home and in Bands, and can be filtered with "In common". In "Choose bands to watch" the heart marks what the other person watches.
- The other person's bands have their own menu item, with their name, once they have connected. It lists each band with its next confirmed date and their volume, loudest first. Nothing there changes their list.
- One tap adds an artist from that list, at the volume that the own listening gives, or at 50.

## 4. Volume

Each artist has a **volume** from 0 to 100, shown as a volume slider. It replaces v1's priority labels. It controls two things: how often the artist's sources are checked, and how prominent the artist is in the app and emails. It does not limit distance.

### Starting volume

Spotify provides ranked lists of most played artists, not play counts. Saved songs count most, and **either signal is enough on its own**: a band with many saved songs starts loud even if it is rarely played.

```
Saved     = ln(1 + saved songs) / ln(31), at most 1
Listening = 0.6 x Year + 0.4 x HalfYear
            (each is 1 - (rank - 1) / 100, or 0 when not in the top 100)

volume = 20 + 80 x (1 - (1 - A x Saved) x (1 - B x Listening))

A = 0.9 and B = 0.6 by default
```

| Situation | Volume |
|---|---|
| Rank 1, 30 or more saved songs | 97 |
| Never in the top 100, 30 or more saved songs | 92 |
| Rank 50, 10 saved songs | 79 |
| Rank 1, no saved songs | 68 |
| Never in the top 100, 5 saved songs | 58 |
| Followed, nothing else | 20 |

- Artists added by name start at 50.
- Once a user moves a slider, that value is theirs and the formula no longer changes it.
- Milestone 1 tests the defaults on Rareș's real library, and checks that Spotify returns ranks up to 100.

**Equalizer.** Each person can change A and B for themselves with two faders, "Saved songs" and "Recent listening". The list reorders live as a preview. Saving affects only that person's untouched sliders. A reset button restores the defaults.

### How often sources are checked

The admin page has one **master volume**, 100 by default.

```
days between checks = 90 ^ (1 - (volume / 100) x (master / 100)), rounded
```

| Artist volume | Master at 100 | Master at 50 |
|---|---|---|
| 100 | every day | every 9 days |
| 75 | every 3 days | every 17 days |
| 50 | every 9 days | every 29 days |
| 25 | every 29 days | every 51 days |
| 0 | every 90 days | every 90 days |

- No watched artist that is not muted is checked less than once in 90 days.
- Raising a slider brings the next check forward immediately.
- Hovering, focusing or dragging a slider shows a popup with the result, such as "Checked every 9 days". On a phone it appears while touching.
- Master at 0 pauses all checks, and every page shows that clearly.

### Artists you both watch

- The artist gets a pink heart tag in both lists as soon as both people watch it.
- It is checked at the louder of the two settings, of those who did not mute it.
- Each slider moves freely from 0 to 100 and saves only its own person's volume. It never moves the other one.
- In Bands, a small pink heart on the track marks the other person's volume. It stays readable under the handle and takes no clicks or touches.
- The popup says how often the band is checked. When the other person's volume is louder and gives fewer days, it says so: "Paula has this louder, so it is checked every 2 days". It changes while the slider is dragged.
- When the other person muted the band, their volume does not count: no heart and no notice. When only I muted it, the popup says "Muted for you, still checked every 2 days".

### Mute

Each row has a speaker icon, which shows the volume: no lines at 0, then one, two or three, and a cross when muted. It is a button that mutes and unmutes. Mute is stored apart from the volume, so unmuting brings the same volume back, and a muted slider does not move. A volume of 0 is not muted. Muting stops all emails about that artist to that person. It works on shared artists too: the other person's emails and the checks continue, and a muted person's volume no longer counts. If everyone watching an artist mutes it, checks stop.

### Best date

The goal is the lowest total cost: ticket plus getting there. Phase 1 knows only the ticket price, and only where the source gives one, so it does not call any date "best".

Phase 2 adds a rough total cost per date and a "Plan this trip" button. The email button opens a page in the app where the user confirms the request, because mail scanners open links automatically. The plan arrives as a second email.

## 5. Architecture

| Part | Choice |
|---|---|
| App, API, scheduled checks | One Cloudflare Worker |
| Data | D1 |
| Images, saved page text | R2 |
| Sign-in | Spotify login, two accounts only |
| Email sending | Cloudflare, to the two verified addresses only |
| Pages needing JavaScript | Cloudflare Browser Run, the headless browser |
| Research, reading, email copy | Claude scheduled task, on the existing subscription |

**No Anthropic API key in phase 1.** Nothing in the app can create a Claude API bill.

### Address

The app lives at `raresp.net/concerts`, on a Worker route. The rest of the domain stays free for other things.

- Every page, file, API call and return path of the app starts with `/concerts`, also when it runs on a developer's computer.
- Cookies are limited to the path `/concerts`.
- The Worker's `workers.dev` address stays on, but answers only the MCP server. Everything else there is "not found".

### How the app and Claude work together

The Worker keeps a job queue with three job types: `research`, `read_page`, `write_email`. It starts the Claude task through the task's API trigger. Claude collects jobs and returns results through a small MCP server on the Worker.

- The trigger carries no job data. Claude always collects work from the queue.
- The task also runs once a day, so a failed trigger only causes a delay.
- Jobs can be claimed once, time out, and are retried at most twice.
- Results are checked by code before being saved. Claude cannot mark a date as confirmed or send an email.
- While it holds a job, Claude can ask the app to read a public page that it cannot open itself (`read_page`): the title, text and links, and a screenshot on request. At most 10 pages for each job. The full browser is used when the plain page has hardly any text or Claude asks for it, and for at most 2 of the 6 minutes a day. A site that refuses the app too stays closed.
- Page content is untrusted. Instructions found in a page are ignored.

The API trigger is a preview feature and may change.

### Open without login

These have to work for somebody who is not logged in:

- The MCP server uses its own secret token.
- Email images are served from a public path with unguessable names.

### Free plan limits

| Limit | Effect | Plan |
|---|---|---|
| 50 outgoing calls per run | 100 artists do not fit in one run | Check a few artists per hourly run |
| 10 ms processing per request | Parsing large pages may fail | Measure in milestone 1 |
| 10 min of headless browser a day | About 60 pages at 10 s each | Use only where needed, and stop at 6 min, of which Claude's pages get 2 |

If milestone 1 shows that parsing does not fit, move to the $5 plan instead of designing around it.

## 6. Data

| Table | Holds |
|---|---|
| `users` | The two people and their Spotify connection |
| `artists` | Identity, status, photo addresses, focus point and logo |
| `photos` | The stored versions of the photos |
| `watches` | Who watches which artist, own setting, whether it was set by hand or matches the other person, and mute |
| `sources` | Pages per artist: type, approval, how to fetch, last content, health |
| `events` | Date, city, venue, price, sale date, status, confirmed or not |
| `evidence` | Per concert date: the page link, exact passage, and when it was read |
| `jobs` | Work queued for Claude |
| `notifications` | What each person has been told, and when it was delivered |

Rules:

- An event is unique by artist, local date and city.
- Concert dates are stored as local dates, with the time separate and optional.
- A notification is marked as sent only after the send succeeds.
- Spotify provides the artist's ID, name and the addresses of its photos. Only tinted versions of them are stored (see Band photos). Other details come from elsewhere.

## 7. User flow and screens

### First visit

1. **Log in:** one button, "Login with Spotify", then "Hello, Paula".
2. **Connect Spotify:** done by the same login.
3. **Your artists:** followed and most played artists as a playlist, each with a volume slider. "Start watching" at the bottom.
4. **Review:** results arrive as research finishes. Approve the clear ones together, look at the doubtful ones. The user can leave and return.
5. **Home:** concerts already announced for their artists.

Paula's first visit starts on a page of its own instead, until she watches her first band, and never again after that. It has the eye logo with its animation, the greeting "Dragă iubito,", Rareș's message, and a bar for the reading of her library, then "Continue" to "Choose bands to watch". Nothing moves on by itself. The message is the secret `WELCOME_MESSAGE`, plain text with its line breaks, and only the two logged-in people ever get it. Without it the page has the greeting and the bar. Rareș can preview the page at `/concerts/paula`, from a menu item "Paula" until she has connected.

### Everyday use

An email arrives, the user taps a date, and the app opens with that concert in the player. It has the ticket link and the source.

### Screens

| Screen | Contents |
|---|---|
| Home (the player) | One concert "now playing", previous and next, countdown bar, queue on the side |
| Bands | Playlist, loudest first, sortable by column, with sliders, heart tags and mute. Filters: All and In common |
| The other person's bands | Their list, loudest first, with next concert, volume and one-tap add |
| Expanded band row | All dates, unconfirmed dates, and sources with a field to paste a new one. Replaces a separate artist page |
| Choose bands | The Bands list in selection mode, after a Spotify sync |
| Equalizer | Two faders for the starting volume, with live preview |
| Review | The Bands list filtered to "To review", with rows that expand |
| Admin (Rareș) | Master volume, failing sources, waiting jobs, last checks |

**Choose bands** follows `design/choose_artists.jpeg`, with these additions:

- Each row starts with a checkbox, **not ticked** by default. "Select all" ticks every row.
- The "Next concert" column becomes "Why", such as "86 saved songs, #4 this year".
- Sliders and heart tags work as usual. Rows are sorted loudest first.
- Followed artists have a "Followed" tag: a pill with a border and text in Spotify green, on a transparent background.
- Bands that split up sit in a collapsed "Probably not touring" group at the bottom.
- A pink "Start watching 48 bands" button stays visible at the bottom. The Equalizer opens from the header.
- Later syncs open the same screen with only the new bands.

**Review** reuses `design/bands_expanded.jpeg`:

- A pink "To review" filter with a count appears in Bands only while something is waiting.
- A row shows "Researching" until its result arrives, then "Looks right" or "Needs a look". A band that is watched already comes back under "To review" when a later search finds a page, as "New page to approve" or "Needs a look". It does not come back for pages that were left undecided when another page was approved.
- The expanded row shows the photo and a one-line description on the left, and the proposed sources with "Add source" on the right. Its buttons are "Approve", "Search again" and "Not this band". "Search again" looks once more, removes nothing and calls nothing wrong: the suggestions that nobody has decided on stay, also while it runs, and the pages it finds join them. The newest search that found something says who the band is, unless all its pages were removed. The band needs a look when an earlier search, of which a page is watched or still suggested, gave another MusicBrainz ID or another official site. The row of a watched band shows such doubts while it has undecided suggestions. "Not this band" is for a wrong artist: it removes the pages that were found and searches for another. Both keep pasted links. A suggested address that is not that of a public web page cannot be used: a band whose suggested official site is one needs a look, and the next search is told not to send such an address again, without calling it wrong. A link with letters that are written as codes is shown decoded and shortened, with a host name in its `xn--` spelling too.
- "Approve all that look right" sits above the list.

There is no separate concert page. Concerts are shown on the main page, as a player with a queue. Previous and next switch between concerts. A date in Bands or in an email opens the player with that concert selected, showing venue, price, tickets and source.

**Adding a source:** a URL pasted by a user joins the band's list of suggested sources, marked "Added by you". The app fetches it at once and says whether it could open it, and, once it reads concerts, whether it found dates. The row stays open for the next one. The link is not read until the person approves it, on its own or with "Approve", which includes a pasted link that could not be opened. A band with a waiting link is under "To review"; one that is watched already shows "Link to approve" there. A band has at most 10 approved and waiting pages together.

**[proposed]** Player controls:

- Previous and next move through the queue.
- Play opens the page where the concert was found.
- The bar runs from the day the concert was announced to the day of the concert, with the days left above the handle. When the ticket sale date is known, it is a marker on the bar.

### Visual language

The images in `design/` set the mood. Colours come from `design/design_guide.md`. Where a label, button, layout or sort order in the images or the guide differs from this document, this document wins.

- **Pink always means something.** It marks what is active, what to press, or what the two people share. It is never decoration.
- **The logo is the one exception** to the rules on pink and gradients: the eye keeps the colours and gradients of its artwork.
- **Two typefaces.** A heavy, friendly sans for names and headings. A monospace for dates, cities and column headers, like a hi-fi display.
- **Thin cream lines** separate content. No cards, shadows or gradients. Corners are square or slightly rounded. The one gradient besides the logo is a soft, quiet light that moves across a thumbnail while its photo loads.
- **Band photos are dark and two-toned.** Pink for the selected band, sepia for the rest. This makes any mix of photos look like one set. Logos are optional, in cream.
- **Desktop first.** Phone layouts of the app come later. The email must still work on phones, because that is where it will often be read.

**Band photos.** `design/photo-treatment.js` is a working version, and `design/photo-treatment.png` shows its results.

**Thumbnails.** Each row of Choose bands and Bands has a square thumbnail, pink when the row is ticked or open and sepia otherwise. Bands shows the stored thumbnails when they exist. Else, and in Choose bands, the browser makes it from Spotify's image as the row comes near, with the crop, levels and tones of `photo-treatment.js`, and no focus point. For that the app stores the address: it keeps it while reading followed and most played artists, and asks Spotify for those of watched bands that lack one, a few each minute. The thumbnail is no link: a click on it ticks the band in Choose bands and opens the row in Bands, whose open row links to the artist on Spotify. While Bands is open, it asks the app for the addresses that are still missing. A band without a photo, or one whose photo cannot be read, has no square, only its space.

**Wide photos** are the header images of Spotify's artist pages, found through [Spotify Cover API](https://rapidapi.com/karottenbunker/api/spotify-cover-api) (decided by Rareș on 2026-12-26). A band without a header, or whose header cannot be loaded, uses the largest square photo from Spotify's own API.

1. The clock asks about each watched band once, a few bands per run and never more than 100 calls a day. A failure is tried again a day later, a band without a header after a month. After status 401, 403 or 429, nothing is asked for a day. Only addresses on `i.scdn.co` and `image-cdn-fa.spotifycdn.com` are kept.
2. Home and Bands, in the browser of a logged-in person, make the versions that their watched bands lack, one band at a time, and upload them: the player at 1120 x 440 in pink, the email at 600 x 336 and the thumbnail at 144 x 144 (from today's square) in pink and sepia. An upload that fails is tried once more after a few seconds, and then the band is left alone for an hour; a photo that cannot be loaded or treated, for a day. Nothing counts as failed once the page is being left.
3. Each wide version is cropped around the focus point, its levels are evened out so all photos are equally dark, and its brightness is mapped to the two-tone palette. A new photo or focus point gives new versions under new addresses.
4. The app stores only the finished versions, never an original. It serves them without a login, under random names, because emails need them. They are deleted when nobody watches the band.

Home shows the player version under the text, with a dark fade behind the text. It asks for each photo once: the selected one, then up to 10 others one after another, by how near their band's next concert in the queue is, ahead before behind. A concert that is hovered, focused or pressed in the queue loads its photo at once, and a browser that asks to save data loads only these and the selected one. In the open row of Bands, whoever watches the band can move the focus point, by a click or the arrow keys, and switch between the wide and the square photo. That is saved for both people. A new source starts at the default focus point. While new versions are made, Home shows the last finished one.

Automatic cropping without a focus point was tested and rejected, because it cut off heads. Without a photo, the band gets a plain tile with its name.

**Email differences:** most email apps ignore custom fonts, so the email uses Arial and Courier New as fallbacks and must look right with them. Built with tables, no scripts. The ticket button moves below the venue on narrow screens. Test in Gmail on the web and on a phone, in light and dark mode.

## 8. Milestones

Each milestone is usable on its own and becomes several small issues.

1. **Three bands, end to end.** Rareș alone, without sign-in for now: Spotify connection is the only door. Pick three bands, find their sources, confirm them or add others, read the concerts, show them in the player on Home, check pages on schedule, and email new dates.
2. **Every band.** The full list, health page, master volume, equalizer and the "Probably not touring" group. Probably on the $5 plan.
3. **The full look.** Photos, logos, the finished email with all its triggers, and phone layouts.
4. **Sign-in and Paula.** Sign-in for both, and the shared features.

### Tests that must always pass

- **The Cugir test:** a search result or unapproved page claiming "Tool, Cugir" never reaches an email.
- **The byron test:** "byron" and "Byro" stay separate artists.
- **The banner test:** a page whose ads change but whose dates do not creates no job.
- **The repeat test:** running the same check twice sends one email.
- **The source test:** no email leaves with a concert date that lacks a source link.

## 9. Starting over in the existing repository

v2 is built on `main` in the existing `concert-watch` repository, which stays private for now. v1 is no longer used, and its code is on the branch `decommissioned`.

1. Stop v1. Its Claude scheduled task is already off. An agent removes its Worker schedule.
2. Tag the last v1 commit as `v1`, then remove the v1 code from the working branch so the loop does not copy from it.
3. An agent scans the whole git history for secrets and personal email addresses, and reports the findings without printing any secret. **The repository stays private until this issue is closed.** Any secret that was ever committed is replaced.
4. Use a new, empty database. Nothing is migrated from v1.
5. Keep both users' email addresses in configuration secrets, never in code, tests or issues.

## 10. Development process

### Cloudflare access for agents

Agents do the Cloudflare work, so Rareș does not have to.

- Use `wrangler` first, with an API token limited to this project's needs. Schedules, deploys, databases and secrets all work this way and leave a trace in the repository.
- `wrangler` is also the cheaper method: one short command instead of many page reads. Use the web-use skill with Rareș's logged-in Firefox tab only for settings `wrangler` cannot change.
- The loop may do both unattended.
- Never touch billing, domain registration, or other projects. Record every change made in the browser in `docs/cloudflare.md`.

### The loop

- A design conversation turns milestones into GitHub issues. A Claude Code loop implements them.
- Issue format: Why, Build, Done when, Leave alone, Depends on. About 100 words.
- One issue is one PR. Split it if it would pass about 1,000 changed lines. A few small issues may share a PR.
- One PR is open at a time. Opus runs the loop and reviews, and Sonnet builds. Several Sonnets may share one issue when its pieces are separate.
- An issue labelled `hard` says why and is built by Opus. Opus also gets one try when Sonnet's work fails review twice.
- The main branch is protected. CI is required, and a skipped check does not count as passed.
- The loop stops when the queue is empty.
- Questions for Rareș go to an owner inbox file, with a recommendation and a safe default.
- Bugs found along the way become draft issues immediately.
- Text that Claude reads at runtime never mentions repository files or design sections.

## 11. Open questions

None blocking. Decisions that come up during the build go to the owner inbox.
