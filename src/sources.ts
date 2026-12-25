// What a person decides about the pages of a band. Only a page approved here is ever read for
// concerts: `approvedPages` is the one way to get those. A pasted link waits for that approval:
// `waiting` marks it, and the table does not let a page be both.

import { watched, type Band } from './bands';
import { researchJobs, type Research } from './jobs';
import { doubts, type Found, type Result } from './research';
import { openPage, publicUrl } from './web';

export type Source = {
	artist_id: number;
	url: string;
	/** A kind of suggestion, or `added` for a pasted link. */
	kind: Found['pages'][number]['kind'] | 'added';
	added_by: string | null;
	approved: number;
	waiting: number;
	reachable: number | null;
};

/** The most pages a band can have, approved and waiting together. */
export const MAX_PAGES = 10;

/** The rows that count towards it. `room` says the same to the database. */
const counts = (source: Source) => source.approved || source.waiting;

/**
 * Whether band ?1 has room for the pages in this parameter, a list of objects with a `url`. Part of
 * each statement that adds or approves a page, so that two requests at once cannot pass the limit.
 */
const room = (pages: string) =>
	`(SELECT count(*) FROM sources WHERE artist_id = ?1 AND (approved = 1 OR waiting = 1))
	+ (SELECT count(*) FROM json_each(${pages}) WHERE NOT EXISTS (SELECT 1 FROM sources
		WHERE artist_id = ?1 AND url = value ->> 'url' AND (approved = 1 OR waiting = 1))) <= ${MAX_PAGES}`;

/** Longer pasted links are refused. */
const MAX_TYPED = 2000;

/** Whether an approved page may be read. The screen asks this too, so it shows as watched what is read. */
const readable = (source: { url: string }) => publicUrl(source.url) !== null;

/** The pages that may be read for concerts: approved ones, of bands that someone watches. */
export async function approvedPages(env: Env): Promise<{ source_id: number; artist_id: number; url: string }[]> {
	const { results } = await env.DB.prepare(
		`SELECT id AS source_id, artist_id, url FROM sources
		WHERE approved = 1 AND artist_id IN (SELECT artist_id FROM watches) ORDER BY id`,
	).all<{ source_id: number; artist_id: number; url: string }>();
	return results.filter(readable);
}

/** Every page that is decided or waiting, by the band it is of. */
export async function allSources(env: Env): Promise<Map<number, Source[]>> {
	const { results } = await env.DB.prepare('SELECT * FROM sources ORDER BY id').all<Source>();
	return Map.groupBy(results, (source) => source.artist_id);
}

/** The pages of one search that can be used, with their addresses as they are stored. */
function pagesOf(result: Result | null) {
	const found = result?.outcome === 'found' ? result : null;
	return (found?.pages ?? []).flatMap((page) => {
		const url = publicUrl(page.url);
		return url ? [{ ...page, url }] : [];
	});
}

/**
 * Where the review of one band stands. The screen and "Approve all" both ask this, so they cannot
 * disagree about what looks right.
 */
export function reviewOf(band: Band, research: Research | undefined, others: Research[], sources: Source[]) {
	const result = research?.result?.outcome === 'found' ? research.result : null;
	const decided = new Set(sources.map((source) => source.url));
	const unusable = (result?.pages ?? []).map((page) => page.url).filter((url) => !publicUrl(url));
	const pages = pagesOf(result);
	// An address that Claude could not open stays so, also when the result lists it a second time.
	const unopened = new Map(pages.flatMap((page) => (page.could_not_open ? [[page.url, page.could_not_open]] : [])));
	const suggestions = [
		...new Map(
			pages
				.filter((page) => !decided.has(page.url))
				.map((page) => [page.url, { ...page, could_not_open: unopened.get(page.url) }]),
		).values(),
	];
	const approved = sources.filter((source) => source.approved && readable(source));
	const pasted = sources.filter((source) => source.waiting && readable(source));
	unusable.push(...sources.filter((source) => counts(source) && !readable(source)).map((source) => source.url));
	const reasons = result ? doubts(band, result, others) : [];
	const searching = !research || research.state === 'waiting';
	// What one press adds: never a page that Claude could not open, unless a person pasted it.
	const openable = suggestions.filter((page) => !page.could_not_open);
	const count = sources.filter(counts).length;
	const over = count + openable.length > MAX_PAGES;
	const status = approved.length
		? pasted.length
			? 'Link to approve'
			: 'No dates yet'
		: searching
			? 'Researching'
			: suggestions.length && !reasons.length && !over
				? 'Looks right'
				: 'Needs a look';
	return {
		status,
		/** It waits for a person: nothing of it is watched yet, or a pasted link is not approved. */
		waiting: !approved.length || pasted.length > 0,
		searching,
		approved,
		pasted,
		removed: sources.filter((source) => !counts(source)),
		suggestions,
		/** What "Approve" approves. */
		approvable: [...openable, ...pasted],
		/** The band has as many pages as it can have. */
		full: count >= MAX_PAGES,
		/** "Approve" would pass that. */
		over,
		unopened,
		unusable,
		reasons,
	};
}

// ?1 is the band and ?2 the research job that the person saw: true while that is still the latest.
const LATEST = `(SELECT max(id) FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = ?1) = ?2`;

/**
 * Writes a decision on pages that the list of one research job showed. Nothing is written if it is
 * not the latest. A page that was decided before stays as it is, and a waiting one can be approved.
 * Approving writes all the pages or, when they do not fit, none.
 */
function decide(env: Env, id: number, job: number, pages: object[], approved: 0 | 1, onlyFirst = false): D1PreparedStatement {
	const fits = approved ? `AND ${room('?3')}` : '';
	const first = onlyFirst ? 'AND NOT EXISTS (SELECT 1 FROM sources WHERE artist_id = ?1 AND approved = 1)' : '';
	return env.DB.prepare(
		`INSERT INTO sources (artist_id, url, kind, approved)
		SELECT ?1, value ->> 'url', value ->> 'kind', ${approved} FROM json_each(?3) WHERE ${LATEST} ${fits} ${first}
		ON CONFLICT (artist_id, url) DO UPDATE SET approved = 1, waiting = 0 WHERE excluded.approved = 1 AND waiting = 1`,
	).bind(id, job, JSON.stringify(pages));
}

async function hasRoom(env: Env, id: number, pages: { url: string }[]): Promise<boolean> {
	const row = await env.DB.prepare(`SELECT ${room('?2')} AS room`).bind(id, JSON.stringify(pages)).first<{ room: number }>();
	return row!.room === 1;
}

/**
 * Of the pages that "Approve" would approve now, those that the form showed. So a page that arrived
 * after the screen was loaded waits until someone has seen it.
 */
function shown<T extends { url: string }>(form: FormData, id: number, pages: T[]): T[] {
	const seen = new Set(form.getAll('page'));
	return pages.filter((page) => seen.has(`${id} ${page.url}`));
}

/** Approves every band that looks right now, of those the person saw looking right. */
export async function approveAll(env: Env, userId: string, form: FormData): Promise<number> {
	const seen = new Set(form.getAll('seen'));
	const research = await researchJobs(env);
	const others = [...research.values()];
	const sources = await allSources(env);
	const statements = (await watched(env, userId)).flatMap((band) => {
		const job = research.get(band.id)?.job;
		if (!job || !seen.has(`${band.id}:${job}`)) return [];
		const review = reviewOf(band, research.get(band.id), others, sources.get(band.id) ?? []);
		if (review.status !== 'Looks right') return [];
		return [decide(env, band.id, job, shown(form, band.id, review.approvable), 1, true)];
	});
	if (!statements.length) return 0;
	return (await env.DB.batch(statements)).filter((done) => done.meta.changes).length;
}

export type Said =
	| 'approved'
	| 'removed'
	| 'searching'
	| 'wrong'
	| 'opened'
	| 'unopened'
	| 'watched'
	| 'refused'
	| 'full'
	| 'changed';

/** One button of a band's panel. Null when the person does not watch the band. */
export async function changeSources(env: Env, userId: string, form: FormData): Promise<Said | null> {
	const id = Number(form.get('id'));
	const band = (await watched(env, userId)).find((watchedBand) => watchedBand.id === id);
	if (!band) return null;
	const action = form.get('do');
	if (action === 'add') return addSource(env, userId, id, String(form.get('url') ?? '').trim());

	const research = (await researchJobs(env)).get(id);
	const job = Number(form.get('job'));
	const sources = (await allSources(env)).get(id) ?? [];
	const { suggestions, approvable } = reviewOf(band, research, [], sources);
	/** Why an approval wrote nothing. */
	const refusal = async (pages: { url: string }[]) => ((await hasRoom(env, id, pages)) ? 'changed' : 'full');

	if (action === 'approve-page' || action === 'remove-page') {
		const approved = action === 'approve-page' ? 1 : 0;
		const url = String(form.get('url'));
		const known = sources.some((source) => source.url === url);
		const statement = known
			? env.DB.prepare(
					`UPDATE sources SET approved = ?2, waiting = 0
					WHERE artist_id = ?1 AND url = ?3 ->> '$[0].url' AND (?2 = 0 OR ${room('?3')})`,
				).bind(id, approved, JSON.stringify([{ url }]))
			: decide(env, id, job, suggestions.filter((page) => page.url === url), approved);
		const { meta } = await statement.run();
		if (meta.changes) return approved ? 'approved' : 'removed';
		return approved ? refusal([{ url }]) : 'changed';
	}
	if (action === 'approve') {
		const pages = shown(form, id, approvable);
		const { meta } = await decide(env, id, job, pages, 1).run();
		return meta.changes ? 'approved' : refusal(pages);
	}
	if (research && research.state !== 'waiting') {
		if (action === 'search-again') return searchAgain(env, id, job);
		if (action === 'not-this-band') return notThisBand(env, id, job, research, sources);
	}
	return 'changed';
}

/**
 * "Search again": a new research job with the same input, so nothing is removed and nothing more is
 * called wrong. The job it follows is marked, so that "Not this band" can still tell that nobody
 * has turned its pages down. Once: after it, the job that was seen is not the latest.
 */
async function searchAgain(env: Env, id: number, job: number): Promise<Said> {
	// The new job comes last: from then on, the condition of these statements is false.
	const done = await env.DB.batch([
		env.DB.prepare(`UPDATE jobs SET input = json_set(input, '$.searched_again', 1) WHERE id = ?2 AND ${LATEST}`).bind(id, job),
		env.DB.prepare(
			`INSERT INTO jobs (type, input)
			SELECT type, json_remove(input, '$.searched_again') FROM jobs WHERE id = ?2 AND ${LATEST}`,
		).bind(id, job),
	]);
	return done[1].meta.changes ? 'searching' : 'changed';
}

/**
 * "Not this band": the pages of every search since the last time are removed, those the person added
 * or approved again after an earlier "Not this band" stay, and a new research job says what was
 * wrong. All or nothing, and once: after it, the job that was seen is not the latest.
 */
async function notThisBand(env: Env, id: number, job: number, research: Research, sources: Source[]): Promise<Said> {
	const input = JSON.parse(research.input) as { rejected?: { musicbrainz_ids: string[]; pages: string[] } };
	const { results } = await env.DB.prepare(
		`SELECT input ->> 'searched_again' AS again, result FROM jobs
		WHERE type = 'research' AND input ->> 'artist_id' = ? AND id < ? ORDER BY id`,
	)
		.bind(id, job)
		.all<{ again: number | null; result: string | null }>();
	const before = results.map((row) => ({ again: row.again, result: row.result ? (JSON.parse(row.result) as Result) : null }));
	const searches = [...before.filter((search) => search.again).map((search) => search.result), research.result];
	const suggested = searches.flatMap(pagesOf);
	const wrong = new Set(suggested.map((page) => page.url));
	const earlier = new Set(before.filter((search) => !search.again).flatMap((search) => pagesOf(search.result).map((page) => page.url)));
	// The person's own choice: a pasted link, or a page approved again after "Not this band" had
	// removed it. It stays that when a later search suggests the page too.
	const own = (source: Source) => source.added_by !== null || earlier.has(source.url);
	const kept = new Set(sources.filter((source) => counts(source) && own(source)).map((source) => source.url));
	const pages = [
		...(input.rejected?.pages ?? []),
		...wrong,
		...sources.filter((source) => !counts(source)).map((source) => source.url),
	];
	const mbids = searches.flatMap((result) => (result?.outcome === 'found' && result.mbid ? [result.mbid] : []));
	const rejected = {
		musicbrainz_ids: [...new Set([...(input.rejected?.musicbrainz_ids ?? []), ...mbids])],
		pages: [...new Set(pages)].filter((url) => !kept.has(url)),
	};
	// The new job comes last: from then on, the condition of these statements is false.
	const done = await env.DB.batch([
		env.DB.prepare(
			`UPDATE sources SET approved = 0
			WHERE artist_id = ?1 AND added_by IS NULL AND url IN (SELECT value FROM json_each(?3)) AND ${LATEST}`,
		).bind(id, job, JSON.stringify([...wrong].filter((url) => !kept.has(url)))),
		decide(env, id, job, suggested, 0),
		env.DB.prepare(
			`UPDATE jobs SET input = json_remove(input, '$.searched_again')
			WHERE type = 'research' AND input ->> 'artist_id' = ?1 AND ${LATEST}`,
		).bind(id, job),
		env.DB.prepare(`INSERT INTO jobs (type, input) SELECT type, ?3 FROM jobs WHERE id = ?2 AND ${LATEST}`).bind(
			id,
			job,
			JSON.stringify({ ...input, rejected }),
		),
	]);
	return done[3].meta.changes ? 'wrong' : 'changed';
}

/**
 * A pasted link waits in the band's list until it is approved, whether or not it opens. One that is
 * approved already stays so, and one that was removed waits again.
 */
async function addSource(env: Env, userId: string, id: number, typed: string): Promise<Said> {
	const url = typed.length <= MAX_TYPED ? publicUrl(typed) : null;
	if (!url) return 'refused';
	// Nothing is fetched for a band that has no room.
	if (!(await hasRoom(env, id, [{ url }]))) return 'full';
	const opened = await openPage(url);
	if (opened === 'refused') return 'refused';
	const row = await env.DB.prepare(
		`INSERT INTO sources (artist_id, url, kind, added_by, approved, waiting, reachable)
		SELECT ?1, value ->> 'url', 'added', ?2, 0, 1, ?4 FROM json_each(?3) WHERE ${room('?3')}
		ON CONFLICT (artist_id, url) DO UPDATE SET added_by = excluded.added_by, waiting = 1 - approved, reachable = excluded.reachable
		RETURNING approved`,
	)
		.bind(id, userId, JSON.stringify([{ url }]), Number(opened === 'opened'))
		.first<{ approved: number }>();
	if (!row) return 'full';
	return row.approved ? 'watched' : opened;
}
