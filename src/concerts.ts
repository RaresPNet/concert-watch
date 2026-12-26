// The concerts of the bands: opening approved pages one after another, and what the pages say together.

import { render, type NoAnswer } from './browser';
import { fold } from './dates';
import { extract, hasMonthFirst, namesMore, showsDay, textToRead, yearDoubts, type Paragraph } from './extract';
import { MAX_ATTEMPTS } from './jobs';
import { dayOf, fromEvents, save, type Input } from './reading';
import { approvedPages, type ApprovedPage } from './sources';
import { openPage } from './web';

/** Longer pages are cut. Mostly they are long because of their scripts, which cost little to skip. */
const MAX_BYTES = 2_000_000;
const HOUR = 60 * 60 * 1000;
/** A page with scripts and less text than this, in characters, may not have loaded all of it. */
const MIN_TEXT = 200;

/** A page of the band itself. Any other page can list concerts of other bands too. */
const isOwn = ({ kind }: ApprovedPage) => kind === 'official_site' || kind === 'tour_page';

/**
 * Reads the next approved page that has not been read. One each minute, because one long page can take
 * all the computing time of a run. A page that fails is tried again after an hour and after a day. A page
 * whose text has no coming date is only marked by its run, and the next run opens it in the browser.
 */
export async function readPages(env: Env): Promise<void> {
	const pages = await approvedPages(env);
	if (!pages.length) return;
	const now = Date.now();
	const { results } = await env.DB.prepare('SELECT source_id FROM readings WHERE again_at IS NULL OR again_at > ?')
		.bind(now)
		.all<{ source_id: number }>();
	const done = new Set(results.map((row) => row.source_id));
	const page = pages.find((one) => !done.has(one.source_id));
	if (!page) return;
	// Noted first: a run that is stopped half way counts as a try, and two runs never open the same page.
	const claimed = await env.DB.prepare(
		`INSERT INTO readings (source_id, state, again_at) VALUES (?1, 'trying', ?2)
		ON CONFLICT (source_id) DO UPDATE SET state = 'trying', tries = tries + 1,
			again_at = CASE tries WHEN 0 THEN ?2 WHEN 1 THEN ?3 END, browser = CASE browser WHEN 1 THEN 2 ELSE 0 END WHERE again_at <= ?4
		RETURNING browser, again_at`,
	)
		.bind(page.source_id, now + HOUR, now + 24 * HOUR, now)
		.first<{ browser: number; again_at: number | null }>();
	if (claimed) await env.DB.batch(await readPage(env, page, now, claimed.browser === 2, claimed.again_at === null));
}

/** Opens one page, and says what to save. */
async function readPage(env: Env, page: ApprovedPage, now: number, browser: boolean, last: boolean): Promise<D1PreparedStatement[]> {
	// The try is already noted. The next one begins with the text again, because it can have dates by then.
	const failed = (state: 'unopened' | 'missing' | NoAnswer) => [env.DB.prepare('UPDATE readings SET state = ?2 WHERE source_id = ?1').bind(page.source_id, state)];
	/** Not a failure, so it does not count as a try. */
	const later = (state: 'browser' | NoAnswer, at: number) => [
		env.DB.prepare('UPDATE readings SET state = ?2, browser = ?3, again_at = ?4, tries = max(tries - 1, 0) WHERE source_id = ?1').bind(page.source_id, state, Number(state === 'browser'), at),
	];
	let html = '';
	let answered = true;
	if (browser) {
		const answer = await render(env, page.source_id, page.url, now);
		if (answer === 'unrendered') return failed(answer);
		if (typeof answer === 'string') return later(answer, nextDay(now));
		({ html, answered } = answer);
	} else if ((await openPage(page.url, (text) => (html = text), MAX_BYTES)) !== 'opened') return failed('unopened');

	const today = dayOf(now);
	const { events, text: paragraphs } = extract(html, today);
	const own = isOwn(page);
	const month_first = hasMonthFirst(paragraphs);
	if (!events.some((one) => (one.end ?? one.date) >= today) && !showsDay(paragraphs, today, month_first)) {
		if (!browser) return later('browser', now);
		if (!answered) return failed('unrendered');
		// A list that did not load looks like one that is empty. So the dates stay until the last try.
		if (!last && (await hasDates(env, page.source_id, today))) return failed('missing');
		const state = mayLack(html, paragraphs, today) ? 'bare' : 'empty';
		return [
			...doubtAll(env, page.source_id, now),
			env.DB.prepare('UPDATE readings SET state = ?2, tries = 0, again_at = NULL, opened_at = ?3, events = NULL, text = NULL, job_id = NULL WHERE source_id = ?1').bind(page.source_id, state, now),
		];
	}
	const { coming, doubts: ofEvents, rest } = fromEvents(events, paragraphs, { band: page.name, own, now, month_first });
	const doubts = [...ofEvents, ...yearDoubts(paragraphs)];
	const text = textToRead(rest, today, month_first);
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
			`UPDATE readings SET state = ?2, tries = 0, again_at = NULL, opened_at = ?3, events = ?4, text = ?5,
				job_id = ${claude ? 'last_insert_rowid()' : 'NULL'} WHERE source_id = ?1`,
		).bind(page.source_id, claude ? 'claude' : 'code', now, events.length ? JSON.stringify(events) : null, text),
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
	state: 'trying' | 'unopened' | 'browser' | 'missing' | NoAnswer | 'empty' | 'bare' | 'code' | 'claude';
	/** 1 when the browser opens it next, 2 when it did so last, and else 0. */
	browser: number;
	again_at: number | null;
	opened_at: number | null;
	read_at: number | null;
	/** Of Claude's job, when it has one. */
	job: 'waiting' | 'done' | 'failed' | null;
};

export async function progressOfPages(env: Env): Promise<Map<number, Progress>> {
	const { results } = await env.DB.prepare(
		`SELECT source_id, state, browser, again_at, opened_at, read_at, CASE WHEN job_id IS NULL THEN NULL WHEN finished_at IS NOT NULL THEN 'done'
			WHEN attempts >= ${MAX_ATTEMPTS} AND expires_at <= ? THEN 'failed' ELSE 'waiting' END AS job
		FROM readings LEFT JOIN jobs ON jobs.id = job_id`,
	)
		.bind(Date.now())
		.all<Progress & { source_id: number }>();
	return new Map(results.map((row) => [row.source_id, row]));
}

export type Concert = {
	id: number;
	artist_id: number;
	/** The local date, as the page gives it: YYYY-MM-DD. */
	date: string;
	/** The last day of a festival. */
	end: string | null;
	/** Empty when no page names it. */
	city: string;
	venue: string | null;
	status: 'confirmed' | 'unconfirmed' | 'dismissed';
	/** A person decided this, not code. */
	decided: boolean;
	/** Why code did not confirm it. */
	doubt: string | null;
	passage: string;
	/** The approved pages that confirm the date, or, when none does, those that list it. Never none. */
	sources: { source_id: number; url: string; read_at: number }[];
	/** Every approved page that lists it now. */
	listed: number[];
};

type Row = Omit<Concert, 'end' | 'status' | 'decided' | 'sources' | 'listed'> & Concert['sources'][number] & { end_date: string | null; decided: number | null };

/** The coming concerts of each band, by date. Only what an approved page lists in its newest reading. */
export async function concerts(env: Env): Promise<Map<number, Concert[]>> {
	const { results } = await env.DB.prepare(
		`SELECT events.id, events.artist_id, date, decided, source_id, url, evidence.read_at, city, venue, end_date, passage, doubt
		FROM events JOIN evidence ON event_id = events.id JOIN readings USING (source_id) JOIN sources ON sources.id = source_id
		WHERE sources.approved = 1 AND evidence.read_at >= coalesce(readings.read_at, 0) AND coalesce(end_date, date) >= ?
		ORDER BY date, events.id, doubt IS NOT NULL, source_id`,
	)
		.bind(dayOf(Date.now()))
		.all<Row>();
	const byId = new Map<number, Concert>();
	for (const { decided, end_date, source_id, url, read_at, ...row } of results) {
		// The first page is one that confirms the date, if any does, and says where the concert is.
		const known = byId.get(row.id);
		if (!known) {
			const status = decided === 0 ? 'dismissed' : decided === 1 || row.doubt === null ? 'confirmed' : 'unconfirmed';
			byId.set(row.id, { ...row, end: end_date, status, decided: decided === 0 || (decided === 1 && row.doubt !== null), sources: [{ source_id, url, read_at }], listed: [source_id] });
			continue;
		}
		known.listed.push(source_id);
		if (known.doubt !== null || row.doubt === null) known.sources.push({ source_id, url, read_at });
	}
	const bands = Map.groupBy(byId.values(), (concert) => concert.artist_id);
	for (const [id, all] of bands) {
		// One page may name the city that another leaves out. What a person decided stays as it is.
		const known = (one: Concert) => all.find((other) => other.city && one.venue && other.venue && other.date === one.date && fold(other.venue) === fold(one.venue));
		bands.set(
			id,
			all.filter((one) => {
				const same = one.city || one.decided ? undefined : known(one);
				same?.listed.push(...one.listed);
				return !same;
			}),
		);
	}
	return bands;
}

/** What a person can say about a date. "Put back" leaves it to code again. */
const DECISIONS = new Map([['confirm-date', 1], ['dismiss-date', 0], ['put-back', null]]);

/** Saves what a person says about a date, or that a page is to be read again. False when nothing changed. */
export async function decideConcert(env: Env, userId: string, form: FormData): Promise<boolean> {
	const watched = 'artist_id IN (SELECT artist_id FROM watches WHERE user_id = ?2)';
	const action = String(form.get('do'));
	let statement: D1PreparedStatement;
	if (action === 'read-again') {
		statement = env.DB.prepare(
			`UPDATE readings SET tries = 0, again_at = ?3 WHERE source_id = (SELECT id FROM sources WHERE id = ?1 AND ${watched})
				AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.id = job_id AND finished_at IS NULL AND (attempts < ${MAX_ATTEMPTS} OR expires_at > ?3))`,
		).bind(Number(form.get('source')), userId, Date.now());
	} else {
		const decided = DECISIONS.get(action);
		if (decided === undefined) return false;
		statement = env.DB.prepare(`UPDATE events SET decided = ?3 WHERE id = ?1 AND ${watched}`).bind(Number(form.get('event')), userId, decided);
	}
	return (await statement.run()).meta.changes > 0;
}
