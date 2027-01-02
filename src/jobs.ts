// The work queued for Claude: what each kind of job asks for, how one is handed out and taken back,
// and when the Claude task is started. A job is added by inserting a row; the next minute's run sees it.

import * as z from 'zod';
import * as reading from './reading';
import * as research from './research';

/** Once, and at most two retries. */
export const MAX_ATTEMPTS = 3;
export const JOB_MS = 15 * 60 * 1000;
/** A start that nothing followed is sent again after this long. */
const START_AGAIN_MS = 24 * 60 * 60 * 1000;
/** This long after the last job was taken or finished, with none held, a run has ended. */
const RUN_ENDED_MS = 2 * 60 * 1000;

type Input = Record<string, unknown>;

type Kind = {
	/** What Claude reads. It never mentions this repository. */
	instructions: string;
	result: z.ZodType;
	/** Why a result of the right shape is still not saved, or null to save it. */
	refuse: (input: Input, result: unknown) => string | null;
	/** What the app adds to a saved result by its own checks, or null to leave it as it is. */
	check?: (input: Input, result: unknown) => Promise<unknown>;
	/** What a result changes elsewhere. It is saved together with the result, or neither is. */
	save?: (env: Env, input: Input, result: unknown) => D1PreparedStatement[];
};

function kind<T>(
	instructions: string,
	result: z.ZodType<T>,
	refuse: (input: Input, result: T) => string | null,
	check?: (input: Input, result: T) => Promise<unknown>,
): Kind {
	return { instructions, result, refuse: refuse as Kind['refuse'], check: check as Kind['check'] };
}

const KINDS: Record<string, Kind> = {
	read_page: {
		...kind(reading.INSTRUCTIONS, reading.RESULT, () => null),
		save: (env, input, result) => reading.saveResult(env, input as reading.Input, result as reading.Result),
	},
	research: kind(research.INSTRUCTIONS, research.RESULT, research.refuse, research.lookAtUnopened),
	test: kind(
		'This job only checks that jobs get through. Send back the word from the input, unchanged, as "word".',
		z.strictObject({ word: z.string() }),
		(input, { word }) => (word === input.word ? null : 'The word is not the one in the input.'),
	),
};

/**
 * A job that can be handed out. ?1 is the time now. A kind that is not above, such as a typo in a
 * job added by hand, never is: it would use up its tries and stop the run that met it.
 */
const WAITING = `finished_at IS NULL AND attempts < ${MAX_ATTEMPTS} AND (expires_at IS NULL OR expires_at <= ?1)
	AND type IN (${Object.keys(KINDS).map((type) => `'${type}'`)})`;

/**
 * Creates the research job of each watched band that has none, loudest first. One statement, so
 * that a band gets one job however often this runs.
 */
export function queueResearch(env: Env): D1PreparedStatement {
	const spotify = "'https://open.spotify.com/artist/' || spotify_id";
	return env.DB.prepare(
		`INSERT INTO jobs (type, input)
		SELECT 'research', json_object('artist_id', id, 'name', name, 'spotify_id', spotify_id, 'spotify_url', ${spotify},
			'musicbrainz_lookup', 'https://musicbrainz.org/ws/2/url?inc=artist-rels&fmt=json&resource=' || ${spotify})
		FROM artists JOIN (SELECT artist_id, max(volume) AS volume FROM watches GROUP BY artist_id) ON artist_id = id
		WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = artists.id)
		ORDER BY volume DESC, id`,
	);
}

/** What one search found, with its job. */
export type Find = research.Found & { job: number };

/**
 * How far the research of one band has come. `failed` is a job that will not be handed out again.
 * `finds` leaves out what "Not this band" turned down, which is in `wrong`.
 */
export type Research = {
	id: number;
	name: string;
	job: number;
	input: string;
	/** The part of the input that says what was wrong, as text. */
	rejected: string | null;
	state: 'waiting' | 'done' | 'failed';
	/** Whether anyone watches the band. */
	watched: number;
	result: research.Result | null;
	/** Newest first, as is `wrong`. */
	finds: Find[];
	wrong: Find[];
};

/** The latest research job of each band, by the band. */
export async function researchJobs(env: Env): Promise<Map<number, Research>> {
	const { results } = await env.DB.prepare(
		`SELECT input ->> 'artist_id' AS id, input ->> 'name' AS name, id AS job, input,
			EXISTS (SELECT 1 FROM watches WHERE artist_id = input ->> 'artist_id') AS watched, input ->> 'rejected' AS rejected, result,
			CASE WHEN finished_at IS NOT NULL THEN 'done'
				WHEN attempts >= ${MAX_ATTEMPTS} AND expires_at <= ? THEN 'failed'
				ELSE 'waiting' END AS state
		FROM jobs WHERE type = 'research' ORDER BY jobs.id`,
	)
		.bind(Date.now())
		.all<Omit<Research, 'result' | 'finds' | 'wrong'> & { result: string | null }>();
	const jobs = new Map<number, Research>();
	for (const row of results) {
		const result = row.result ? (JSON.parse(row.result) as research.Result) : null;
		const last = jobs.get(row.id);
		// "Not this band" adds to what is rejected. "Search again" copies the input as it is.
		const turnedDown = row.rejected !== null && row.rejected !== last?.rejected;
		const before = last?.finds ?? [];
		const finds = turnedDown ? [] : before;
		const wrong = [...(turnedDown ? before : []), ...(last?.wrong ?? [])];
		jobs.set(row.id, { ...row, result, wrong, finds: result?.outcome === 'found' ? [{ ...result, job: row.job }, ...finds] : finds });
	}
	return jobs;
}

type Row = { id: number; type: string; input: string };

/** Hands out the oldest waiting job. One statement, so that no two callers get the same one. */
export async function nextJob(env: Env) {
	const row = await env.DB.prepare(
		`UPDATE jobs SET attempts = attempts + 1, taken_at = ?1, expires_at = ?1 + ${JOB_MS}
		WHERE id = (SELECT id FROM jobs WHERE ${WAITING} ORDER BY id LIMIT 1)
		RETURNING id, type, input`,
	)
		.bind(Date.now())
		.first<Row>();
	if (!row) return null;
	const { instructions, result } = KINDS[row.type];
	return {
		job_id: row.id,
		type: row.type,
		instructions,
		input: JSON.parse(row.input) as Input,
		result_format: z.toJSONSchema(result),
	};
}

/** How many pages the app reads for one job, in all its tries. */
export const JOB_PAGES = 10;

/** Takes one of the pages of a job that Claude holds. One statement, so that calls at once cannot take more than there are. */
export async function takePage(env: Env, id: number): Promise<'gone' | 'limit' | null> {
	const held = 'id = ?2 AND finished_at IS NULL AND expires_at > ?1';
	const now = Date.now();
	const taken = await env.DB.prepare(`UPDATE jobs SET pages = pages + 1 WHERE ${held} AND pages < ${JOB_PAGES} RETURNING id`).bind(now, id).first();
	if (taken) return null;
	return (await env.DB.prepare(`SELECT 1 FROM jobs WHERE ${held}`).bind(now, id).first()) ? 'limit' : 'gone';
}

/** Saves a result that passes the check. Returns why not otherwise, and the job stays with Claude. */
export async function finishJob(env: Env, id: number, result: unknown): Promise<string | null> {
	const gone = 'That job is not waiting for a result: it is finished, it timed out or it does not exist.';
	const open = 'id = ?2 AND finished_at IS NULL AND expires_at > ?1';
	const row = await env.DB.prepare(`SELECT id, type, input FROM jobs WHERE ${open}`).bind(Date.now(), id).first<Row>();
	if (!row) return gone;

	const { result: format, refuse, check, save } = KINDS[row.type];
	const parsed = format.safeParse(result);
	if (!parsed.success) return `The result does not have the format asked for.\n${z.prettifyError(parsed.error)}`;
	const input = JSON.parse(row.input) as Input;
	const reason = refuse(input, parsed.data);
	if (reason) return reason;

	const [saved] = await env.DB.batch([
		env.DB.prepare(`UPDATE jobs SET finished_at = ?1, result = ?3 WHERE ${open}`).bind(Date.now(), id, JSON.stringify(parsed.data)),
		...(save?.(env, input, parsed.data) ?? []),
	]);
	if (!saved.meta.changes) return gone;

	// After saving, so that a slow page cannot lose the result.
	try {
		const checked = await check?.(input, parsed.data);
		if (checked) await env.DB.prepare('UPDATE jobs SET result = ? WHERE id = ?').bind(JSON.stringify(checked), id).run();
	} catch {
		// The result is saved, so Claude is told so. Only what the check would have added is lost.
	}
	return null;
}

/**
 * Starts the Claude task when a waiting job has had no start yet: it is new, it timed out since
 * the last one, or that one is a day old. A run takes only so many jobs, so it also starts again
 * for those left over once a run has ended. A start that nothing followed is not repeated that
 * way. The start carries no job data.
 */
export async function startClaude(env: Env): Promise<void> {
	if (!env.CLAUDE_TASK_URL || !env.CLAUDE_TASK_TOKEN) return;
	const now = Date.now();
	// Marked first, so that two runs at once send one start.
	const { results } = await env.DB.prepare(
		`WITH last AS (
			SELECT max(coalesce(finished_at, taken_at)) AS active,
				max(finished_at IS NULL AND expires_at > ?1) AS held FROM jobs
		)
		UPDATE jobs SET fired_at = ?1, start_status = NULL
		WHERE ${WAITING} AND (fired_at IS NULL OR fired_at <= taken_at OR fired_at <= ?1 - ${START_AGAIN_MS}
			OR (SELECT NOT held AND active <= ?1 - ${RUN_ENDED_MS} AND jobs.fired_at <= active FROM last))
		RETURNING id`,
	)
		.bind(now)
		.all();
	if (!results.length) return;

	let status = 0;
	try {
		const response = await fetch(env.CLAUDE_TASK_URL, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${env.CLAUDE_TASK_TOKEN}`,
				'anthropic-version': '2023-06-01',
				'anthropic-beta': 'experimental-cc-routine-2026-04-01',
			},
		});
		status = response.status;
	} catch {
		// The error can name the address, which is a secret. The status says enough.
	}
	if (status !== 200) console.log(`Starting Claude failed with status ${status}`);
	await env.DB.prepare('UPDATE jobs SET start_status = ? WHERE fired_at = ?').bind(status, now).run();
}
