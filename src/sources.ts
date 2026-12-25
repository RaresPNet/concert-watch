// What a person decides about the pages of a band. Only a page approved here is ever read for
// concerts: `approvedPages` is the one way to get those.

import { watched, type Band } from './bands';
import { researchJobs, type Research } from './jobs';
import { doubts, type Found } from './research';
import { openPage, publicUrl } from './web';

export type Source = {
	artist_id: number;
	url: string;
	/** A kind of suggestion, or `added` for a pasted link. */
	kind: Found['pages'][number]['kind'] | 'added';
	added_by: string | null;
	approved: number;
	reachable: number | null;
};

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

/** Every decided page, by the band it is of. */
export async function allSources(env: Env): Promise<Map<number, Source[]>> {
	const { results } = await env.DB.prepare('SELECT * FROM sources ORDER BY id').all<Source>();
	return Map.groupBy(results, (source) => source.artist_id);
}

/**
 * Where the review of one band stands. The screen and "Approve all" both ask this, so they cannot
 * disagree about what looks right.
 */
export function reviewOf(band: Band, research: Research | undefined, others: Research[], sources: Source[]) {
	const result = research?.result?.outcome === 'found' ? research.result : null;
	const decided = new Set(sources.map((source) => source.url));
	const unusable: string[] = [];
	const pages = (result?.pages ?? []).flatMap((page) => {
		const url = publicUrl(page.url);
		if (!url) unusable.push(page.url);
		return url ? [{ ...page, url }] : [];
	});
	// An address that Claude could not open stays so, also when the result lists it a second time.
	const unopened = new Map(pages.flatMap((page) => (page.could_not_open ? [[page.url, page.could_not_open]] : [])));
	const suggestions = new Map(
		pages
			.filter((page) => !decided.has(page.url))
			.map((page) => [page.url, { ...page, could_not_open: unopened.get(page.url) }]),
	);
	const approved = sources.filter((source) => source.approved && readable(source));
	unusable.push(...sources.filter((source) => source.approved && !readable(source)).map((source) => source.url));
	const reasons = result ? doubts(band, result, others) : [];
	const searching = !research || research.state === 'waiting';
	const status = approved.length
		? 'No dates yet'
		: searching
			? 'Researching'
			: suggestions.size && !reasons.length
				? 'Looks right'
				: 'Needs a look';
	return {
		status,
		/** Nothing of this band is watched yet, so it waits for a person. */
		waiting: !approved.length,
		searching,
		approved,
		removed: sources.filter((source) => !source.approved),
		suggestions: [...suggestions.values()],
		/** What one press approves: never a page that Claude could not open. */
		approvable: [...suggestions.values()].filter((page) => !page.could_not_open),
		unopened,
		unusable,
		reasons,
	};
}

// ?1 is the band and ?2 the research job that the person saw: true while that is still the latest.
const LATEST = `(SELECT max(id) FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = ?1) = ?2`;

/** Writes a decision on suggestions of one research job. Nothing is written if it is not the latest. */
function decide(env: Env, id: number, job: number, pages: object[], approved: 0 | 1, onlyFirst = false): D1PreparedStatement {
	const first = onlyFirst ? 'AND NOT EXISTS (SELECT 1 FROM sources WHERE artist_id = ?1 AND approved = 1)' : '';
	// A page that was decided before stays as it is.
	return env.DB.prepare(
		`INSERT INTO sources (artist_id, url, kind, approved)
		SELECT ?1, value ->> 'url', value ->> 'kind', ${approved} FROM json_each(?3) WHERE ${LATEST} ${first}
		ON CONFLICT DO NOTHING`,
	).bind(id, job, JSON.stringify(pages));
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
		return review.status === 'Looks right' ? [decide(env, band.id, job, review.approvable, 1, true)] : [];
	});
	if (!statements.length) return 0;
	return (await env.DB.batch(statements)).filter((done) => done.meta.changes).length;
}

export type Said = 'approved' | 'removed' | 'searching' | 'opened' | 'unopened' | 'refused' | 'changed';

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

	if (action === 'approve-page' || action === 'remove-page') {
		const approved = action === 'approve-page' ? 1 : 0;
		const url = String(form.get('url'));
		const known = sources.some((source) => source.url === url);
		const statement = known
			? env.DB.prepare('UPDATE sources SET approved = ? WHERE artist_id = ? AND url = ?').bind(approved, id, url)
			: decide(env, id, job, suggestions.filter((page) => page.url === url), approved);
		const { meta } = await statement.run();
		return meta.changes ? (approved ? 'approved' : 'removed') : 'changed';
	}
	if (action === 'approve') {
		const { meta } = await decide(env, id, job, approvable, 1).run();
		return meta.changes ? 'approved' : 'changed';
	}
	if (action === 'search' && research && research.state !== 'waiting') return searchAgain(env, id, job, research, sources);
	return 'changed';
}

/**
 * "Not this band": the pages of the latest search are removed, those the person added or approved
 * again since an earlier search stay, and a new research job says what was wrong. All or nothing,
 * and once: after it, the job that was seen is not the latest.
 */
async function searchAgain(env: Env, id: number, job: number, research: Research, sources: Source[]): Promise<Said> {
	const input = JSON.parse(research.input) as { rejected?: { musicbrainz_ids: string[]; pages: string[] } };
	const result = research.result?.outcome === 'found' ? research.result : null;
	const suggested = (result?.pages ?? []).flatMap((page) => {
		const url = publicUrl(page.url);
		return url ? [{ ...page, url }] : [];
	});
	const latest = new Set(suggested.map((page) => page.url));
	const { results } = await env.DB.prepare(
		`SELECT value ->> 'url' AS url FROM jobs, json_each(result, '$.pages')
		WHERE jobs.type = 'research' AND input ->> 'artist_id' = ? AND jobs.id < ?`,
	)
		.bind(id, job)
		.all<{ url: string }>();
	const earlier = new Set(results.map((page) => publicUrl(page.url)));
	// The person's own choice: a pasted link, or a page approved again after an earlier search, which
	// had removed it. It stays that when the latest search suggests the page too.
	const own = (source: Source) => source.added_by || !latest.has(source.url) || earlier.has(source.url);
	const kept = new Set(sources.filter((source) => source.approved && own(source)).map((source) => source.url));
	const pages = [
		...(input.rejected?.pages ?? []),
		...latest,
		...sources.filter((source) => !source.approved).map((source) => source.url),
	];
	const rejected = {
		musicbrainz_ids: [...new Set([...(input.rejected?.musicbrainz_ids ?? []), ...(result?.mbid ? [result.mbid] : [])])],
		pages: [...new Set(pages)].filter((url) => !kept.has(url)),
	};
	// The new job comes last: from then on, the condition of these statements is false.
	const done = await env.DB.batch([
		env.DB.prepare(
			`UPDATE sources SET approved = 0
			WHERE artist_id = ?1 AND added_by IS NULL AND url IN (SELECT value FROM json_each(?3)) AND ${LATEST}`,
		).bind(id, job, JSON.stringify([...latest].filter((url) => !kept.has(url)))),
		decide(env, id, job, suggested, 0),
		env.DB.prepare(`INSERT INTO jobs (type, input) SELECT type, ?3 FROM jobs WHERE id = ?2 AND ${LATEST}`).bind(
			id,
			job,
			JSON.stringify({ ...input, rejected }),
		),
	]);
	return done[2].meta.changes ? 'searching' : 'changed';
}

/** A pasted link is the person's own choice, so it is approved whether or not it opens. */
async function addSource(env: Env, userId: string, id: number, typed: string): Promise<Said> {
	const url = typed.length <= MAX_TYPED ? publicUrl(typed) : null;
	const opened = url ? await openPage(url) : 'refused';
	if (opened === 'refused') return 'refused';
	await env.DB.prepare(
		`INSERT INTO sources (artist_id, url, kind, added_by, approved, reachable) VALUES (?, ?, 'added', ?, 1, ?)
		ON CONFLICT (artist_id, url) DO UPDATE SET added_by = excluded.added_by, approved = 1, reachable = excluded.reachable`,
	)
		.bind(id, url, userId, Number(opened === 'opened'))
		.run();
	return opened;
}
