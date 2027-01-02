// What a person decides about the pages of a band. Only a page approved here is ever read for
// concerts: `approvedPages` is the one way to get those. A pasted link waits for that approval:
// `waiting` marks it, and the table does not let a page be both.

import { watched, type Band } from './bands';
import { researchJobs, type Find, type Research } from './jobs';
import { doubts, pagesOf, type Found, type Input, type Known, type Researched, type Result } from './research';
import { openPage, publicUrl } from './web';

export type Source = {
	id: number;
	artist_id: number;
	url: string;
	/** A kind of suggestion, or `added` for a pasted link. */
	kind: Found['pages'][number]['kind'] | 'added';
	added_by: string | null;
	approved: number;
	waiting: number;
	reachable: number | null;
	/** The newest search with pages that the person saw when approving it. */
	seen: number;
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

export type ApprovedPage = { source_id: number; artist_id: number; name: string; url: string; kind: Source['kind'] };

/** The pages that may be read for concerts: approved ones, of bands that someone watches. */
export async function approvedPages(env: Env): Promise<ApprovedPage[]> {
	const { results } = await env.DB.prepare(
		`SELECT id AS source_id, artist_id, url, kind, (SELECT name FROM artists WHERE artists.id = artist_id) AS name FROM sources
		WHERE approved = 1 AND artist_id IN (SELECT artist_id FROM watches) ORDER BY id`,
	).all<ApprovedPage>();
	return results.filter(readable);
}

/** Every page that is decided or waiting, by the band it is of. */
export async function allSources(env: Env): Promise<Map<number, Source[]>> {
	const { results } = await env.DB.prepare('SELECT * FROM sources ORDER BY id').all<Source>();
	return Map.groupBy(results, (source) => source.artist_id);
}

/**
 * The searches that still say who a band is, newest first: those with a page that nobody removed.
 * "Not this band" removes them all, so after it only a page that was approved or pasted again counts.
 */
function identity({ finds, wrong }: Research, sources: Source[]): Find[] {
	const kept = new Map(sources.map((source) => [source.url, counts(source)]));
	return [...finds, ...wrong].filter((search) => pagesOf(search).some((page) => kept.get(page.url) ?? true));
}

/** Every researched band, to compare one with the others. */
export const identities = (research: Map<number, Research>, sources: Map<number, Source[]>): Researched[] =>
	[...research.values()].map((one) => ({ id: one.id, name: one.name, watched: !!one.watched, searches: identity(one, sources.get(one.id) ?? []) }));

/**
 * Where the review of one band stands. The screen and "Approve all" both ask this, so they cannot
 * disagree about what looks right.
 */
export function reviewOf(band: Band, research: Research | undefined, others: Researched[], sources: Source[]) {
	const finds = research?.finds ?? [];
	const searches = research ? identity(research, sources) : [];
	// The newest search says who the band is, unless a person removed every page it gave.
	const latest = finds.find((search) => searches.includes(search)) ?? finds.at(0);
	// The newest search that gave a page says what is known about it.
	const known = new Map<string, Known>();
	for (const result of finds) {
		for (const page of pagesOf(result)) {
			known.set(page.url, { ...(known.get(page.url) ?? { ...page, earlier: result !== latest }), job: result.job });
		}
	}
	const decided = new Set(sources.map((source) => source.url));
	const suggestions = [...known.values()].filter((page) => !decided.has(page.url));
	const unusable = finds.flatMap((result) => result.pages.map((page) => page.url)).filter((url) => !publicUrl(url));
	const approved = sources.filter((source) => source.approved && readable(source));
	const pasted = sources.filter((source) => source.waiting && readable(source));
	unusable.push(...sources.filter((source) => counts(source) && !readable(source)).map((source) => source.url));
	const searching = !research || research.state === 'waiting';
	// What one press adds: never a page that Claude could not open, unless a person pasted it.
	const openable = suggestions.filter((page) => !page.could_not_open);
	const approvable = [...openable, ...pasted];
	// Not one that is left with only suggestions that the newest search gave too.
	const beside = new Set([...sources.filter(counts), ...suggestions.filter((page) => page.earlier)].map((page) => page.url));
	const earlier = searches.filter((search) => search !== latest && pagesOf(search).some((page) => beside.has(page.url)));
	// Of a watched band, only pages that wait for a decision can be doubtful, also when they were pasted.
	const waiting = [...suggestions, ...pasted.flatMap((source) => known.get(source.url) ?? [])];
	const doubtful = approved.length ? waiting : [...(latest?.pages ?? []), ...suggestions];
	const reasons = latest && doubtful.length ? doubts(band, latest, doubtful, earlier, others) : [];
	// Also of a newer search than the one that says who the band is: it gave no page that can be used.
	const since = latest ? finds.slice(0, finds.indexOf(latest) + 1) : [];
	const lost = since.some((search) => search.pages.some((page) => page.kind === 'official_site' && !publicUrl(page.url)));
	if (lost && doubtful.length) reasons.push('The suggested official site cannot be used.');
	if (latest && !reasons.length && !approvable.length && !approved.length) reasons.push('No page is left to approve.');
	// What a person left undecided when approving another page is not new.
	const seen = Math.max(0, ...sources.map((source) => source.seen));
	const fresh = suggestions.some((page) => page.job > seen);
	const count = sources.filter(counts).length;
	const over = count + openable.length > MAX_PAGES;
	const status = approved.length
		? !pasted.length && !fresh
			? 'No dates yet'
			: reasons.length
				? 'Needs a look'
				: fresh
					? 'New page to approve'
					: 'Link to approve'
		: searching
			? 'Researching'
			: latest && !reasons.length && !over
				? 'Looks right'
				: 'Needs a look';
	return {
		status,
		/** It waits for a person: nothing of it is watched yet, or a pasted link or a new page is not approved. */
		waiting: !approved.length || pasted.length > 0 || fresh,
		/** The search that says who the band is, and the newest one with pages. */
		latest,
		newest: finds.at(0)?.job ?? 0,
		searching,
		approved,
		pasted,
		removed: sources.filter((source) => !counts(source)),
		suggestions,
		/** What "Approve" approves. */
		approvable,
		/** The band has as many pages as it can have. */
		full: count >= MAX_PAGES,
		/** "Approve" would pass that. */
		over,
		/** What the searches said about a page, also about a decided one. */
		known,
		unusable: [...new Set(unusable)],
		reasons,
	};
}

// ?1 is the band and ?2 the research job that the person saw: true while that is still the latest.
const LATEST = `(SELECT max(id) FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = ?1) = ?2`;

/**
 * Writes a decision on pages that the list of one research job showed. Nothing is written if it is
 * not the latest. A page that was decided before stays as it is, and a waiting one can be approved.
 * Approving writes all the pages or, when they do not fit, none. `seen` is the newest search with
 * pages that the person saw then.
 */
function decide(env: Env, id: number, job: number, pages: object[], approved: 0 | 1, seen = 0, onlyFirst = false): D1PreparedStatement {
	const fits = approved ? `AND ${room('?3')}` : '';
	const first = onlyFirst ? 'AND NOT EXISTS (SELECT 1 FROM sources WHERE artist_id = ?1 AND approved = 1)' : '';
	return env.DB.prepare(
		`INSERT INTO sources (artist_id, url, kind, approved, seen)
		SELECT ?1, value ->> 'url', value ->> 'kind', ${approved}, ?4 FROM json_each(?3) WHERE ${LATEST} ${fits} ${first}
		ON CONFLICT (artist_id, url) DO UPDATE SET approved = 1, waiting = 0, seen = ?4 WHERE excluded.approved = 1 AND waiting = 1`,
	).bind(id, job, JSON.stringify(pages), seen);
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
	const sources = await allSources(env);
	const others = identities(research, sources);
	const statements = (await watched(env, userId)).flatMap((band) => {
		const job = research.get(band.id)?.job;
		if (!job || !seen.has(`${band.id}:${job}`)) return [];
		const review = reviewOf(band, research.get(band.id), others, sources.get(band.id) ?? []);
		if (review.status !== 'Looks right') return [];
		return [decide(env, band.id, job, shown(form, band.id, review.approvable), 1, review.newest, true)];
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
	const seen = Number(form.get('newest')) || 0;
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
					`UPDATE sources SET approved = ?2, waiting = 0, seen = CASE ?2 WHEN 1 THEN ?4 ELSE seen END
					WHERE artist_id = ?1 AND url = ?3 ->> '$[0].url' AND (?2 = 0 OR ${room('?3')})`,
				).bind(id, approved, JSON.stringify([{ url }]), seen)
			: decide(env, id, job, suggestions.filter((page) => page.url === url), approved, seen);
		const { meta } = await statement.run();
		if (meta.changes) return approved ? 'approved' : 'removed';
		return approved ? refusal([{ url }]) : 'changed';
	}
	if (action === 'approve') {
		const pages = shown(form, id, approvable);
		const { meta } = await decide(env, id, job, pages, 1, seen).run();
		return meta.changes ? 'approved' : refusal(pages);
	}
	if (research && research.state !== 'waiting') {
		if (action === 'search-again') return searchAgain(env, id, job, research);
		if (action === 'not-this-band') return notThisBand(env, id, job, research, sources);
	}
	return 'changed';
}

/** The input of the next search, with every suggested address so far that cannot be used. */
function nextInput({ input, finds, wrong }: Research): Input {
	const before = JSON.parse(input) as Input;
	const suggested = [...finds, ...wrong].flatMap((search) => search.pages.map((page) => page.url));
	const unusable = [...new Set([...(before.unusable ?? []), ...suggested.filter((url) => !publicUrl(url))])];
	return unusable.length ? { ...before, unusable } : before;
}

/**
 * "Search again": a new research job with the same input, but for the addresses that cannot be used,
 * so nothing is removed and nothing more is called wrong. Once: after it, the job that was seen is
 * not the latest.
 */
async function searchAgain(env: Env, id: number, job: number, research: Research): Promise<Said> {
	const { meta } = await env.DB.prepare(`INSERT INTO jobs (type, input) SELECT type, ?3 FROM jobs WHERE id = ?2 AND ${LATEST}`)
		.bind(id, job, JSON.stringify(nextInput(research)))
		.run();
	return meta.changes ? 'searching' : 'changed';
}

/**
 * "Not this band": the pages of every search are removed, and a new research job says what was
 * wrong. Pages that a person added stay, and so do those approved again after "Not this band" had
 * turned them down. All or nothing, and once: after it, the job that was seen is not the latest.
 */
async function notThisBand(env: Env, id: number, job: number, research: Research, sources: Source[]): Promise<Said> {
	const input = nextInput(research);
	const { results } = await env.DB.prepare(
		`SELECT input, result FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = ? ORDER BY id`,
	)
		.bind(id)
		.all<{ input: string; result: string | null }>();
	const searches = results.flatMap((row) => (row.result ? [JSON.parse(row.result) as Result] : []));
	const suggested = searches.flatMap(pagesOf);
	const wrong = new Set(suggested.map((page) => page.url));
	// "Not this band" lists every page it removes in the input of the job it adds.
	const turnedDown = new Set(results.flatMap((row) => (JSON.parse(row.input) as Input).rejected?.pages ?? []));
	const own = (source: Source) => source.added_by !== null || turnedDown.has(source.url);
	const kept = new Set(sources.filter((source) => counts(source) && own(source)).map((source) => source.url));
	const pages = [
		...(input.rejected?.pages ?? []),
		...wrong,
		...sources.filter((source) => !counts(source)).map((source) => source.url),
	];
	const mbids = searches.flatMap((result) => (result.outcome === 'found' && result.mbid ? [result.mbid] : []));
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
		env.DB.prepare(`INSERT INTO jobs (type, input) SELECT type, ?3 FROM jobs WHERE id = ?2 AND ${LATEST}`).bind(
			id,
			job,
			JSON.stringify({ ...input, rejected }),
		),
	]);
	return done[2].meta.changes ? 'wrong' : 'changed';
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
