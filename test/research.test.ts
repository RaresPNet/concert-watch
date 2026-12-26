import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { watch } from '../src/bands';
import app from '../src/index';
import { finishJob, JOB_MS, nextJob } from '../src/jobs';
import { hash } from '../src/session';
import { testDatabase } from './database';

// Invented bands, pages and IDs. Nothing here reaches Claude or the web.
const COOKIE = 'invented-session';
let env: Env;
let dispose: () => Promise<void>;
let now: number;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB } as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	now = 1_800_000_000_000;
	vi.spyOn(Date, 'now').mockImplementation(() => now);
	for (const table of ['jobs', 'artists', 'watches', 'sessions']) await env.DB.prepare(`DELETE FROM ${table}`).run();
	await env.DB.prepare("INSERT OR IGNORE INTO people VALUES ('Rareș', 'listener')").run();
	await env.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash(COOKIE), 'listener', now + 1e10).run();
});

/** Ticks bands on the choose screen. */
async function pick(...bands: [id: string, name: string, volume?: number][]) {
	const form = new FormData();
	for (const [id, name, volume = 50] of bands) {
		form.append('pick', id);
		for (const [key, value] of [['name', name], ['volume', volume], ['was', volume]]) form.set(`${key}:${id}`, String(value));
	}
	await watch(env, 'listener', form);
}

const jobs = async () =>
	(await env.DB.prepare("SELECT input FROM jobs WHERE type = 'research' ORDER BY id").all<{ input: string }>()).results.map(
		(row) => JSON.parse(row.input) as Record<string, unknown>,
	);
const tick = () => app.scheduled({} as ScheduledController, env);
const bandsPage = async () =>
	(await app.fetch(new Request('https://raresp.net/concerts/bands', { headers: { cookie: `session=${COOKIE}` } }), env)).text();
/** The part of the Bands page that belongs to one band. */
const row = async (name: string) => (await bandsPage()).split('<li ').find((part) => part.includes(`>${name}</span>`))!;

const official = { kind: 'official_site', url: 'https://quietcircuit.example.com/', reason: 'Linked from two databases.' };
const found = {
	outcome: 'found',
	summary: 'Invented synth trio from Cluj.',
	mbid: '11111111-2222-4333-8444-555555555555',
	ticketmaster_id: 'K8vZ9171abc',
	similar_names: false,
	sources_disagree: false,
	pages: [official, { kind: 'tour_page', url: 'https://quietcircuit.example.com/tour', reason: 'Lists the dates.' }],
	identity_sources: [
		{ url: 'https://musicdb.example.org/artist/1', links_to_spotify: true },
		{ url: 'https://encyclopedia.example.net/wiki/Quiet_Circuit', links_to_spotify: false },
	],
};

/** Takes the next job and answers it. Null when the result is saved. */
async function answer(result: object) {
	const job = (await nextJob(env))!;
	return finishJob(env, job.job_id, result);
}

describe('a research job', () => {
	it('is created once for each band, loudest first, when watching starts', async () => {
		await pick(['id1', 'Quiet Circuit', 40], ['id2', 'Soft Relay', 90]);
		await pick(['id1', 'Quiet Circuit'], ['id2', 'Soft Relay']);
		await tick();
		expect(await jobs()).toEqual([
			expect.objectContaining({ name: 'Soft Relay', spotify_id: 'id2' }),
			expect.objectContaining({
				name: 'Quiet Circuit',
				spotify_url: 'https://open.spotify.com/artist/id1',
				musicbrainz_lookup:
					'https://musicbrainz.org/ws/2/url?inc=artist-rels&fmt=json&resource=https://open.spotify.com/artist/id1',
			}),
		]);
	});

	it('is created by the next run for a band that was watched before research existed', async () => {
		await env.DB.batch([
			env.DB.prepare("INSERT INTO artists (id, spotify_id, name) VALUES (7, 'old1', 'Night Atlas')"),
			env.DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES ('listener', 7, 50, 0)"),
		]);
		expect(await row('Night Atlas')).toContain('Researching');
		await tick();
		await tick();
		expect(await jobs()).toEqual([expect.objectContaining({ artist_id: 7, name: 'Night Atlas' })]);
	});

	// The byron test: names that differ by little are different artists.
	it('is its own for each of two bands with similar names', async () => {
		await pick(['id1', 'byron', 90], ['id2', 'Byro', 40]);
		expect((await jobs()).map((input) => input.spotify_id)).toEqual(['id1', 'id2']);
		expect(await answer(found)).toBeNull();
		expect(await row('byron')).toContain('quietcircuit.example.com');
		expect(await row('Byro')).toContain('Researching');
		expect(await row('Byro')).not.toContain('quietcircuit.example.com');
	});

	it('tells Claude which artist is meant, and nothing about this repository', async () => {
		await pick(['id1', 'byron']);
		const job = (await nextJob(env))!;
		expect(job.instructions).toMatch(/spotify_url/);
		expect(job.instructions).toMatch(/never guess/i);
		expect(job.instructions).toMatch(/503.*wait.*try again/i);
		expect(job.instructions).toMatch(/do not start summary with the artist's name/i);
		expect(JSON.stringify(job.result_format)).toContain('Do not start it with the name.');
		expect(JSON.stringify(job)).not.toMatch(/DESIGN|AGENTS|\.md\b|section \d|src\//);
		expect(job.result_format).toHaveProperty('oneOf');
	});
});

describe('a research result', () => {
	beforeEach(() => pick(['id1', 'Quiet Circuit']));

	it.each(['nothing_found', 'could_not_complete'])('may say %s', async (outcome) => {
		expect(await answer({ outcome, note: 'The search pages did not load.' })).toBeNull();
		const shown = await row('Quiet Circuit');
		expect(shown).toContain('Needs a look');
		expect(shown).toContain(outcome === 'nothing_found' ? 'No sources were found.' : 'The research could not be completed.');
		expect(shown).toContain('The search pages did not load.');
	});

	it.each([
		['a script address', { pages: [{ ...official, url: 'javascript:alert(1)' }] }],
		['a data address', { pages: [{ ...official, url: 'data:text/html,x' }] }],
		['an address with a password', { pages: [{ ...official, url: 'https://a:b@example.com/' }] }],
		['a local address', { identity_sources: [{ url: 'http://127.0.0.1/', links_to_spotify: true }] }],
		['no pages', { pages: [] }],
		['an approval of its own', { approved: true }],
		['an MBID that is a name', { mbid: 'quiet circuit' }],
		['a very long reason', { pages: [{ ...official, reason: 'x'.repeat(301) }] }],
		['nothing found but with pages', { outcome: 'nothing_found', note: 'x' }],
		['no word on similar names', { similar_names: undefined }],
	])('is refused with %s', async (_what, change) => {
		expect(await answer({ ...found, ...change })).toEqual(expect.any(String));
		expect(await row('Quiet Circuit')).toContain('Researching');
	});

	it('that never comes leaves the band needing a look, not researching for ever', async () => {
		for (let attempt = 0; attempt < 3; attempt++) {
			await nextJob(env);
			expect(await row('Quiet Circuit')).toContain('Researching');
			now += JOB_MS;
		}
		const shown = await row('Quiet Circuit');
		expect(shown).toContain('Needs a look');
		expect(shown).toContain('The research did not finish.');
	});

	it('is shown as plain text, with links that code builds or has checked', async () => {
		await answer({ ...found, summary: '<img src=x onerror=alert(1)>', pages: [{ ...official, reason: '<b>"bold"</b>' }] });
		const shown = await row('Quiet Circuit');
		expect(shown).not.toMatch(/<img|<b>/);
		expect(shown).toContain('&lt;img src=x onerror=alert(1)&gt;');
		expect(shown).toContain('href="https://quietcircuit.example.com/"');
		expect(shown).toContain('href="https://musicbrainz.org/artist/11111111-2222-4333-8444-555555555555"');
		expect(shown).toContain('href="https://open.spotify.com/artist/id1"');
		expect(shown).toContain('K8vZ9171abc');
		expect(shown).toContain('rel="noopener noreferrer"');
	});

	it.each(['nothing_found', 'could_not_complete'])('shows the note of %s as plain text', async (outcome) => {
		expect(await answer({ outcome, note: '<img src=x onerror=alert(1)> "quoted"' })).toBeNull();
		const shown = await row('Quiet Circuit');
		expect(shown).not.toContain('<img src=x');
		expect(shown).toContain('&lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot;');
	});

	it.each(['https://группа.рф/', 'https://xn--80afe0be6a.xn--p1ai/'])('may give an address with a non-Latin ending: %s', async (url) => {
		expect(await answer({ ...found, pages: [{ ...official, url }] })).toBeNull();
		expect(await row('Quiet Circuit')).toContain(`href="${new URL(url).href}"`);
	});

	it.each([
		['Quiet Circuit, the synth trio from Cluj.', 'The synth trio from Cluj.'],
		['Quiet Circuit: synth trio.', 'Synth trio.'],
		['Quiet Circuit - synth trio.', 'Synth trio.'],
		['Quiet Circuit – synth trio.', 'Synth trio.'],
		['Quiet Circuit—synth trio.', 'Synth trio.'],
		['Quiet Circuit is a synth trio.', 'A synth trio.'],
		['QUIÉT circuit, synth trio.', 'Synth trio.'],
		['Quie\u0301t Circuit, synth trio.', 'Synth trio.'],
		['Synth trio from Cluj.', 'Synth trio from Cluj.'],
		['Quiet Circuits, a synth trio.', 'Quiet Circuits, a synth trio.'],
		['Quiet Circuit Trio is from Cluj.', 'Quiet Circuit Trio is from Cluj.'],
		['Quiet Circuit-like synth trio.', 'Quiet Circuit-like synth trio.'],
		['Quiet Circuit.', 'Quiet Circuit.'],
		['Quiet Circuit, ', 'Quiet Circuit, '],
		['Quiet Circuit, <b>loud</b>', '&lt;b&gt;loud&lt;/b&gt;'],
	])('is shown without the name in front: %s', async (summary, shown) => {
		await answer({ ...found, summary });
		const html = await row('Quiet Circuit');
		expect(html).toContain(`<p>${shown}</p>`);
	});

	it('looks right when independent sources agree', async () => {
		await answer(found);
		expect(await row('Quiet Circuit')).toContain('Looks right');
	});

	const [database, encyclopedia] = found.identity_sources;
	it.each([
		['similar names', { similar_names: true }, 'Other artists have a similar name.'],
		['sources that disagree', { sources_disagree: true }, 'The sources disagree.'],
		['no official site', { pages: [found.pages[1]] }, 'No official site was found.'],
		['no MusicBrainz ID', { mbid: undefined }, 'No MusicBrainz ID was found.'],
		['one source', { identity_sources: [database] }, 'Fewer than two independent sources'],
		[
			'two pages of one site',
			{ identity_sources: [database, { ...encyclopedia, url: 'https://www.example.org/other' }] },
			'Fewer than two independent sources',
		],
		[
			'the official site as its own witness',
			{ identity_sources: [database, { ...encyclopedia, url: 'https://shop.example.com/' }] },
			'Fewer than two independent sources',
		],
		[
			'nothing that ties it to the Spotify artist',
			{ identity_sources: [{ ...database, links_to_spotify: false }, encyclopedia] },
			'No source ties it to this Spotify artist.',
		],
	])('needs a look with %s', async (_what, change, why) => {
		await answer({ ...found, ...change });
		const shown = await row('Quiet Circuit');
		expect(shown).toContain('Needs a look');
		expect(shown).toContain(why);
	});

	it.each([
		['MusicBrainz ID', { pages: [{ ...official, url: 'https://other.example.com/' }] }],
		['official site', { mbid: '99999999-2222-4333-8444-555555555555', pages: [{ ...official, url: 'https://www.quietcircuit.example.com' }] }],
		['official site', { mbid: '99999999-2222-4333-8444-555555555555', pages: [{ ...official, url: 'https://quietcircuit.example.com/?lang=en' }] }],
	])('needs a look when another artist was given the same %s', async (what, change) => {
		await pick(['id2', 'Quiet Circus']);
		await answer(found);
		await answer({ ...found, ...change });
		expect(await row('Quiet Circuit')).toContain(`Quiet Circus was given the same ${what}.`);
		expect(await row('Quiet Circus')).toContain(`Quiet Circuit was given the same ${what}.`);
		expect(await bandsPage()).not.toContain('Looks right');
	});

	it('needs a look when another watched artist has the same name', async () => {
		await pick(['id2', 'quiét circuit']);
		await answer(found);
		expect(await row('Quiet Circuit')).toContain('Another band here has the same name.');
	});

	it('does not count a band that nobody watches as one with the same name', async () => {
		await pick(['id2', 'quiét circuit']);
		await answer(found);
		await env.DB.prepare("DELETE FROM watches WHERE artist_id = (SELECT id FROM artists WHERE spotify_id = 'id2')").run();
		expect(await row('Quiet Circuit')).not.toContain('Another band here has the same name.');
		expect(await row('Quiet Circuit')).toContain('Looks right');
	});

	it('changes nothing about the artist, so nothing can use it unapproved', async () => {
		await answer(found);
		expect(await env.DB.prepare('SELECT * FROM artists').first()).toEqual({ id: expect.any(Number), spotify_id: 'id1', name: 'Quiet Circuit', photo: null, photo_after: 0,
			square: null, header: null, header_after: 0, use_square: 0, focus_x: 0.5, focus_y: 0.35, make_after: 0 });
	});
});

it('finds the research job of a band by an index, since it is asked every minute', async () => {
	const { results } = await env.DB.prepare(
		"EXPLAIN QUERY PLAN SELECT 1 FROM artists WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = artists.id)",
	).all<{ detail: string }>();
	expect(results.map((step) => step.detail).join()).toContain('jobs_research');
});
