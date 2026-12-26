# Concert-watch UI implementation guide

Concert-watch is a private concert tracker for Rareș and Paula. It watches their chosen artists for European tour dates and emails them when new shows are found. Every date should make it easy to see where it was found and, when available, get tickets.

The visual direction is a late-night independent music player. Live photos carry the atmosphere. Warm typography, thin rules and compact playlist rows keep the interface calm. The player metaphor has three jobs. The queue holds upcoming concerts, volume controls how often a band is checked, and the transport controls let you browse shows.

## Reference screenshots

These reference images are in this folder. Use the guide for interaction details and the screenshots for composition, hierarchy and tone.

| Reference | What it shows |
| --- | --- |
| [Home](main.jpeg) | Featured show, icon-only transport, countdown hover and the open queue |
| [Bands · All](bands_expanded.jpeg) | Mixed artist list, alphabetical sorting, and an expanded row with dates and sources. The app sorts loudest first instead |
| [Bands · In common](bands_together.jpeg) | Active heart filter and a volume tooltip |
| [Spotify setup](choose_artists.jpeg) | Recommended order, independent checkboxes and sliders, selection count |
| [Email digest](email_digest.jpeg) | Two artist groups with ticket and source links |

Use the **Home** and **Bands** navigation shown in the Bands references across the signed-in app. The queue toggle is a Home control. The desktop references are widescreen compositions. Build fluid layouts that adapt to the viewport.

## Visual system

### Color

Use the first three colors as the palette anchors. The remaining values are implementation defaults for consistent component states.

| Token | Value | Use |
| --- | --- | --- |
| Canvas | `#161517` | Main page and email background |
| Text | `#F1E9DD` | Headlines, artist names, controls and essential information |
| Accent | `#F2A5B6` | Play, primary actions, hearts, active filter and elapsed timeline |
| Text on accent | `#1B1518` | Text and icons on filled pink controls |
| Muted text | `#B7ABA8` | Venues, source metadata, secondary copy and muted rows |
| Raised surface | `#221E21` | Open row detail, drawer and tooltip surfaces |
| Selected row | `#37282E` | Current queue item and expanded artist row |
| Divider | `#514749` | Hairline rules, subtle borders and separations |
| Inactive track | `#766D70` | Remaining timeline and slider tracks |
| Spotify green | `#1ED760` | Border and text of the **Followed** tag, and nothing else |

### Type and imagery

- **Archivo** for display text and strong artist names. Use roughly 700–800 weight for prominent headings. The desktop greeting can start around 28–36 px, with the artist name on Home scaling from roughly 32 to 64 px.
- **Inter** for body text, actions, labels and short status messages. Start around 14–16 px and use weight and spacing to make dense rows easy to scan.
- **IBM Plex Mono** for dates, volume values and short uppercase labels. Use modest tracking for labels such as **NOW PLAYING** and **NEXT CONCERT**. Keep prose and venue names readable in sentence case.
- Use realistic, grainy gig photography with warm blacks and dusty rose, amber or sepia light. On Home, crop the photograph wide and keep the text area dark enough for ivory text. Artist thumbnails should be compact and consistently cropped. Use a dark text treatment and the artist name when an image is unavailable.
- Use near-square image edges, one-pixel rules, flat fills and minimal shadow. Reserve full circles for Play and small control markers. Keep the primary pink action visually stronger than ticket links, secondary actions and filters.

The screenshots establish the type style. The named font families, sizes and secondary tokens above are proposed implementation defaults. Use system sans and mono fallbacks for the app and email.

## Shared UI

| Element | Visual treatment and behavior |
| --- | --- |
| Signed-in header | **Hello, Rareș** or **Hello, Paula** at left. **Home**, **Bands** and the other person's name, which leads to their bands, at right, with a thin pink underline under the active view. A pending Review entry can appear during setup or when decisions are waiting. On phones, use two bottom tabs for Home and Bands. |
| Main action | Flat dusty pink with dark text, compact corners and an explicit verb. Outlined and underlined actions sit one level below it. |
| Playlist row | Small photo, strong artist name and aligned data columns. Thin rules and consistent padding let 20–50 artists scan as a list. A pink heart after the name means both people follow that artist. |
| Player controls | Previous `\|◀`, round pink Play `▶` and Next `▶\|`. Use icons alone visually, with accessible names **Previous concert**, **Open concert** and **Next concert**. |
| Volume slider | Range of 0–100 with a cream round thumb and a gray unfilled track. On hover, keyboard focus or drag, show the resulting cadence, such as **Checked every 2 days**. On touch, reveal it while adjusting. |
| Shared volume | Both sliders move freely. In Bands, a small pink heart on the track marks the other person's volume, unless they muted the band, and stays readable under the handle. When theirs is louder, or only you muted the band, the popup says that it is still checked and how often, taking a second line on a narrow screen. |
| Mute | A speaker button replaces the number beside the slider. It has no lines at 0 and one to three as the volume rises, and is crossed out when muted. It controls the signed-in person's alerts for that artist. Muted rows are dimmed and their slider does not move. Zero volume is not muted. In Choose bands the icon only shows the level. |
| Sources | Underlined source links show the page that was watched or that supplied the date. Pair an external-link icon with text. Show a short **Added by you** label next to user-added sources. |

The initial check-cadence anchors from the product brief are 100 daily, 75 every three days, 50 every nine days, 25 every twenty-nine days, and 0 every ninety days. Use the actual cadence from the scheduling logic in tooltips so all views show consistent values.

## First visit

### Sign in and connect Spotify

Spotify is the only login. The login page uses the same charcoal canvas and is empty except for one **Login with Spotify** button, with one line of text above it only when something went wrong. After login, greet the person by name.

### Choose bands to watch

Show this immediately after Spotify connects. The greeting stays at left and **Spotify connected** at right confirms success. Use a full-width checklist styled like Bands, with search, **Select all**, a checkbox for each artist and an editable volume slider.

- List the person's followed artists and their most played ones (top 100 of either period), and rank them using two top-artist signals, roughly the past year and past six months, plus the number of saved songs per artist. The rank sets initial list order and starting volume. Keep the exact weighting in the recommendation logic so it can be tuned independently of the UI.
- Give followed artists a **Followed** tag: a pill with a Spotify green border and text on a transparent background.
- Leave every artist unchecked initially. The checkbox controls whether the app watches an artist. The slider controls their check frequency if selected. Keep the recommendation order fixed while the user adjusts volumes.
- Keep the selected count and **Start watching N artists** visible in the bottom action bar. **Skip for now** supports choosing zero. Search narrows the visible results while selections remain intact.
- Mark artists the other person already follows with a pink heart. If grouping inactive artists from the original brief, use a collapsed **Probably not touring** section below the ranked list.

### Review imported bands

Use the same photos, typography and compact lists. Show lookup progress as websites, tour pages, photos and logos arrive. **Looks right** supports **Approve all**. **Needs a look** presents one artist with a photo, short description and links, then **Approve**, **Edit** and **Reject**. Users can leave and return. Bands already approved by the other person skip this step.

## Home and concert detail

### Home

Center the selected concert in a wide **Now playing** photo. Put the artist, shared heart when applicable, date, city and venue over the darker part of the image. Land on the nearest upcoming show.

- The right-hand **Queue** opens and collapses with a visible toggle. List upcoming shows chronologically with a date, artist and city, and use a rose tint and slim pink edge for the selected row. Closing the queue gives the player the available width. On phones, use a drawer or sheet to keep the photograph and controls usable.
- Click a queue row or use Previous and Next to change the active photo, concert information and countdown together. Disable the relevant skip control at either end. Play opens the page where the concert was found.
- Center a thin countdown beneath the controls. The left endpoint is the announcement date, or **Found** with the ingestion date when the announcement date is unknown. The right endpoint is the concert date. The pink playhead marks today's position in that interval, with pink for elapsed days and gray for days remaining. Hover or focus it to show **7 days left** or the corresponding value. Support tap on touch. Clamp the marker to the endpoints and handle a same-day announcement without displaying a broken track.
- When there are no dates, show **No new dates yet** and the next check when known. Hide controls that have no show to act on.

### Concert detail, shown in the player

There is no separate concert page. Opening a concert from Bands or an email selects it in the player on Home.

Carry over the artist image and show date, city and venue first. Place **Tickets** alongside the price when known. Show the original listing with its source name or domain and the date it was seen. Apply the same structure when opened from Home, Bands or the email. Mark moved and cancelled dates explicitly, and show the replacement date or venue when available.

## Bands

The default **All** view lists the user's bands loudest first. **♥ In common** filters the same list to artists both people follow. Put counts on both filters and keep search available. Provide **Add band** and **Sync Spotify** in the toolbar.

- Make **Artist**, **Next concert** and **Volume** sortable. Show the active sort direction and let a second click or tap reverse it. Give artists with no announced dates the quiet label **No dates yet**.
- Rows contain a chevron, photo, artist and optional shared heart, next show, volume and mute. Use the chevron or artist area to open row details. Slider and mute actions have their own click targets.
- Expand details directly below the artist. At desktop width, use two panes. **Concert dates** shows the count and scrolls inside a fixed-height area with a visible scrollbar. Use compact date, city and venue rows, each opening that concert in the player. **Sources** lists watched pages and includes an inline **Paste a source URL** field with **Add source**. Label user-added links and show a source failure next to the affected link. On a narrow viewport, stack dates above sources and preserve the date list's height limit.
- Any artist detail view from the original brief should reuse these date and source components. It can add a larger artist photo, last-check times and a separate **Unconfirmed** section for possible dates awaiting a trusted source.

### Equalizer and admin

The original brief also includes an Equalizer and a private admin view. Use the shared component styles where these are in implementation scope. The Equalizer opens from Bands with **Saved songs** and **Recent listening** faders, a reordered preview and **Save** and **Reset** actions. It updates suggested levels and preserves manual adjustments. The Rareș-only admin view groups master monitoring volume, failing sources and pending work. Show a concise paused status when the master volume pauses all checks.

## Email digest

Send up to one digest per day when there are new dates. Use a narrow, single-column version of the app's charcoal, cream and dusty-pink design. Start with **Hello, Rareș** or **Hello, Paula** and a count of the new dates. An example subject is **3 new concert dates from your bands**.

- Put the highest-priority artist first. Each artist group has the wide photo of the band (pink when both people watch it, sepia otherwise; beside the name on a computer, above it on a phone, or a small Spotify photo until one is made), name, shared heart when applicable and a short summary such as **2 dates added**.
- Give each date its own compact row with date, city, venue, price when known, **Tickets** when available and a visible source link. Show up to five dates per artist with a link to the full list if there are more.
- Finish with a pink **See all concerts** button that opens the queue, plus **Mute a band** and **Pause alerts** links. Keep show details and actions readable as live text. On phones, move links below the venue when needed.

## Status copy and responsive behavior

Use short messages next to the affected content. A Spotify reconnect prompt should explain that existing concert watching continues. Show lookup progress within Review, source errors in Sources, and concert changes on the affected date. Keep the main actions reachable with the keyboard. Give icon-only buttons accessible names, and expose selection and sort changes through the controls as well as color.

Reuse the same date, city and venue hierarchy on the Home queue, expanded artist rows, concert detail and email. On mobile, let the Bands row wrap into an artist and next-date line with a full-width slider below.
