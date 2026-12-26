// The concerts of the bands: opening approved pages one after another, and what the pages say together.

import { extract, hasMonthFirst, textToRead } from './extract';
import { fold } from './dates';
import { MAX_ATTEMPTS } from './jobs';
import { dayOf, type Input } from './reading';
import { approvedPages, type ApprovedPage } from './sources';
import { openPage } from './web';

/** Longer pages are cut. Mostly they are long because of their scripts, which cost little to skip. */
const MAX_BYTES = 2_000_000;
const HOUR = 60 * 60 * 1000;

/** A page of the band itself. Any other page can list concerts of other bands too. */
const isOwn = ({ kind }: ApprovedPage) => kind === 'official_site' || kind === 'tour_page';

/**
 * Reads the next approved page that has not been read. One each minute, because one long page can take
 * all the computing time of a run. A page that fails is tried again after an hour and after a day.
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
	const { meta } = await env.DB.prepare(
		`INSERT INTO readings (source_id, state, again_at) VALUES (?1, 'trying', ?2)
		ON CONFLICT (source_id) DO UPDATE SET state = 'trying', tries = tries + 1,
			again_at = CASE tries WHEN 0 THEN ?2 WHEN 1 THEN ?3 END WHERE again_at <= ?4`,
	)
		.bind(page.source_id, now + HOUR, now + 24 * HOUR, now)
		.run();
	if (meta.changes) await env.DB.batch(await readPage(env, page, now));
}

/** Opens one page, and says what to save. */
async function readPage(env: Env, page: ApprovedPage, now: number): Promise<D1PreparedStatement[]> {
	let html = '';
	const opened = await openPage(page.url, (text) => (html = text), MAX_BYTES);
	if (opened !== 'opened') return [env.DB.prepare("UPDATE readings SET state = 'unopened' WHERE source_id = ?").bind(page.source_id)];

	const today = dayOf(now);
	const all = extract(html);
	const month_first = hasMonthFirst(all);
	const text = textToRead(all, today, month_first);
	const input: Input = {
		source_id: page.source_id,
		artist_id: page.artist_id,
		artist: page.name,
		page: page.url,
		own_page: isOwn(page),
		today,
		read_at: now,
		month_first,
		text,
	};
	return [
		...(text ? [env.DB.prepare("INSERT INTO jobs (type, input) VALUES ('read_page', ?)").bind(JSON.stringify(input))] : []),
		env.DB.prepare(
			`UPDATE readings SET state = ?2, tries = 0, again_at = NULL, opened_at = ?3, text = ?4,
				job_id = ${text ? 'last_insert_rowid()' : 'NULL'} WHERE source_id = ?1`,
		).bind(page.source_id, text ? 'claude' : 'empty', now, text),
	];
}

/** How far the reading of one page has come. */
export type Progress = {
	state: 'trying' | 'unopened' | 'empty' | 'claude';
	again_at: number | null;
	opened_at: number | null;
	read_at: number | null;
	/** Of Claude's job, when it has one. */
	job: 'waiting' | 'done' | 'failed' | null;
};

export async function progressOfPages(env: Env): Promise<Map<number, Progress>> {
	const { results } = await env.DB.prepare(
		`SELECT source_id, state, again_at, opened_at, read_at, CASE WHEN job_id IS NULL THEN NULL WHEN finished_at IS NOT NULL THEN 'done'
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
	/** Why code did not confirm it. Null is confirmed. */
	doubt: string | null;
	passage: string;
	/** The approved pages that confirm the date, or, when none does, those that list it. Never none. */
	sources: { source_id: number; url: string; read_at: number }[];
	/** Every approved page that lists it now. */
	listed: number[];
};

type Row = Omit<Concert, 'end' | 'sources' | 'listed'> & Concert['sources'][number] & { end_date: string | null };

/** The coming concerts of each band, by date. Only what an approved page lists in its newest reading. */
export async function concerts(env: Env): Promise<Map<number, Concert[]>> {
	const { results } = await env.DB.prepare(
		`SELECT events.id, events.artist_id, date, source_id, url, evidence.read_at, city, venue, end_date, passage, doubt
		FROM events JOIN evidence ON event_id = events.id JOIN readings USING (source_id) JOIN sources ON sources.id = source_id
		WHERE sources.approved = 1 AND evidence.read_at = readings.read_at AND coalesce(end_date, date) >= ?
		ORDER BY date, events.id, doubt IS NOT NULL, source_id`,
	)
		.bind(dayOf(Date.now()))
		.all<Row>();
	const byId = new Map<number, Concert>();
	for (const { end_date, source_id, url, read_at, ...row } of results) {
		// The first page is one that confirms the date, if any does, and says where the concert is.
		const known = byId.get(row.id);
		if (!known) {
			byId.set(row.id, { ...row, end: end_date, sources: [{ source_id, url, read_at }], listed: [source_id] });
			continue;
		}
		known.listed.push(source_id);
		if (known.doubt !== null || row.doubt === null) known.sources.push({ source_id, url, read_at });
	}
	const bands = Map.groupBy(byId.values(), (concert) => concert.artist_id);
	for (const [id, all] of bands) {
		// One page may name the city that another leaves out.
		const known = (one: Concert) => all.find((other) => other.city && one.venue && other.venue && other.date === one.date && fold(other.venue) === fold(one.venue));
		bands.set(
			id,
			all.filter((one) => {
				const same = one.city ? undefined : known(one);
				same?.listed.push(...one.listed);
				return !same;
			}),
		);
	}
	return bands;
}
