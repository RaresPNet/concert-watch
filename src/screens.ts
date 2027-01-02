// What a connected person sees: Home, "Choose bands to watch" and Bands.

import { loudness, suggestions, watched, type Band, type Suggestion } from './bands';
import { PAGE_CALLS } from './browser';
import { byDay, concerts, dueAt, progressOfPages, type Concert, type Progress } from './concerts';
import { importOf, type Import } from './import';
import { researchJobs, type Research } from './jobs';
import { withoutName, type Unopened } from './research';
import { header, page, PROBLEMS, progressText, shell } from './page';
import type { Name, Person } from './people';
import { photoMayCome } from './photos';
import { BANDS_SCRIPT, CHOOSE_SCRIPT, MAKE_PHOTOS_SCRIPT, PHOTO_SCRIPT, PLAYER_SCRIPT, PROGRESS_SCRIPT, VOLUME_SCRIPT, WELCOME_SCRIPT } from './scripts';
import { allSources, approvedPages, identities, MAX_PAGES, reviewOf, type Said, type Source } from './sources';
import { checkedText, MUTED_TEXT, popupText, type Theirs } from './volume';
import { crops, playerPhotos, thumbnails, type Crop } from './versions';
import { publicUrl } from './web';
import { isEncoded, readableAddress, readableHost } from './address';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escape = (text: string) => text.replace(/[&<>"']/g, (sign) => ENTITIES[sign]);

const progress = (state: Import) => `<p id="progress" role="status">${progressText(state)}</p>
<script>${PROGRESS_SCRIPT}</script>
`;

const CONNECTED = '<p class="status">Spotify connected</p>\n';

const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21C5 15.5 2 12 2 8a5 5 0 0 1 10-1.5A5 5 0 0 1 22 8c0 4-3 7.5-10 13z"/></svg>';

/**
 * The heart after the name of a band that someone else watches too: `said` is its text for screen
 * readers. Beside the name and not in it, where scripts read the name.
 */
const heart = (said: string, attributes = '') => `<span class="heart"${attributes}>${HEART}<span class="unseen">${said}</span></span>`;

/** The bands that the other person watches. None before they have connected. */
const bandsOf = async (env: Env, other?: Person['other']) => (other?.id ? watched(env, other.id) : []);

/** What the preview shows while the secret is not stored. Paula never sees it. */
const NO_MESSAGE = `<p class="message placeholder">No message yet. Write it in welcome-message.txt, then run (in Git Bash or Command Prompt):
<code>npx wrangler secret put WELCOME_MESSAGE &lt; welcome-message.txt</code></p>`;

/**
 * Paula's first visit: the greeting, the message, and the reading of her library, then "Continue".
 * With `preview`, it is what Rareș sees of it: nothing on it reads Spotify or moves on.
 */
export function welcomePage(env: Env, state: Import | null, preview = false): string {
	const done = !state || state.phase === 'done';
	const text = env.WELCOME_MESSAGE?.replace(/\r\n?/g, '\n').trim();
	const message = text ? `<p class="message">${escape(text)}</p>` : preview ? NO_MESSAGE : '';
	const share = state?.phase === 'saved' && state.saved_total ? ` max="${state.saved_total}" value="${state.saved_read}"` : '';
	const loading = done
		? ''
		: `<progress id="bar" aria-label="Reading from Spotify"${share}></progress>
<p class="status" id="progress" role="status">${progressText(state)}</p>
`;
	const lost = ['expired', 'refused'].map((problem) => `<span id="${problem}" hidden>${PROBLEMS.get(problem)}</span>`).join('');
	const script =
		done || preview
			? ''
			: `${lost}
<p id="login" hidden><a class="button" href="/concerts/spotify/login">Login with Spotify</a></p>
<script>${WELCOME_SCRIPT}</script>
`;
	const other = done ? '<a href="/concerts/paula">See it loading</a>' : '<a href="/concerts/paula?done">See it finished</a>';
	return shell(
		'Welcome',
		`<main class="welcome">
${header('Paula', '', 'Dragă iubito,')}
${message}
${loading}<p id="continue"${done ? '' : ' hidden'}><a class="button" href="/concerts/choose">Continue</a></p>
${script}${preview ? `<p class="status">Preview of what Paula sees. ${other}</p>\n` : ''}</main>`,
	);
}

export async function homeContent(env: Env, userId: string, other?: Person['other']): Promise<string> {
	const state = await importOf(env, userId);
	if (!state) return CONNECTED;
	const bands = await watched(env, userId);
	// Also while a sync is unfinished.
	if (bands.length) return player(env, bands, other?.name, new Set((await bandsOf(env, other)).map((band) => band.id)));
	if (state.phase !== 'done') return CONNECTED + progress(state);
	const count = (await env.DB.prepare(
		`SELECT count(*) AS artists, coalesce(sum(followed), 0) AS followed, count(nullif(saved_songs, 0)) AS saved,
			count(coalesce(year_rank, half_rank)) AS top
		FROM spotify_artists WHERE user_id = ?`,
	)
		.bind(userId)
		.first<{ artists: number; followed: number; saved: number; top: number }>())!;
	return `${CONNECTED}<h1>Found ${count.artists} artists</h1>
<p>${count.followed} you follow, ${count.top} among your most played, ${count.saved} with saved songs.</p>
<p class="status">Ranks from Spotify: ${state.year_ranks} for the last year (it reports ${state.year_total}), ${state.half_ranks} for the last six months (it reports ${state.half_total}).</p>
<p><a class="button" href="/concerts/choose">Choose bands to watch</a></p>
`;
}

const DAY = 86_400_000;

/** How far today is from the day the concert was found to the day it happens, and how long is left. */
export function countdown(found: number | null, date: string, now: number): { percent: number; left: string } {
	const day = (time: number) => Math.floor(time / DAY);
	const today = day(now);
	const concert = day(Date.parse(date));
	const start = found === null ? today : day(found);
	const percent = concert <= today ? 100 : concert <= start ? 0 : Math.max(0, Math.round(((today - start) * 100) / (concert - start)));
	const days = concert - today;
	return { percent, left: days < 0 ? 'On now' : days === 0 ? 'Today' : `${days} ${days === 1 ? 'day' : 'days'} left` };
}

/** The soonest next check of an approved page of these bands. Empty when none is known. */
async function nextCheck(env: Env, bands: Band[]): Promise<string> {
	const volumes = await loudness(env);
	const progress = await progressOfPages(env);
	const mine = new Set(bands.map((band) => band.id));
	const due = (await approvedPages(env)).flatMap((page) => {
		const volume = volumes.get(page.artist_id);
		if (!mine.has(page.artist_id) || volume === undefined) return [];
		const reading = progress.get(page.source_id);
		return [reading ? dueAt(reading, volume) : 0];
	});
	if (!due.length) return '';
	const next = Math.min(...due);
	return `<p class="muted">Next check ${next <= Date.now() ? 'soon' : dayOf(next)}.</p>\n`;
}

/** The queue of concerts, and the one that is selected. The address names it, so that a reload keeps it. */
async function player(env: Env, bands: Band[], other: Name | undefined, theirs: Set<number>): Promise<string> {
	const all = await concerts(env);
	const queue = bands
		.flatMap((band) =>
			byDay((all.get(band.id) ?? []).filter((one) => one.status === 'confirmed')).map((same) => ({ band, same, date: same[0].date })),
		)
		.sort((a, b) => a.date.localeCompare(b.date));
	const make = `<script>${MAKE_PHOTOS_SCRIPT}</script>\n`;
	if (!queue.length) return `<h1>No new dates yet</h1>\n${await nextCheck(env, bands)}${make}`;
	const photos = await playerPhotos(env, queue.map(({ band }) => band.id));
	const shown = queue.map(({ band, same, date }, index) => {
		const key = `${band.id}-${date}`;
		const name = escape(band.name);
		const mark = theirs.has(band.id) ? heart(`${other} watches this too`) : '';
		const days = concertDays(same[0]);
		const cities = same.map(placeOf).join(', ');
		const found = same.flatMap((one) => one.found ?? []);
		const first = found.length ? Math.min(...found) : null;
		const { percent, left } = countdown(first, date, Date.now());
		const places = same.map((one) => {
			const where = [one.city, one.venue ?? ''].filter(Boolean).join(', ') || 'No city named';
			// Each page that still lists it.
			const from = one.sources
				.filter((source) => one.listed.includes(source.source_id) && webAddress(source.url))
				.map(({ url }) => link(url, `Listed on ${host(url)}, seen ${dayOf(one.seen)}`))
				.join('<br>');
			return `<p class="place">${escape(where)}</p>\n<p class="from">${from}</p>`;
		});
		const hidden = index ? ' hidden' : '';
		// The script gives the picture its address when the concert is near in the queue.
		const picture = photos.get(band.id);
		return {
			now: `<section class="now${picture ? ' pictured' : ''}" data-key="${key}" data-play="${escape(webAddress(same[0].sources[0].url))}" data-said="${name}, ${days}, ${escape(cities)}"${hidden}>
${picture ? `<img data-src="${picture.address}" alt="" decoding="sync" style="object-position:${picture.across}% 50%">\n` : ''}<p class="label">Now playing</p>
<div><h1>${name}${mark}</h1>
<p class="when">${days}</p>
${places.join('\n')}</div>
</section>`,
			bar: `<div class="countdown" data-key="${key}" style="--p:${percent}"${hidden}>
<p class="left">${left}</p>
<div class="line" aria-hidden="true"></div>
<p class="ends"><span>Found${first === null ? '' : ` ${dayOf(first)}`}</span><span>Concert ${days}</span></p>
</div>`,
			item: `<li><a href="#concert-${key}" data-key="${key}"${index ? '' : ' aria-current="true"'}><span class="day">${days}</span> <span><span class="name">${name}${mark}</span> <span class="city">${escape(cities)}</span></span></a></li>`,
		};
	});
	const play = webAddress(queue[0].same[0].sources[0].url);
	const skip = (id: string, label: string, path: string) =>
		`<button type="button" id="${id}" aria-label="${label}"${id === 'prev' || queue.length < 2 ? ' aria-disabled="true"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg></button>`;
	return `<div class="player">
<button type="button" class="plain" id="toggle" aria-expanded="true" aria-controls="queue">Queue</button>
<div class="stage">
${shown.map(({ now }) => now).join('\n')}
<div class="controls">
${skip('prev', 'Previous concert', 'M5 5h2v14H5zM20 5v14L9 12z')}
<a id="play" aria-label="Open the page that lists this concert" target="_blank" rel="noopener noreferrer"${play ? ` href="${escape(play)}"` : ' hidden'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></a>
${skip('next', 'Next concert', 'M17 5h2v14h-2zM4 5v14l11-7z')}
</div>
${shown.map(({ bar }) => bar).join('\n')}
<p id="selected" class="unseen" role="status"></p>
</div>
<aside id="queue" aria-label="Queue">
<h2>Queue</h2>
<ol>
${shown.map(({ item }) => item).join('\n')}
</ol>
</aside>
</div>
<script>${PLAYER_SCRIPT}</script>
${make}`;
}

/** A speaker with a line for each third of the volume, and a cross for a muted band. */
const SPEAKER = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="horn" d="M3 9v6h4l5 4V5L7 9z"/><path class="w1" d="M14.5 10a3 3 0 0 1 0 4"/><path class="w2" d="M16.5 8a6 6 0 0 1 0 8"/><path class="w3" d="M18.5 6a9 9 0 0 1 0 12"/><path class="cross" d="M15 9l6 6M21 9l-6 6"/></svg>`;

/** How many lines the speaker has. */
const level = (volume: number) => Math.ceil((volume * 3) / 100);

/**
 * The slider, the speaker, and the popup that says how often the band is then checked. With `muted`, the
 * speaker is the button that mutes. With `theirs`, a heart on the track marks the other person's volume.
 */
function slider(field: string, name: string, volume: number, muted?: boolean, theirs?: Theirs): string {
	const checked = popupText(volume, muted === true, theirs);
	const marker = theirs ? `<span class="marker" style="--them:${theirs.volume}" aria-hidden="true">${HEART}</span>` : '';
	const other = theirs ? ` data-theirs="${theirs.volume}"` : '';
	const speaker =
		muted === undefined
			? `<span class="speaker">${SPEAKER}</span>`
			: `<button type="button" class="speaker" aria-pressed="${muted}" aria-label="Mute ${escape(name)}">${SPEAKER}</button>`;
	return `<span class="volume" style="--v:${volume}" data-level="${level(volume)}"${muted ? ' data-muted' : ''}${other}><span class="track"><input type="range" min="0" max="100"${field} value="${volume}"${muted ? ' disabled' : ''} autocomplete="off" aria-label="Volume of ${escape(name)}" aria-valuetext="${volume}. ${checked}">${marker}<span class="tip" aria-hidden="true">${checked}</span></span>${speaker}</span>`;
}

// One text for each volume, so that the browser never works out a cadence itself. With `other`, also the
// texts of a band that they watch too, one for each volume of theirs.
function volumeScript(other?: string): string {
	const texts = (text: (volume: number) => string) => JSON.stringify(Array.from({ length: 101 }, (_, volume) => text(volume)));
	const shared = other
		? `const LOUDER = ${texts((volume) => popupText(0, false, { name: other, volume }))};const STILL = ${texts((volume) => popupText(0, true, { name: other, volume }))};`
		: '';
	return `<script>const CHECKED = ${texts(checkedText)};const MUTED = ${JSON.stringify(MUTED_TEXT)};${shared}${VOLUME_SCRIPT}</script>`;
}

function why({ saved_songs, year_rank, half_rank }: Suggestion): string {
	const reasons = [
		saved_songs ? `${saved_songs} saved ${saved_songs === 1 ? 'song' : 'songs'}` : '',
		year_rank ? `#${year_rank} this year` : '',
		half_rank ? `#${half_rank} in six months` : '',
	];
	return reasons.filter(Boolean).join(', ');
}

/**
 * The square photo of a row. The browser fills it from the address. With `waits` the address may still
 * come, and without either there is no square, only its space.
 */
function photo(address: string | null, waits = false, stored?: { pink: string; sepia: string }): string {
	if (stored) {
		const picture = (tone: 'sepia' | 'pink') => `<img class="${tone}" src="${stored[tone]}" alt="" loading="lazy">`;
		return `<span class="photo">${picture('sepia')}${picture('pink')}</span>`;
	}
	if (address) return `<span class="photo" data-photo="${escape(address)}"></span>`;
	return waits ? '<span class="photo" data-wait></span>' : '<span class="photo none"></span>';
}

const EXPLAINED = {
	Artist: 'Click a row to see the band\'s pages.',
	Why: 'Why it is suggested: your saved songs and most played artists.',
	'Next concert': 'The next date found. Before that, how far the search is.',
	Volume: 'How often the band is checked, from every 90 days to every day. The speaker mutes it.',
	'Starting volume': 'Worked out from your listening. You can change it later.',
};

/** The headers of the columns. Each shows its explanation on hover, focus and touch. */
function columns(kind: string, ...headers: [name: keyof typeof EXPLAINED, explanation?: string][]): string {
	const cells = headers.map(([name, explanation = EXPLAINED[name]], index) => {
		const id = `explain-${index}`;
		return `<span><button type="button" aria-describedby="${id}">${name}</button><span class="explain" role="tooltip" id="${id}">${explanation}</span></span>`;
	});
	return `<div class="columns${kind}">${cells.join('')}</div>`;
}

/** A thick X, drawn as heavy as the bold headings. */
const CROSS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13"/></svg>';

/** The one question that the page asks before it stops watching a band. The script fills in the name. */
const ASK = `<dialog id="ask" aria-labelledby="ask-title" aria-describedby="ask-text">
<form method="dialog">
<h2 id="ask-title"></h2>
<p id="ask-text">Checks and emails for it stop. If you add it again, its pages are still here, but its volume starts over.</p>
<button class="button" value="stop">Stop watching</button>
<button class="plain" value="keep">Keep</button>
</form>
</dialog>`;

/** A row of the choose screen. With no artist it is the empty row that "Add band" fills in. */
function chooseRow(other: Name, artist?: Suggestion, shared = false): string {
	const id = artist?.spotify_id ?? '';
	const name = escape(artist?.name ?? '');
	const volume = artist?.volume ?? 0;
	const field = (key: string) => (artist ? ` name="${key}:${escape(id)}"` : ` data-field="${key}"`);
	const box = artist ? ` id="pick-${escape(id)}"` : '';
	// The empty row has a hidden one, which the script shows.
	const mark = shared || !artist ? heart(`${other} watches this too`, artist ? '' : ' hidden') : '';
	return `<li class="row" data-id="${escape(id)}">
<span class="who"><input type="checkbox"${box} name="pick" value="${escape(id)}" autocomplete="off"><label class="pick"${artist ? ` for="pick-${escape(id)}"` : ''}>${photo(artist?.photo ?? null)}<span class="name">${name}</span>${mark}${artist?.followed ? ' <span class="tag">Followed</span>' : ''}</label></span>
<span class="why">${artist ? why(artist) : 'Added by name'}</span>
${slider(field('volume'), artist?.name ?? '', volume)}
<input type="hidden"${field('name')} value="${name}"><input type="hidden"${field('was')} value="${volume}">
</li>`;
}

export async function choosePage(env: Env, userId: string, { name, other }: Person, query: URLSearchParams): Promise<string> {
	const state = await importOf(env, userId);
	const top = header(name, '<p class="connected">✓ Spotify connected</p>');
	const back = '<a href="/concerts/bands">Back to Bands</a>';
	if (state && state.phase !== 'done') {
		const leave = (await watched(env, userId)).length ? `<p>${back}</p>\n` : '';
		return shell('Choose bands', `${top}\n<main>\n${progress(state)}${leave}</main>`);
	}
	// After a sync, only what it found.
	const onlyNew = query.has('new');
	const artists = await suggestions(env, userId, onlyNew);
	if (onlyNew && !artists.length) {
		return shell('Choose bands', `${top}\n<main>\n<p>Nothing new since your last sync.</p>\n<p>${back}</p>\n</main>`);
	}
	const theirs = new Set((await bandsOf(env, other)).map((band) => band.spotify_id));
	const since = onlyNew ? '<p>New since your last sync. <a href="/concerts/choose">Show all suggestions</a></p>\n' : '';
	return shell(
		'Choose bands',
		`${top}
<main>
<h1>Choose bands to watch</h1>
<p>Pick the artists you want concert alerts for. Higher volume means more frequent checks.<br>
<span class="muted">Starting volumes use your top artists from the last year and six months, plus saved songs.</span></p>
${since}<div class="tools">
<input type="search" id="find" placeholder="Find an artist" aria-label="Find an artist" autocomplete="off">
<form id="add"><input name="name" maxlength="100" placeholder="Not listed? Type a name" aria-label="Name of a band to add" autocomplete="off" required><button class="plain">+ Add band</button></form>
<button type="button" class="link" id="all"></button>
</div>
<div id="added" role="status"></div>
${artists.length ? '' : '<p id="none">Nothing left to suggest. To watch another band, type its name and press Add band.</p>\n'}<form id="choose" method="post" action="/concerts/choose">
${columns('', ['Artist', 'Tick the bands you want to watch.'], ['Why'], ['Starting volume'])}
<ul class="bands">
${artists.map((artist) => chooseRow(other.name, artist, theirs.has(artist.spotify_id))).join('\n')}
</ul>
<div class="bar">
<span id="count" role="status"></span>
<a href="/concerts">Skip for now</a>
<button class="button" id="start" disabled>Start watching</button>
</div>
</form>
<template id="row">${chooseRow(other.name)}</template>
</main>
${volumeScript()}
<script>${PHOTO_SCRIPT}</script>
<script>${CHOOSE_SCRIPT}</script>`,
	);
}

/** The address when it is an http or https one, and else nothing. Nothing else becomes a link, whatever was stored. */
function webAddress(url: string): string {
	const parsed = URL.canParse(url) ? new URL(url) : null;
	return parsed?.protocol === 'https:' || parsed?.protocol === 'http:' ? parsed.href : '';
}

/** A link out of the app. Where its letters are written as codes, the title has the address as it is. */
function link(url: string, text: string): string {
	const href = webAddress(url);
	const title = isEncoded(href) ? ` title="${escape(href)}"` : '';
	return href ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer"${title}>${escape(text)} ↗</a>` : escape(text);
}

const host = (url: string) => readableHost(new URL(url).hostname);

const PAGE_KINDS = {
	official_site: 'Official site',
	tour_page: 'Tour page',
	tickets: 'Tickets',
	promoter_or_venue: 'Promoter or venue',
	other: 'Other page',
};

const SAID: Record<Said | 'checking' | 'decided', string> = {
	checking: 'The page will be checked in a minute or two.',
	decided: 'Saved.',
	approved: 'Approved.',
	removed: 'Removed. It will not be read.',
	searching: 'Searching again. Nothing is removed.',
	wrong: 'Searching for the right artist. The pages that Claude found are removed.',
	opened: 'Added to the list. The page opened. Press "Approve" to watch it.',
	unopened: 'Added to the list, but the page could not be opened just now. "Approve" watches it all the same.',
	watched: 'That page is watched already.',
	refused: 'Not added: that is not a link to a public web page.',
	full: `A band can have at most ${MAX_PAGES} pages. Remove one first. Nothing was changed.`,
	changed: 'Nothing was changed, because this had changed meanwhile. Check it and try again.',
};

/** What the last button did. Looked up by the address, so nothing from the address reaches the page. */
function said(query: URLSearchParams): string {
	const code = query.get('said') ?? '';
	if (code === 'all') {
		const count = Number(query.get('count')) || 0;
		return count ? `Approved ${count} ${count === 1 ? 'band' : 'bands'}.` : SAID.changed;
	}
	return Object.hasOwn(SAID, code) ? SAID[code as keyof typeof SAID] : '';
}

const hidden = (fields: Record<string, string | number>) =>
	Object.entries(fields)
		.map(([name, value]) => `<input type="hidden" name="${name}" value="${escape(String(value))}">`)
		.join('');

type Fields = Record<string, string | number>;

/** The pages that a button to approve was shown with. It approves no page that is not among them. */
const shownPages = (id: number, pages: { url: string }[]) => pages.map((page) => hidden({ page: `${id} ${page.url}` })).join('');

/** A form of one band's panel: what it was showing, and its buttons. */
const form = (fields: Fields, content: string, path = 'sources') =>
	`<form method="post" action="/concerts/bands/${path}">${hidden(fields)}${content}</form>`;

const button = (action: string, text: string, kind: string, label = text) =>
	`<button class="${kind}" name="do" value="${action}" aria-label="${escape(label)}">${text}</button>`;

/** One page in a list, with the buttons that decide about it. */
function sourceItem(source: { url: string; kind: Source['kind'] }, note: string, actions: string[], fields: Fields, checks = ''): string {
	// A pasted link has only its address to go by.
	const name = source.kind === 'added' ? readableAddress(source.url) : PAGE_KINDS[source.kind];
	const buttons = actions.map((action) => {
		if (action === 'check-now') {
			return `<button class="link" name="do" value="check-now" formaction="/concerts/bands/dates" aria-label="Check ${escape(source.url)} now">Check now</button>`;
		}
		if (action === 'approve-page') return button(action, 'Approve', 'link', `Approve ${source.url}`);
		return `<button class="x" name="do" value="${action}" aria-label="Remove ${escape(source.url)}" title="Remove">${CROSS}</button>`;
	});
	return `<li><span>${link(source.url, name)} <span class="muted">${note}</span>${checks && ` <span class="muted checks">${checks}</span>`}</span>${form({ ...fields, url: source.url }, buttons.join(''))}</li>`;
}

/** An address that is not a link, written as a link would be. */
const addressText = (url: string) =>
	isEncoded(url) ? `<span title="${escape(new URL(url).href)}">${escape(readableAddress(url))}</span>` : escape(url);

/** What a page in a list says when Claude could not open it. */
function unopenedNote(page: Unopened | undefined): string {
	if (!page) return '';
	const address = publicUrl(page.found_on);
	const where = address ? link(address, host(address)) : escape(page.found_on);
	const match = page.links_to_artist ? ' It links to this band on Spotify.' : '';
	return ` <strong>Claude could not open this page.</strong>${match} Address found on: ${where}`;
}

const sourceList = (title: string, items: string[]) =>
	items.length ? `<h2>${title}</h2>\n<ul class="sources">\n${items.join('\n')}\n</ul>\n` : '';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const yearOf = (date: string) => (date.startsWith(String(new Date(Date.now()).getUTCFullYear())) ? '' : ` ${date.slice(0, 4)}`);
const dayAndMonth = (date: string) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
/** A date such as "5 Feb", with the year unless it is this one. Not through a time, which could shift it. */
const dayText = (date: string) => dayAndMonth(date) + yearOf(date);
const dayOf = (time: number) => dayText(new Date(time).toISOString().slice(0, 10));

const concertDays = ({ date, end }: Concert) => (end ? `${dayAndMonth(date)} – ${dayText(end)}` : dayText(date));

/** A page may name only the venue. */
const placeOf = ({ city, venue }: Concert) => city || venue || 'no city';

/** One concert in a list, with a link to each page that lists it. */
function concertItem(concert: Concert, actions: [action: string, text: string][], fields: Fields): string {
	const pages = concert.sources.map((source) => link(source.url, host(source.url))).join(' ');
	const about = `${concertDays(concert)}, ${placeOf(concert)}`;
	const buttons = actions.map(([action, text]) => button(action, text, 'link', `${text}: ${about}`)).join('');
	const you = concert.decided && concert.status === 'confirmed' ? 'Confirmed by you. ' : '';
	const why = `<p class="muted">${you}${escape(concert.doubt ?? '')} Passage: “${escape(concert.passage.slice(0, 200))}”</p>`;
	const seen = concert.status === 'gone' ? `<div class="decide"><p class="muted">Last seen on ${dayOf(concert.seen)}.</p></div>` : '';
	// Only what Home shows can be opened there.
	const day =
		concert.status === 'confirmed' ? `<a href="/concerts#concert-${concert.artist_id}-${concert.date}">${concertDays(concert)}</a>` : concertDays(concert);
	return `<li><span class="day">${day}</span><span>${escape(concert.city)}</span><span>${escape(concert.venue ?? '')}</span><span class="from">${pages}</span>${seen}${
		buttons ? `<div class="decide">${why}${form({ ...fields, event: concert.ids.join(' ') }, buttons, 'dates')}</div>` : ''
	}</li>`;
}

/** The coming concerts of a band, and the dates that a person has to decide about. */
function concertLists(all: Concert[], fields: Fields): string {
	const list = (title: string, status: Concert['status'], ...actions: [string, string][]) => {
		const items = all.filter((concert) => concert.status === status).map((concert) => concertItem(concert, concert.decided ? [['put-back', 'Put back']] : actions, fields));
		return items.length ? `<h2>${title} <span class="muted">${items.length}</span></h2>\n<ul class="dates">\n${items.join('\n')}\n</ul>\n` : '';
	};
	return (
		list('Concert dates', 'confirmed') +
		list('Unconfirmed', 'unconfirmed', ['confirm-date', 'Confirm'], ['dismiss-date', 'Dismiss']) +
		list('No longer listed', 'gone') +
		list('Dismissed', 'dismissed')
	);
}

/** How far the reading of a watched page has come. */
function progressNote(progress: Progress | undefined, count: number): string {
	if (!progress) return 'Not read yet. That takes a few minutes.';
	const { state, browser, opened_at, read_at, job, tries } = progress;
	// After the third try it waits for its normal time, which stands beside the note.
	const again_at = tries < 3 ? progress.again_at : null;
	// A page that could not be read keeps the dates that it gave before.
	const failed = ['trying', 'unopened', 'browser', 'missing', 'unrendered', 'used_up', 'too_often'].includes(state);
	const from = failed ? (read_at ?? opened_at) : read_at;
	const older = count && from && (failed || from !== opened_at) ? ` Its dates are from ${dayOf(from)}.` : '';
	const again = `${again_at === null ? '' : ' It will be tried again.'}${older}`;
	if (state === 'unopened') return `Could not be opened.${again}`;
	if (state === 'trying') return `${again_at === null ? 'Could not be read.' : older ? 'The last try to read it did not finish.' : 'Not read yet.'}${again}`;
	const next = again_at === null ? '' : ` It will be tried again ${dayOf(again_at) === dayOf(Date.now()) ? 'later today' : `on ${dayOf(again_at)}`}.`;
	const none = 'Its text has no coming dates';
	if (state === 'browser') return `${none}. It will be opened in a browser soon, because it may load them with a script.${older}`;
	if (state === 'missing') return `It showed no coming dates this time.${next}${older}`;
	if (state === 'unrendered') return `${none}, and it could not be opened in a browser.${next}${older}`;
	if (state === 'used_up') return `${none}, and the app's browser time for the day was used up.${next}${older}`;
	if (state === 'too_often') return `${none}, and a browser had already tried it ${PAGE_CALLS} times that day.${next}${older}`;
	if (progress.again_at !== null && progress.again_at <= Date.now()) return 'Will be checked again soon.';
	const opened = `Opened on ${dayOf(opened_at!)}.`;
	if (state === 'empty') return `Read on ${dayOf(opened_at!)}: no coming dates.`;
	if (state === 'bare') return `Read on ${dayOf(opened_at!)}: no coming dates. If the page has a list of them, it may not have loaded.`;
	if (job === 'waiting') return `${opened} Claude is reading the dates.`;
	if (job === 'failed') return `${opened} Claude did not finish reading it.${older}`;
	if (!count) return `Read on ${dayOf(opened_at!)}: no coming dates.${browser ? '' : ' If the page shows any, it may load them with a script.'}`;
	return `Read on ${dayOf(opened_at!)}: ${count} ${count === 1 ? 'date' : 'dates'}.`;
}

/** When a watched page was last checked, and when it is checked next. */
function checkNote(progress: Progress | undefined, volume: number | undefined): string {
	const last = progress && (progress.checked_at ?? progress.opened_at);
	const before = last ? `Last check ${dayOf(last)}. ` : '';
	if (volume === undefined) return `${before}${MUTED_TEXT}.`;
	const next = progress ? dueAt(progress, volume) : 0;
	return `${before}Next check ${next <= Date.now() ? 'soon' : dayOf(next)}.`;
}

/** What a page that has its own row says: an approved one, or a pasted link that waits. */
function savedItem(userId: string, source: Source, review: ReturnType<typeof reviewOf>, actions: string[], fields: Fields, reading = '', checks = ''): string {
	const notes = [
		source.kind !== 'added' && host(source.url),
		source.added_by === userId && 'Added by you',
		reading || (source.reachable === 0 && 'Could not be opened'),
	];
	const note = escape(notes.filter(Boolean).join('. ')) + unopenedNote(review.known.get(source.url)?.could_not_open);
	return sourceItem(source, note, actions, fields, checks);
}

/**
 * The photo of an open row as Home shows it. The script draws it from the original, so that a click or
 * the arrow keys can set the point that stays in view.
 */
function cropper(name: string, crop: Crop | undefined): string {
	if (!crop) return '';
	const { header, square, use_square, focus_x, focus_y } = crop;
	const other = header && square ? `<button type="button" class="plain other">Use the ${use_square ? 'wide' : 'square'} photo</button>` : '';
	return `<div class="crop" data-header="${escape(header)}" data-square="${escape(square)}" data-use="${use_square}" data-x="${focus_x}" data-y="${focus_y}">
<canvas width="1120" height="440" tabindex="0" role="application" aria-label="Photo of ${escape(name)} on Home. Click it, or use the arrow keys, to set what stays in view."></canvas>
${other}
</div>
`;
}

/** The panel that a band's row opens: what was found, and what the person can decide about it. */
function panel(
	userId: string,
	band: Band,
	research: Research | undefined,
	review: ReturnType<typeof reviewOf>,
	show: string,
	message: string,
	added: boolean,
	dates: Concert[],
	progress: Map<number, Progress>,
	/** How loud the band is for checking. Undefined when everyone muted it. */
	volume: number | undefined,
): string {
	const result = research?.result;
	const found = review.latest;
	const fields = { id: band.id, job: research?.job ?? 0, newest: review.newest, show };
	const about = [
		found && `<p>${escape(withoutName(found.summary, band.name))}</p>`,
		research?.state === 'failed' && '<p>The research did not finish.</p>',
		result &&
			result.outcome !== 'found' &&
			`<p>${result.outcome !== 'nothing_found' ? 'The research could not be completed.' : found ? 'The latest search found no sources.' : 'No sources were found.'}</p>\n<p class="muted">${escape(result.note)}</p>`,
		...review.unusable.map((url) => `<p>Not a public web page, so it cannot be used: ${addressText(url)}</p>`),
		review.searching && '<p>Claude is looking for the sources. Reload this page in a few minutes.</p>',
		review.reasons.length &&
			`<ul class="doubts">${review.reasons.map((reason) => `<li>${escape(reason)}</li>`).join('')}</ul>`,
		band.spotify_id && `<p>${link(`https://open.spotify.com/artist/${encodeURIComponent(band.spotify_id)}`, 'The artist on Spotify')}</p>`,
		found?.mbid && `<p>${link(`https://musicbrainz.org/artist/${encodeURIComponent(found.mbid)}`, 'The artist on MusicBrainz')}</p>`,
		found?.ticketmaster_id && `<p>Ticketmaster ID ${escape(found.ticketmaster_id)}</p>`,
		found?.identity_sources.length &&
			`<p class="muted">Identity checked against ${found.identity_sources.map(({ url }) => link(url, host(url))).join(', ')}</p>`,
	];
	const watching = review.approved.map((source) => {
		const reading = progress.get(source.id);
		const count = dates.filter((concert) => concert.listed.includes(source.id)).length;
		const actions = reading && reading.job !== 'waiting' && volume !== undefined ? ['check-now', 'remove-page'] : ['remove-page'];
		return savedItem(userId, source, review, actions, { ...fields, source: source.id }, progressNote(reading, count), checkNote(reading, volume));
	});
	const suggested = [
		...review.suggestions.map((source) => {
			const note = escape(`${host(source.url)}. ${source.reason}${source.earlier ? ' From an earlier search.' : ''}`) + unopenedNote(source.could_not_open);
			return sourceItem(source, note, ['approve-page', 'remove-page'], fields);
		}),
		...review.pasted.map((source) => savedItem(userId, source, review, ['approve-page', 'remove-page'], fields)),
	];
	const removed = review.removed.map((source) => {
		const note = source.kind === 'added' ? '' : escape(host(source.url));
		return sourceItem(source, note + unopenedNote(review.known.get(source.url)?.could_not_open), ['approve-page'], fields);
	});
	const leftOut = review.approvable.length > 0 && review.suggestions.some((page) => page.could_not_open);
	// Not beside the message of a refused button, which says the same.
	const limit =
		message === SAID.full
			? ''
			: review.full
				? `This band has ${MAX_PAGES} pages, the most it can have. Remove one to add another.`
				: review.over
					? `"Approve" would make more than ${MAX_PAGES} pages. Remove some first.`
					: '';
	const decide = [
		review.approvable.length ? shownPages(band.id, review.approvable) + button('approve', 'Approve', 'button') : '',
		review.searching ? '' : button('search-again', 'Search again', 'plain'),
		!review.searching && found ? button('not-this-band', 'Not this band', 'link') : '',
	].join('');
	const explained =
		!review.searching && found
			? '<p class="muted">"Search again" looks once more and removes nothing. Pages it finds join the list.<br>"Not this band" is for a wrong artist: it removes the pages that Claude found and searches for another.</p>\n'
			: '';
	// After a link was added, the field is ready for the next one, and the message is beside it.
	const address = `<input type="url" name="url" placeholder="Paste a source URL" aria-label="Source URL for ${escape(band.name)}" autocomplete="off" required${added ? ' autofocus' : ''}>`;
	const status = message ? `<p role="status">${message}</p>\n` : '';
	return `<div>
${concertLists(dates, fields)}${about.filter(Boolean).join('\n')}
</div>
<div>
${added ? '' : status}${sourceList('Watched pages', watching)}${sourceList('Suggested sources', suggested)}${sourceList('Removed', removed)}${added ? status : ''}${form(fields, `${address}${button('add', '+ Add source', 'plain')}`)}
${limit ? `<p class="muted">${limit}</p>\n` : ''}${leftOut ? '<p class="muted">"Approve" leaves out pages that Claude could not open. Open such a page yourself, then approve it on its own.</p>\n' : ''}${decide ? form(fields, decide) : ''}
${explained}</div>`;
}

/** The button that reads Spotify again, or the way to carry on with a reading that is unfinished. */
async function syncSpotify(env: Env, userId: string): Promise<string> {
	const state = await importOf(env, userId);
	return state && state.phase !== 'done'
		? '<span>A Spotify sync is unfinished. <a href="/concerts/choose">Carry on</a></span>'
		: '<form method="post" action="/concerts/sync"><button class="plain">Sync Spotify</button></form>';
}

export async function bandsPage(env: Env, userId: string, person: Person, query: URLSearchParams): Promise<string> {
	const sync = await syncSpotify(env, userId);
	const bands = await watched(env, userId);
	const thumbs = await thumbnails(env, bands.map((band) => band.id));
	const wide = await crops(env, bands.map((band) => band.id));
	const research = await researchJobs(env);
	const sources = await allSources(env);
	const dates = await concerts(env);
	const progress = await progressOfPages(env);
	const volumes = await loudness(env);
	const theirs = new Map((await bandsOf(env, person.other)).map((band) => [band.id, band]));
	const others = identities(research, sources);
	const reviewed = bands.map((band) => ({
		band,
		research: research.get(band.id),
		review: reviewOf(band, research.get(band.id), others, sources.get(band.id) ?? []),
	}));
	const waiting = reviewed.filter(({ review }) => review.waiting);
	const common = reviewed.filter(({ band }) => theirs.has(band.id));
	// A filter goes away with its last band.
	const filters = { review: waiting, common };
	const asked = query.get('show');
	const show = (asked === 'review' || asked === 'common') && filters[asked].length ? asked : '';
	const open = Number(query.get('open'));
	const listed = show ? filters[show] : reviewed;
	const message = said(query);
	const inRow = listed.some(({ band }) => band.id === open);
	// A band that has left the list is named with its message.
	const name = bands.find((band) => band.id === open)?.name;
	const above = inRow || !message ? '' : name ? `${escape(name)}: ${message}` : message;
	const counted = (id: number): Theirs | undefined => {
		const them = theirs.get(id);
		return them && !them.muted ? { name: person.other.name, volume: them.volume } : undefined;
	};
	const rows = listed.map(({ band, research, review }) => {
		const { id, name, volume } = band;
		const opened = id === open;
		const found = dates.get(id) ?? [];
		const next = found.find((concert) => concert.status === 'confirmed');
		const unsure = found.filter((concert) => concert.status === 'unconfirmed').length;
		// What waits for a person comes before the next concert.
		let { status } = review;
		if (status === 'No dates yet' && next) status = `${concertDays(next)} · ${escape(placeOf(next))}`;
		else if (status === 'No dates yet' && unsure) status = `${unsure} unconfirmed ${unsure === 1 ? 'date' : 'dates'}`;
		return `<li class="row" data-id="${id}" id="band-${id}"${review.waiting ? ' data-waiting' : ''}${theirs.has(id) ? ' data-common' : ''}>
<span class="who"><button type="button" class="open" aria-expanded="${opened}" aria-controls="detail-${id}" aria-label="Sources of ${escape(name)}">›</button>${photo(band.photo, photoMayCome(band.spotify_id, band.photo_after), thumbs.get(band.id))}<span class="name">${escape(name)}</span>${theirs.has(id) ? heart(`${person.other.name} watches this too`) : ''}</span>
<span class="why${status === review.status || !next ? '' : ' next'}">${status}</span>
${slider('', name, volume, band.muted === 1, counted(id))}
<button type="button" class="x remove" aria-label="Remove ${escape(name)}" title="Remove">${CROSS}</button>
<div class="fold" id="detail-${id}"${opened ? '' : ' inert'}><div><div class="detail">
${cropper(name, wide.get(id))}${panel(userId, band, research, review, show, opened ? message : '', opened && query.has('add'), found, progress, volumes.get(id))}
</div></div></div>
</li>`;
	});
	const right = waiting.filter(({ review }) => review.status === 'Looks right');
	const approveAll =
		show === 'review' && right.length
			? `<form method="post" action="/concerts/bands/approve-all">${hidden({ show })}${right.map(({ band, research, review }) => hidden({ seen: `${band.id}:${research!.job}` }) + shownPages(band.id, review.approvable)).join('')}<button class="button">Approve all that look right (<span id="right">${right.length}</span>)</button></form>\n`
			: '';
	const filter = (href: string, current: boolean, content: string) =>
		`<a class="filter" href="${href}"${current ? ' aria-current="page"' : ''}>${content}</a>`;
	const list = bands.length
		? `<div class="tools">
${filter('/concerts/bands', !show, `All <span id="total">${bands.length}</span>`)}
${common.length ? `${filter('/concerts/bands?show=common', show === 'common', `${HEART} In common <span id="common">${common.length}</span>`)}\n` : ''}${waiting.length ? `${filter('/concerts/bands?show=review', show === 'review', `To review <span id="waiting">${waiting.length}</span>`)}\n` : ''}<input type="search" id="find" placeholder="Find a band" aria-label="Find a band" autocomplete="off">
<a href="/concerts/choose">+ Add band</a>
${sync}
</div>
<p id="saved" role="status">${above}</p>
${approveAll}${columns(' removable', ['Artist'], ['Next concert'], ['Volume'])}
<ul class="bands removable">
${rows.join('\n')}
</ul>
${ASK}
${volumeScript(person.other.name)}
<script>${PHOTO_SCRIPT}</script>
<script>${BANDS_SCRIPT}</script>
<script>${MAKE_PHOTOS_SCRIPT}</script>
`
		: `<p>You are not watching any band yet.</p>
<p><a class="button" href="/concerts/choose">Choose bands to watch</a></p>
${sync}
`;
	return page('Bands', person, `<h1>Bands</h1>\n${list}`);
}

/** The bands of the other person, loudest first. All that can be done here is to add one to the own list. */
export async function theirsPage(env: Env, userId: string, person: Person, query: URLSearchParams): Promise<string | null> {
	const { name, id } = person.other;
	if (!id) return null;
	const bands = await watched(env, id);
	const mine = new Set((await watched(env, userId)).map((band) => band.id));
	const dates = await concerts(env);
	const thumbs = await thumbnails(env, bands.map((band) => band.id));
	const added = Number(query.get('added'));
	const rows = bands.map((band) => {
		const next = (dates.get(band.id) ?? []).find((concert) => concert.status === 'confirmed');
		const shared = mine.has(band.id);
		let action = `<form method="post" action="/concerts/theirs">${hidden({ id: band.id })}<button class="plain" aria-label="Add ${escape(band.name)}">Add</button></form>`;
		if (shared) action = band.id === added ? '<span class="muted" role="status">Added</span>' : '<span></span>';
		return `<li class="row" data-id="${band.id}" id="band-${band.id}">
<span class="who">${photo(band.photo, false, thumbs.get(band.id))}<span class="name">${escape(band.name)}</span>${shared ? heart('You watch this too') : ''}</span>
<span class="why${next ? ' next' : ''}">${next ? `${concertDays(next)} · ${escape(placeOf(next))}` : 'No dates yet'}</span>
<span class="loud"${band.muted ? ' data-quiet' : ''}><span class="number">${band.volume}</span><span class="meter" style="--v:${band.volume}" aria-hidden="true"></span>${band.muted ? '<span class="muted">Muted</span>' : ''}</span>
${action}
</li>`;
	});
	const list = bands.length
		? `${columns(' theirs', ['Artist', `The bands that ${name} watches.`], ['Next concert', 'The next confirmed date.'], ['Volume', `How loud ${name} has set the band.`])}
<ul class="bands theirs">
${rows.join('\n')}
</ul>
<script>${PHOTO_SCRIPT}</script>
`
		: `<p>${name} watches no band yet.</p>\n`;
	return page(name, person, `<h1>${name}'s bands</h1>\n${list}`);
}
