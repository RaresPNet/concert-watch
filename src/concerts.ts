// The concerts of the bands: checking approved pages one after another, and what the pages say together.

import { loudness } from './bands';
import { render, type NoAnswer } from './browser';
import { fold } from './dates';
import { MIN_TEXT, concertPart, extract, hasMonthFirst, namesMore, showsDay, textToRead, yearDoubts, type EventData, type Paragraph } from './extract';
import { MAX_ATTEMPTS } from './jobs';
import { dayOf, fromEvents, save, type Input } from './reading';
import { approvedPages, type ApprovedPage } from './sources';
import { daysBetweenChecks } from './volume';
import { openPage } from './web';

/** Longer pages are cut. Mostly they are long because of their scripts, which cost little to skip. */
const MAX_BYTES = 2_000_000;
const HOUR = 60 * 60 * 1000;
/** A page with scripts and less text than this, in characters, may not have loaded all of it. */

/** A page of the band itself. Any other page can list concerts of other bands too. */
const isOwn = ({ kind }: { kind: string }) => kind === 'official_site' || kind === 'tour_page';

const DAY = 24 * HOUR;
/** The states of a reading that is complete. All others are of a check that is not over, or failed. */
const COMPLETE = ['code', 'claude', 'empty', 'bare'];

/**
 * When a page is due. After a complete check that follows from the volume as it is now, so that a moved
 * slider counts at once. An `again_at` before the last check asks for one now.
 */
export function dueAt({ state, again_at, checked_at }: Pick<Progress, 'state' | 'again_at' | 'checked_at'>, volume: number): number {
	const at = again_at ?? 0;
	return COMPLETE.includes(state) && checked_at && at > checked_at ? checked_at + daysBetweenChecks(volume) * DAY : at;
}

/** What the last complete reading of a page saved. */
type Saved = { done: string | null; full: number; text: string | null; events: string | null; opened_at: number | null; etag: string | null; modified: string | null };

/**
 * Checks the approved page that has been due the longest. One each minute, because one long page can take
 * all the computing time of a run. A page that fails is tried again after an hour and after a day, and then
 * at its normal time. A page whose text has no coming date is only marked by its run, and the next run
 * opens it in the browser. False when this run opened none.
 */
export async function readPages(env: Env): Promise<boolean> {
	const pages = await approvedPages(env);
	if (!pages.length) return false;
	const now = Date.now();
	const volumes = await loudness(env);
	const progress = await progressOfPages(env);
	// Not a page that Claude is still reading: an older answer must not come after a newer one.
	const due = pages
		.flatMap((page) => {
			const volume = volumes.get(page.artist_id);
			const reading = progress.get(page.source_id);
			if (volume === undefined || reading?.job === 'waiting') return [];
			const at = reading ? dueAt(reading, volume) : 0;
			return at <= now ? [{ page, reading, at, next: now + daysBetweenChecks(volume) * DAY }] : [];
		})
		.sort((a, b) => a.at - b.at)[0];
	if (!due) return false;
	const { page, reading, next } = due;
	// Noted first: a run that is stopped half way counts as a try, and two runs never open the same page.
	const claimed = await env.DB.prepare(
		`INSERT INTO readings (source_id, state, again_at, checked_at) VALUES (?1, 'trying', ?2, ?4)
		ON CONFLICT (source_id) DO UPDATE SET state = 'trying', checked_at = ?4, tries = CASE WHEN tries >= 3 THEN 1 ELSE tries + 1 END,
			again_at = CASE tries WHEN 1 THEN ?3 WHEN 2 THEN ?6 ELSE ?2 END, browser = CASE browser WHEN 1 THEN 2 ELSE 0 END WHERE again_at IS ?5
		RETURNING browser, tries, done, full, text, events, opened_at, etag, modified`,
	)
		.bind(page.source_id, now + HOUR, now + DAY, now, reading?.again_at ?? null, next)
		.first<Saved & { browser: number; tries: number }>();
	if (!claimed) return false;
	// Without a complete reading to compare with, or when Claude gave up, the page is read in full.
	const quick = claimed.done !== null && !claimed.full && reading?.job !== 'failed';
	const check = { now, next, browser: claimed.browser === 2, last: claimed.tries === 3, saved: claimed, quick };
	await env.DB.batch(await readPage(env, page, { ...check, checked: reading?.checked_at ?? null }));
	return true;
}

/** `checked` is when the page was checked before this run. */
type Check = { now: number; next: number; browser: boolean; last: boolean; saved: Saved; quick: boolean; checked: number | null };

type Version = { text: string; events: EventData[] };

/**
 * Whether two readings of a page say the same about concerts still to come, so that it need not be read again.
 * In doubt they do not.
 */
function sameConcerts(page: ApprovedPage, before: Version, after: Version, since: string, today: string, monthFirst: boolean): boolean {
	const own = isOwn(page);
	const named = (...words: string[]) => words.some((one) => fold(one).includes(fold(page.name)));
	const both = [before, after].map(({ text }) => concertPart(text, since, today, monthFirst));
	// A page about many bands changes often. Only what names this one counts there, but only when its dates name it:
	// a page can also name the band once, in its title.
	const narrow = !own && both.every((parts) => parts.some((one) => one.dated && named(one.text)));
	const [first, second] = [before, after].map(({ events }, index) =>
		JSON.stringify([
			both[index].flatMap(({ text }) => (!narrow || named(text) ? [text] : [])).sort(),
			events
				.filter((one) => (one.end ?? one.date) >= today && (own || named(one.name, ...one.artists)))
				.map((one) => JSON.stringify(one))
				.sort(),
		]),
	);
	return first === second;
}

/** Checks one page, and says what to save. */
async function readPage(env: Env, page: ApprovedPage, { now, next, browser, last, saved, quick, checked }: Check): Promise<D1PreparedStatement[]> {
	// The try is already noted. The next one begins with the text again, because it can have dates by then.
	const failed = (state: 'unopened' | 'missing' | NoAnswer) => [env.DB.prepare('UPDATE readings SET state = ?2 WHERE source_id = ?1').bind(page.source_id, state)];
	/** Not a failure, so it does not count as a try. */
	const later = (state: 'browser' | NoAnswer, at: number) => [
		// The run in the browser finishes this check, so it needs the time of the one before.
		env.DB.prepare('UPDATE readings SET state = ?2, browser = ?3, again_at = ?4, checked_at = iif(?3, ?5, checked_at), tries = max(tries - 1, 0) WHERE source_id = ?1').bind(
			page.source_id,
			state,
			Number(state === 'browser'),
			at,
			checked,
		),
	];
	/** Nothing changed: only the time of the check is noted, and that the page still lists its dates. */
	const unchanged = (etag: string | null, modified: string | null) => [
		env.DB.prepare('UPDATE readings SET state = done, tries = 0, again_at = ?2, etag = ?3, modified = ?4 WHERE source_id = ?1').bind(page.source_id, next, etag, modified),
		// A page that is empty now lists nothing, whatever it listed before.
		env.DB.prepare(
			`UPDATE evidence SET seen_at = ?2 WHERE source_id = ?1 AND read_at >= (SELECT coalesce(read_at, 0) FROM readings WHERE source_id = ?1)
				AND (SELECT done FROM readings WHERE source_id = ?1) NOT IN ('empty', 'bare')`,
		).bind(page.source_id, now),
	];
	let html = '';
	let answered = true;
	// Only of a page that was read without the browser. What the site says about the text of another says nothing about its list.
	let etag: string | null = null;
	let modified: string | null = null;
	if (browser) {
		const answer = await render(env, page.source_id, page.url, now);
		if (answer === 'unrendered') return failed(answer);
		// Then the next run tries again.
		if (answer === 'busy') return later('browser', now);
		if (typeof answer === 'string') return later(answer, nextDay(now));
		({ html, answered } = answer);
	} else {
		let same = false;
		const since = quick ? { etag: saved.etag, modified: saved.modified, same: () => (same = true) } : undefined;
		const read = (text: string, headers: Headers) => {
			html = text;
			etag = headers.get('etag');
			modified = headers.get('last-modified');
		};
		if ((await openPage(page.url, read, MAX_BYTES, since)) !== 'opened') return failed('unopened');
		if (same) return unchanged(saved.etag, saved.modified);
	}

	const today = dayOf(now);
	const { events, text: paragraphs } = extract(html, today);
	const own = isOwn(page);
	const month_first = hasMonthFirst(paragraphs);
	const shows = events.some((one) => (one.end ?? one.date) >= today) || showsDay(paragraphs, today, month_first);
	if (!shows && !browser) return later('browser', now);
	const { coming, doubts: ofEvents, rest } = fromEvents(events, paragraphs, { band: page.name, own, now, month_first });
	const text = textToRead(rest, today, month_first);
	const data = events.length ? JSON.stringify(events) : null;
	// A browser that gives no status is trusted when it shows dates: a list that did not load shows none.
	if (quick && (answered || shows)) {
		// Most often all of it is as before, and then nothing needs to be worked out.
		if (text === (saved.text ?? '') && data === saved.events) return unchanged(etag, modified);
		const since = dayOf(checked ?? saved.opened_at ?? now);
		const before = { text: saved.text ?? '', events: JSON.parse(saved.events ?? '[]') as EventData[] };
		if (sameConcerts(page, before, { text, events }, since, today, month_first)) return unchanged(etag, modified);
	}
	if (!shows) {
		if (!answered) return failed('unrendered');
		// A list that did not load looks like one that is empty. So the dates stay until the last try.
		if (!last && saved.done !== 'empty' && saved.done !== 'bare' && (await hasDates(env, page.source_id, today))) return failed('missing');
		const state = mayLack(html, paragraphs, today) ? 'bare' : 'empty';
		return [
			...doubtAll(env, page.source_id, now),
			env.DB.prepare(
				`UPDATE readings SET state = ?2, done = ?2, full = 0, tries = 0, again_at = ?4, opened_at = ?3, events = NULL, text = NULL,
					etag = NULL, modified = NULL, job_id = NULL WHERE source_id = ?1`,
			).bind(page.source_id, state, now, next),
		];
	}
	const doubts = [...ofEvents, ...yearDoubts(paragraphs)];
	// Event data can hold only some of the concerts, or be uncertain. Then Claude reads the text too.
	const claude = text !== '' && (!coming.length || coming.some((one) => one.doubt) || namesMore(rest, coming.map((one) => one.date), today, month_first));
	const statements = events.length ? save(env, { ...page, read_at: now }, coming, !claude) : [];
	if (claude) {
		const input: Input = {
			source_id: page.source_id,
			artist_id: page.artist_id,
			artist: page.name,
			page: page.url,
			own_page: own,
			today,
			read_at: now,
			month_first,
			text,
			...(doubts.length && { doubts }),
		};
		statements.push(env.DB.prepare("INSERT INTO jobs (type, input) VALUES ('read_page', ?)").bind(JSON.stringify(input)));
	}
	statements.push(
		env.DB.prepare(
			`UPDATE readings SET state = ?2, done = ?2, full = 0, tries = 0, again_at = ?6, opened_at = ?3, events = ?4, text = ?5,
				etag = ?7, modified = ?8, job_id = ${claude ? 'last_insert_rowid()' : 'NULL'} WHERE source_id = ?1`,
		).bind(page.source_id, claude ? 'claude' : 'code', now, data, text, next, etag, modified),
	);
	return statements;
}

/** A little after the start of the next day in UTC, when Cloudflare counts the browser time afresh. */
const nextDay = (now: number) => Date.parse(dayOf(now)) + 24 * HOUR + HOUR / 12;

/** Whether a page without dates may have a list that did not load: it shows next to nothing, or a heading like "Live dates 2027". */
const mayLack = (html: string, text: Paragraph[], today: string) =>
	/<script(?![^>]*ld\+json)/i.test(html) && (text.reduce((sum, one) => sum + one.text.length, 0) < MIN_TEXT || textToRead(text, today) !== '');

/** Whether the newest complete reading of a page gave a coming date. */
const hasDates = async (env: Env, source: number, today: string) =>
	(await env.DB.prepare(
		`SELECT 1 FROM evidence JOIN events ON events.id = event_id WHERE source_id = ?1 AND coalesce(end_date, date) >= ?2
			AND evidence.read_at >= (SELECT coalesce(read_at, 0) FROM readings WHERE source_id = ?1) LIMIT 1`,
	)
		.bind(source, today)
		.first()) !== null;

/** A page that had dates and now has none: they are not hidden, because nobody would notice, but no longer sure. */
const doubtAll = (env: Env, source: number, now: number) => [
	env.DB.prepare(
		`UPDATE evidence SET read_at = ?2, doubt = 'The page gave this date before, and gives no dates any more.'
		WHERE source_id = ?1 AND read_at >= (SELECT coalesce(read_at, 0) FROM readings WHERE source_id = ?1)`,
	).bind(source, now),
	env.DB.prepare('UPDATE readings SET read_at = ?2 WHERE source_id = ?1').bind(source, now),
];

/** How far the reading of one page has come. */
export type Progress = {
	state: 'trying' | 'unopened' | 'browser' | 'missing' | Exclude<NoAnswer, 'busy'> | 'empty' | 'bare' | 'code' | 'claude';
	/** 1 when the browser opens it next, 2 when it did so last, and else 0. */
	browser: number;
	again_at: number | null;
	/** Tries of the check that is not over yet. */
	tries: number;
	checked_at: number | null;
	opened_at: number | null;
	read_at: number | null;
	/** Of Claude's job, when it has one. */
	job: 'waiting' | 'done' | 'failed' | null;
};

export async function progressOfPages(env: Env): Promise<Map<number, Progress>> {
	const { results } = await env.DB.prepare(
		`SELECT source_id, state, browser, again_at, tries, checked_at, opened_at, read_at, CASE WHEN job_id IS NULL THEN NULL WHEN finished_at IS NOT NULL THEN 'done'
			WHEN attempts >= ${MAX_ATTEMPTS} AND expires_at <= ? THEN 'failed' ELSE 'waiting' END AS job
		FROM readings LEFT JOIN jobs ON jobs.id = job_id`,
	)
		.bind(Date.now())
		.all<Progress & { source_id: number }>();
	return new Map(results.map((row) => [row.source_id, row]));
}

export type Concert = {
	/** The saved entries that are this one concert: pages can name its place in different ways. */
	ids: number[];
	artist_id: number;
	/** The local date, as the page gives it: YYYY-MM-DD. */
	date: string;
	/** The last day of a festival. */
	end: string | null;
	/** Empty when no page names it. */
	city: string;
	venue: string | null;
	/** `gone`: a page confirmed it, and no page lists it any more. */
	status: 'confirmed' | 'unconfirmed' | 'dismissed' | 'gone';
	/** When a page last listed it. */
	seen: number;
	/** When the app first saved it. */
	found: number | null;
	/** A person decided this, not code. */
	decided: boolean;
	/** Why code did not confirm it. */
	doubt: string | null;
	passage: string;
	/** The approved pages that confirm the date, or, when none does, those that list it. Never none. */
	sources: { source_id: number; url: string; read_at: number }[];
	/** Every approved page that lists it now. None when it is `gone`. */
	listed: number[];
};

type Row = Omit<Concert, 'ids' | 'end' | 'status' | 'decided' | 'sources' | 'listed'> &
	Concert['sources'][number] & { id: number; kind: string; end_date: string | null; decided: number | null; current: number; sure: number };

/** One saved entry. `own`: the band's own page names its place. `said`: what a person decided about it. */
type Entry = Concert & { own: boolean; said: number | null };

/**
 * The coming concerts of each band, by date: what an approved page lists in its newest reading, and what a
 * page confirmed before and no page lists now. Entries that name one concert differently are one.
 */
export async function concerts(env: Env): Promise<Map<number, Concert[]>> {
	const { results } = await env.DB.prepare(
		`SELECT events.id, events.artist_id, date, decided, found_at AS found, source_id, url, kind, evidence.read_at, city, venue, end_date, passage, doubt, sure,
			evidence.read_at >= coalesce(readings.read_at, 0) AS current, coalesce(seen_at, evidence.read_at) AS seen
		FROM events JOIN evidence ON event_id = events.id JOIN readings USING (source_id) JOIN sources ON sources.id = source_id
		WHERE sources.approved = 1 AND coalesce(end_date, date) >= ?
		ORDER BY date, events.id, current DESC, doubt IS NOT NULL, source_id`,
	)
		.bind(dayOf(Date.now()))
		.all<Row>();
	const byId = new Map<number, Entry>();
	for (const { id, kind, decided, end_date, source_id, url, read_at, current, sure, ...row } of results) {
		// The first page is one that confirms the date, if any does, and says where the concert is.
		const known = byId.get(id);
		const own = isOwn({ kind });
		if (!known) {
			// What no page lists is shown only when a page or a person once said that it is a concert.
			if (!current && (decided === 0 || (decided !== 1 && !sure))) continue;
			const status = !current ? 'gone' : decided === 0 ? 'dismissed' : decided === 1 || row.doubt === null ? 'confirmed' : 'unconfirmed';
			const sources = [{ source_id, url, read_at }];
			byId.set(id, { ...row, ids: [id], end: end_date, status, decided: false, sources, listed: current ? [source_id] : [], own, said: decided });
			continue;
		}
		if (known.status !== 'gone' && !current) continue;
		// The band's own page says where it is, whichever page confirms the date.
		if (own && !known.own) Object.assign(known, { own, city: row.city || known.city, venue: row.venue ?? known.venue });
		if (known.status === 'gone') {
			known.seen = Math.max(known.seen, row.seen);
			known.sources.push({ source_id, url, read_at });
			continue;
		}
		known.listed.push(source_id);
		if (known.doubt !== null || row.doubt === null) known.sources.push({ source_id, url, read_at });
	}
	const bands = Map.groupBy(byId.values(), (entry) => entry.artist_id);
	return new Map([...bands].map(([id, entries]) => [id, joinSame(entries)]));
}

/** Words of a venue that many venues have. Alone they say nothing. */
const PLAIN = new Set('arena arenele bar casa center centre centrul club cultura de festival hall halle house klub live music park room sala scena stadion stadium stage teatrul theater theatre the'.split(' '));
/** A name without capitals, accents and punctuation. */
const words = (text: string | null) => fold(text ?? '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
const sameCity = (a: Concert, b: Concert) => words(a.city) !== '' && words(a.city) === words(b.city);

/** One venue name is the other, or holds it as whole words. */
function sameVenue(a: Concert, b: Concert): boolean {
	const [short, long] = [words(a.venue), words(b.venue)].sort((x, y) => x.length - y.length);
	if (!short || !` ${long} `.includes(` ${short} `)) return false;
	return short.split(' ').some((word) => !PLAIN.has(word)) || (short === long && sameCity(a, b));
}

const sameConcert = (a: Concert, b: Concert) => sameVenue(a, b) || ((!words(a.venue) || !words(b.venue)) && sameCity(a, b));
/** Two venues. A band can play twice on one day, so these are never one, also not by way of a third entry. */
const twoVenues = (a: Concert, b: Concert) => words(a.venue) !== '' && words(b.venue) !== '' && !sameVenue(a, b);

/** The entries of one band as concerts, by date. */
function joinSame(entries: Entry[]): Concert[] {
	const groups: Entry[][] = [];
	// Listed entries first, and of those the ones with a venue: the others find their place among them.
	const order = (one: Entry) => Number(one.status === 'gone') * 2 + Number(!words(one.venue));
	for (const entry of entries.toSorted((a, b) => order(a) - order(b))) {
		const group = groups.find(
			(all) => all[0].date === entry.date && all.some((one) => sameConcert(one, entry)) && !all.some((one) => twoVenues(one, entry)),
		);
		if (group) group.push(entry);
		else groups.push([entry]);
	}
	return groups.map(asOne).sort((a, b) => a.date.localeCompare(b.date) || a.ids[0] - b.ids[0]);
}

/** One concert of the entries that name it. */
function asOne(group: Entry[]): Concert {
	// What the band's own page says counts first, then what is confirmed. What no page lists comes last.
	const rank = (one: Entry) => Number(one.status === 'gone') * 4 + Number(!one.own) * 2 + Number(one.status !== 'confirmed');
	const all = group.toSorted((a, b) => rank(a) - rank(b));
	// An entry that no page lists never hides or doubts one that is listed.
	const listed = all.filter((one) => one.status !== 'gone');
	const lead = listed.length ? listed : all;
	// A confirmation by a person counts before a dismissal: which is newer is not known.
	const confirmed = all.some((one) => one.said === 1);
	const byCode = listed.some((one) => one.doubt === null);
	const status = !listed.length ? 'gone' : !confirmed && listed.some((one) => one.said === 0) ? 'dismissed' : confirmed || byCode ? 'confirmed' : 'unconfirmed';
	const decided = status === 'dismissed' || (status === 'confirmed' && !byCode);
	const why = lead.find((one) => one.doubt !== null) ?? lead[0];
	const found = all.flatMap((one) => one.found ?? []);
	// The email and the play button link to the first page only: one that confirms the date, then one that
	// lists it with a doubt, then one that no longer does. A page stands where it comes first.
	const proof = (one: Entry) => (one.status === 'gone' ? 2 : Number(one.doubt !== null));
	const sources = all
		.toSorted((a, b) => proof(a) - proof(b))
		.flatMap((one) => one.sources)
		.filter((source, index, every) => every.findIndex((other) => other.source_id === source.source_id) === index);
	return {
		...lead[0],
		ids: all.flatMap((one) => one.ids),
		end: lead.find((one) => one.end)?.end ?? null,
		city: all.find((one) => one.city)?.city ?? '',
		venue: all.find((one) => one.venue)?.venue ?? null,
		status,
		decided,
		doubt: status === 'confirmed' && !decided ? null : why.doubt,
		passage: why.passage,
		seen: Math.max(...lead.map((one) => one.seen)),
		found: found.length ? Math.min(...found) : null,
		sources,
		listed: [...new Set(listed.flatMap((one) => one.listed))],
	};
}

/** Two entries of one band on one day are one date, with several places. In the order given. */
export const byDay = (all: Concert[]): Concert[][] => [...Map.groupBy(all, (one) => one.date).values()];

/** What a person can say about a date. "Put back" leaves it to code again. */
const DECISIONS = new Map([['confirm-date', 1], ['dismiss-date', 0], ['put-back', null]]);

/** Saves what a person says about a date, or that a page is to be checked now. False when nothing changed. */
export async function decideConcert(env: Env, userId: string, form: FormData): Promise<boolean> {
	const now = Date.now();
	const watched = 'artist_id IN (SELECT artist_id FROM watches WHERE user_id = ?2)';
	const action = String(form.get('do'));
	let statement: D1PreparedStatement;
	if (action === 'check-now') {
		// Read in full when the last reading failed, or left a date that nobody is sure of.
		statement = env.DB.prepare(
			`UPDATE readings SET tries = 0, again_at = 0, full = max(full, state NOT IN ('code', 'claude', 'empty', 'bare')
					OR EXISTS (SELECT 1 FROM jobs WHERE jobs.id = job_id AND finished_at IS NULL)
					OR EXISTS (SELECT 1 FROM evidence JOIN events ON events.id = event_id WHERE evidence.source_id = readings.source_id
						AND evidence.read_at >= coalesce(readings.read_at, 0) AND doubt IS NOT NULL AND decided IS NULL AND coalesce(end_date, date) >= ?4))
				WHERE source_id = (SELECT id FROM sources WHERE id = ?1 AND ${watched})
				AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.id = job_id AND finished_at IS NULL AND (attempts < ${MAX_ATTEMPTS} OR expires_at > ?3))`,
		).bind(Number(form.get('source')), userId, now, dayOf(now));
	} else {
		const decided = DECISIONS.get(action);
		if (decided === undefined) return false;
		// The button of a concert is about all entries that are this concert.
		const ids = JSON.stringify(String(form.get('event')).split(' ').map(Number));
		statement = env.DB.prepare(`UPDATE events SET decided = ?3 WHERE id IN (SELECT value FROM json_each(?1)) AND ${watched}`).bind(ids, userId, decided);
	}
	return (await statement.run()).meta.changes > 0;
}
