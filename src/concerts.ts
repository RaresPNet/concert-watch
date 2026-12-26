// The concerts of the bands: opening approved pages one after another, and what the pages say together.

import { extract, namesMore, textToRead } from './extract';
import { MAX_ATTEMPTS } from './jobs';
import { dayOf, fromEvents, save, type Input } from './reading';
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
	const { events, text: paragraphs } = extract(html);
	const off = events.filter((event) => event.off).map((event) => event.date);
	const text = textToRead(paragraphs, today, off);
	const own = isOwn(page);
	const read = fromEvents(events, { band: page.name, own, now });
	// Event data can hold only some of the concerts. Then Claude reads the text too.
	const claude = text !== '' && (!events.length || namesMore(paragraphs, events.map((event) => event.date), today));
	const state = claude ? 'claude' : events.length ? 'code' : 'empty';

	const statements = events.length ? save(env, { ...page, read_at: now }, read) : [];
	if (claude) {
		const input: Input = {
			source_id: page.source_id,
			artist_id: page.artist_id,
			artist: page.name,
			page: page.url,
			own_page: own,
			today,
			read_at: now,
			text,
		};
		statements.push(env.DB.prepare("INSERT INTO jobs (type, input) VALUES ('read_page', ?)").bind(JSON.stringify(input)));
	}
	statements.push(
		env.DB.prepare(
			`UPDATE readings SET state = ?2, tries = 0, again_at = NULL, opened_at = ?3, events = ?4, text = ?5,
				job_id = ${claude ? 'last_insert_rowid()' : 'NULL'} WHERE source_id = ?1`,
		).bind(page.source_id, state, now, events.length ? JSON.stringify(events) : null, text),
	);
	return statements;
}

/** How far the reading of one page has come. */
export type Progress = {
	state: 'trying' | 'unopened' | 'empty' | 'code' | 'claude';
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
	city: string;
	venue: string | null;
	status: 'confirmed' | 'unconfirmed' | 'dismissed';
	/** Why code did not confirm it. */
	doubt: string | null;
	passage: string;
	/** The approved pages that confirm the date, or, when none does, those that list it. Never none. */
	sources: { source_id: number; url: string; read_at: number }[];
	/** Every approved page that lists it now. */
	listed: number[];
};

type Row = Omit<Concert, 'end' | 'status' | 'sources' | 'listed'> & Concert['sources'][number] & { end_date: string | null; decided: number | null };

/** The coming concerts of each band, by date. Only what an approved page lists in its newest reading. */
export async function concerts(env: Env): Promise<Map<number, Concert[]>> {
	const { results } = await env.DB.prepare(
		`SELECT events.id, events.artist_id, date, decided, source_id, url, evidence.read_at, city, venue, end_date, passage, doubt
		FROM events JOIN evidence ON event_id = events.id JOIN readings USING (source_id) JOIN sources ON sources.id = source_id
		WHERE sources.approved = 1 AND evidence.read_at = readings.read_at AND coalesce(end_date, date) >= ?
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
			byId.set(row.id, { ...row, end: end_date, status, sources: [{ source_id, url, read_at }], listed: [source_id] });
			continue;
		}
		known.listed.push(source_id);
		if (known.doubt !== null || row.doubt === null) known.sources.push({ source_id, url, read_at });
	}
	return Map.groupBy(byId.values(), (concert) => concert.artist_id);
}

/** What a person says about a date that code did not confirm, or a page to read again. False when nothing changed. */
export async function decideConcert(env: Env, userId: string, form: FormData): Promise<boolean> {
	const watched = 'artist_id IN (SELECT artist_id FROM watches WHERE user_id = ?2)';
	const action = form.get('do');
	const statement =
		action === 'read-again'
			? env.DB.prepare(
					`UPDATE readings SET tries = 0, again_at = ?3 WHERE source_id = (SELECT id FROM sources WHERE id = ?1 AND ${watched})
						AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.id = job_id AND finished_at IS NULL AND (attempts < ${MAX_ATTEMPTS} OR expires_at > ?3))`,
				).bind(Number(form.get('source')), userId, Date.now())
			: env.DB.prepare(`UPDATE events SET decided = ?3 WHERE id = ?1 AND ${watched}`).bind(
					Number(form.get('event')),
					userId,
					Number(action === 'confirm-date'),
				);
	return (await statement.run()).meta.changes > 0;
}
