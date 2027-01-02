import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { watch } from '../src/bands';
import app from '../src/index';
import { finishJob, JOB_MS, nextJob } from '../src/jobs';
import { hash } from '../src/session';
import { approveAll, approvedPages, MAX_PAGES } from '../src/sources';
import { PUBLIC_PATTERN, publicUrl } from '../src/web';
import { testDatabase } from './database';

// Invented bands and pages. `fetch` is faked, so nothing here reaches the web.
const COOKIE = 'invented-session';
let env: Env;
let dispose: () => Promise<void>;
let now: number;
let fetched: string[];
let web: (url: string) => Response | Promise<Response>;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB } as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	now = 1_800_000_000_000;
	vi.spyOn(Date, 'now').mockImplementation(() => now);
	// In one call: each call to the local database takes about 50 ms.
	await env.DB.batch(['jobs', 'artists', 'watches', 'sessions', 'sources'].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
	await env.DB.prepare("INSERT OR IGNORE INTO people VALUES ('Rareș', 'listener')").run();
	await env.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash(COOKIE), 'listener', now + 1e10).run();
	fetched = [];
	web = () => new Response('<p>Invented page</p>', { headers: { 'content-type': 'text/html' } });
	vi.stubGlobal('fetch', async (url: string) => {
		fetched.push(url);
		return web(url);
	});
});

const site = 'https://quietcircuit.example.com/';
const tour = 'https://quietcircuit.example.com/tour';
const found = (band = 'quietcircuit', mbid = '11111111-2222-4333-8444-555555555555') => ({
	outcome: 'found',
	summary: 'Invented synth trio.',
	mbid,
	similar_names: false,
	sources_disagree: false,
	pages: [
		{ kind: 'official_site', url: `https://${band}.example.com/`, reason: 'Linked from two databases.' },
		{ kind: 'tour_page', url: `https://${band}.example.com/tour`, reason: 'Lists the dates.' },
	],
	identity_sources: [
		{ url: 'https://musicdb.example.org/artist/1', links_to_spotify: true },
		{ url: 'https://encyclopedia.example.net/wiki/1', links_to_spotify: false },
	],
});

async function pick(...names: string[]) {
	const form = new FormData();
	for (const [index, name] of names.entries()) {
		form.append('pick', name);
		for (const [key, value] of [['name', name], ['volume', 90 - index], ['was', 90 - index]]) form.set(`${key}:${name}`, String(value));
	}
	await watch(env, 'listener', form);
}

/** Takes the next job and answers it. */
async function answer(result: object = found()) {
	const job = (await nextJob(env))!;
	expect(await finishJob(env, job.job_id, result)).toBeNull();
	return job;
}

const show = async (query = '') =>
	(await app.fetch(new Request(`https://raresp.net/concerts/bands${query}`, { headers: { cookie: `session=${COOKIE}` } }), env)).text();
const row = async (name: string) => (await show()).split('<li ').find((part) => part.includes(`>${name}</span>`))!;

const post = (path: string, fields: string[][], origin = 'https://raresp.net') =>
	app.fetch(
		new Request(`https://raresp.net/concerts/bands/${path}`, {
			method: 'POST',
			headers: { cookie: `session=${COOKIE}`, origin },
			body: new URLSearchParams(fields),
		}),
		env,
	);

/** The hidden fields of the first form of a band that has a button of this kind, as the page shows it now. */
async function formOf(name: string, button: string, url?: string) {
	const forms = (await row(name)).match(/<form[\s\S]*?<\/form>/g) ?? [];
	const form = forms.find((part) => part.includes(`value="${button}"`) && (!url || part.includes(`value="${url}"`)));
	expect(form, `no ${button} button for ${name}`).toBeDefined();
	const hidden = [...form!.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map((field) => [field[1], field[2]]);
	return [...hidden, ['do', button]];
}
const press = async (name: string, button: string, url?: string) => post('sources', await formOf(name, button, url));
const add = async (name: string, url: string) => {
	const fields = await formOf(name, 'add');
	const response = await post('sources', [...fields, ['url', url]]);
	return new URL(response.headers.get('location')!, 'https://raresp.net').searchParams.get('said');
};
/** What "Approve all that look right" sends, as the page shows it now. */
const seen = async () => {
	const form = (await show('?show=review')).match(/<form[^>]*approve-all[\s\S]*?<\/form>/)?.[0] ?? '';
	return [...form.matchAll(/name="(seen|page)" value="([^"]*)"/g)].map((field) => [field[1], field[2]]);
};
/** The addresses under "Watched pages" of the band. */
const watchedPages = async () => {
	const list = (await row('Quiet Circuit')).match(/<h2>Watched pages<\/h2>[\s\S]*?<\/ul>/)?.[0] ?? '';
	return [...list.matchAll(/href="([^"]*)"/g)].map((link) => link[1]);
};
const approved = async () => (await approvedPages(env)).map((page) => page.url);
/** The pasted links that wait for "Approve". */
const waitingLinks = async () =>
	(await env.DB.prepare('SELECT url FROM sources WHERE waiting = 1 ORDER BY id').all<{ url: string }>()).results.map((row) => row.url);
/** Where the page says it is after a button, as the address says it. */
const said = async (response: Response | Promise<Response>) =>
	new URL((await response).headers.get('location')!, 'https://raresp.net').searchParams.get('said');
const link = (n: number) => `https://venue${n}.example.com/list`;

describe('the pages that may be read for concerts', () => {
	beforeEach(() => pick('Quiet Circuit'));

	it('are none while the research is only a suggestion', async () => {
		await answer();
		expect(await approved()).toEqual([]);
		expect(await row('Quiet Circuit')).toContain('Looks right');
	});

	it('are the suggestions once the band is approved, and none that was removed', async () => {
		await answer();
		await press('Quiet Circuit', 'remove-page', tour);
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual([site]);
		expect(await row('Quiet Circuit')).toContain('No dates yet');
	});

	it('can be approved and removed one at a time, and again later', async () => {
		await answer();
		await press('Quiet Circuit', 'approve-page', tour);
		expect(await approved()).toEqual([tour]);
		await press('Quiet Circuit', 'remove-page', tour);
		expect(await approved()).toEqual([]);
		await press('Quiet Circuit', 'approve-page', tour);
		expect(await approved()).toEqual([tour]);
	});

	it('leave out a band that nobody watches', async () => {
		await answer();
		await press('Quiet Circuit', 'approve');
		await env.DB.prepare('DELETE FROM watches').run();
		expect(await approved()).toEqual([]);
	});

	it('are all that the screen shows as watched, and no fewer', async () => {
		// Typed with 120 characters, stored with 620.
		const long = `https://example.com/${'ж'.repeat(100)}`;
		await answer({ ...found(), pages: [{ kind: 'official_site', url: long, reason: 'A long name.' }] });
		await add('Quiet Circuit', `${long}/2`);
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual([publicUrl(`${long}/2`), publicUrl(long)]);
		expect(await watchedPages()).toEqual(await approved());
	});

	it('leave out an address that is not public, whatever the table says', async () => {
		const { id } = (await env.DB.prepare('SELECT id FROM artists').first<{ id: number }>())!;
		await env.DB.prepare("INSERT INTO sources (artist_id, url, kind, approved) VALUES (?, 'http://127.0.0.1/', 'added', 1)")
			.bind(id)
			.run();
		expect(await approved()).toEqual([]);
		expect(await watchedPages()).toEqual([]);
		expect(await row('Quiet Circuit')).toContain('it cannot be used: http://127.0.0.1/');
	});

	it('cannot be changed from another site', async () => {
		await answer();
		expect((await post('sources', await formOf('Quiet Circuit', 'approve'), 'https://example.com')).status).toBe(404);
		expect(await approved()).toEqual([]);
	});

	it('cannot be an address that was never suggested', async () => {
		await answer();
		const fields = await formOf('Quiet Circuit', 'approve-page', tour);
		await post('sources', fields.map(([key, value]) => [key, key === 'url' ? 'https://other.example.com/' : value]));
		expect(await approved()).toEqual([]);
	});
});

describe('the review', () => {
	it('counts the bands without an approved page, and the filter goes away when none is left', async () => {
		await pick('Quiet Circuit', 'Soft Relay');
		await answer();
		expect(await show()).toContain('To review <span id="waiting">2</span>');
		await press('Quiet Circuit', 'approve');
		const review = await show('?show=review');
		expect(review).toContain('>Soft Relay</span>');
		expect(review).not.toContain('>Quiet Circuit</span>');
		await answer(found('softrelay', '22222222-2222-4333-8444-555555555555'));
		await press('Soft Relay', 'approve');
		expect(await show()).not.toContain('To review');
	});

	it('approves all that look right, and no other', async () => {
		await pick('Quiet Circuit', 'Soft Relay');
		await answer();
		await answer({ ...found('softrelay', '22222222-2222-4333-8444-555555555555'), similar_names: true });
		expect(await show('?show=review')).toContain('Approve all that look right (<span id="right">1</span>)');
		await post('approve-all', await seen());
		expect(await approved()).toEqual([site, tour]);
		expect(await env.DB.prepare('SELECT min(seen) > 0 AS known FROM sources').first('known')).toBe(1);
	});

	it('decides at that moment what looks right', async () => {
		await pick('Quiet Circuit', 'Soft Relay');
		await answer();
		const before = await seen();
		// The second band gets the same identity after the page was loaded.
		await answer(found('softrelay'));
		await post('approve-all', before);
		expect(await approved()).toEqual([]);
	});

	it('approves all only of what was seen', async () => {
		await pick('Quiet Circuit', 'Soft Relay');
		await answer();
		const before = await seen();
		await answer(found('softrelay', '22222222-2222-4333-8444-555555555555'));
		await post('approve-all', before);
		expect(await approved()).toEqual([site, tour]);
	});

	it('approves nothing more of a band that was decided while "Approve all" ran', async () => {
		await pick('Quiet Circuit');
		await answer();
		const form = new FormData();
		for (const [key, value] of await seen()) form.append(key, value);
		// Another request approves one page between the reading and the writing.
		const batch = async (statements: D1PreparedStatement[]) => {
			await press('Quiet Circuit', 'approve-page', tour);
			return env.DB.batch(statements);
		};
		await approveAll({ DB: { prepare: env.DB.prepare.bind(env.DB), batch } } as unknown as Env, 'listener', form);
		expect(await approved()).toEqual([tour]);
	});

	it('says in the row when a suggested address cannot be used', async () => {
		await pick('Quiet Circuit');
		const url = 'https://quietcircuit.example.com:8443/';
		await answer({ ...found(), pages: [{ kind: 'official_site', url, reason: 'On another port.' }] });
		expect(await row('Quiet Circuit')).toContain(`Not a public web page, so it cannot be used: ${url}`);
	});

	it.each([
		'https://quietcircuit.example.com:8443/',
		'http://quietcircuit.internal/',
	])('does not call a band right when its suggested official site cannot be used: %s', async (url) => {
		await pick('Quiet Circuit');
		await answer({ ...found(), pages: [{ kind: 'official_site', url, reason: 'Invented.' }, found().pages[1]] });
		expect(await row('Quiet Circuit')).toContain('Needs a look');
		expect(await row('Quiet Circuit')).toContain('<li>The suggested official site cannot be used.</li>');
		expect(await seen()).toEqual([]);
		// Also when a form claims that it was seen looking right.
		const job = (await env.DB.prepare('SELECT id, input ->> \'artist_id\' AS artist FROM jobs').first<{ id: number; artist: number }>())!;
		await post('approve-all', [['seen', `${job.artist}:${job.id}`], ['page', `${job.artist} ${tour}`]]);
		expect(await approved()).toEqual([]);
	});

	it('says the same when a later search gave only an official site that cannot be used', async () => {
		await pick('Quiet Circuit');
		await answer();
		await press('Quiet Circuit', 'search-again');
		await answer({ ...found(), pages: [{ kind: 'official_site', url: 'https://quietcircuit.example.com:8443/', reason: 'Invented.' }] });
		expect(await row('Quiet Circuit')).toContain('<li>The suggested official site cannot be used.</li>');
		expect(await seen()).toEqual([]);
	});

	it('still calls a band right when another kind of page cannot be used', async () => {
		await pick('Quiet Circuit');
		const other = { kind: 'other', url: 'https://quietcircuit.example.com:8443/', reason: 'Invented.' };
		await answer({ ...found(), pages: [...found().pages, other] });
		expect(await row('Quiet Circuit')).toContain('Looks right');
	});

	it.each(['search-again', 'not-this-band'])('passes on an address that cannot be used, after "%s"', async (button) => {
		await pick('Quiet Circuit');
		// On another port of the real site, which must stay allowed.
		const url = 'https://quietcircuit.example.com:8443/tour';
		await answer({ ...found(), pages: [found().pages[0], { kind: 'tour_page', url, reason: 'Invented.' }] });
		await press('Quiet Circuit', button);
		const job = (await nextJob(env))!;
		expect(job.input.unusable).toEqual([url]);
		expect(job.instructions).toContain('unusable');
		const fine = found('other', '33333333-2222-4333-8444-555555555555');
		const again = { ...fine, pages: [...fine.pages, { kind: 'other', url, reason: 'Again.' }] };
		expect(await finishJob(env, job.job_id, again)).toEqual(expect.stringContaining('cannot be used'));
		// The same path on the usual port is a public page, unless a person turned it down.
		const clean = button === 'search-again' ? { ...found(), pages: [{ kind: 'tour_page', url: tour, reason: 'Public.' }] } : fine;
		expect(await finishJob(env, job.job_id, clean)).toBeNull();
		// It is still passed on by the search after that.
		await press('Quiet Circuit', 'search-again');
		expect((await nextJob(env))!.input.unusable).toEqual([url]);
	});

	it('shows a long address with non-Latin letters in a readable, shortened form', async () => {
		await pick('Quiet Circuit');
		const url = publicUrl(`https://группа.рф/${'концерты/'.repeat(12)}конец`)!;
		await add('Quiet Circuit', url);
		const shown = await row('Quiet Circuit');
		const text = shown.match(/title="([^"]*)">([^<]*) ↗<\/a>/)!;
		expect(text[1]).toBe(url);
		expect(text[2]).toContain('группа.рф');
		expect(text[2]).toContain('(xn--80af0bads.xn--p1ai)');
		expect(text[2]).toContain('/концерты/');
		expect(text[2]).toContain('…');
		expect(text[2]).not.toContain('%');
		expect(text[2].length).toBeLessThan(100);
		expect(shown).toContain(`href="${url}"`);
	});

	it('keeps what another tab removed', async () => {
		await pick('Quiet Circuit');
		await answer();
		const one = await formOf('Quiet Circuit', 'approve');
		const all = await seen();
		await press('Quiet Circuit', 'remove-page', tour);
		await post('approve-all', all);
		await post('sources', one);
		expect(await approved()).toEqual([site]);
	});
});

describe('"Not this band"', () => {
	beforeEach(() => pick('Quiet Circuit'));

	it('removes the suggested pages and searches again, saying what was wrong', async () => {
		await answer();
		await press('Quiet Circuit', 'approve-page', site);
		await press('Quiet Circuit', 'not-this-band');
		expect(await approved()).toEqual([]);
		expect(await row('Quiet Circuit')).toContain('Researching');
		const job = (await nextJob(env))!;
		expect(job.input.rejected).toEqual({ musicbrainz_ids: [found().mbid], pages: [site, tour] });
		expect(job.instructions).toContain('rejected');
		expect(await finishJob(env, job.job_id, found())).toEqual(expect.any(String));
		expect(await finishJob(env, job.job_id, { ...found('other'), mbid: found().mbid })).toEqual(expect.any(String));
		expect(await finishJob(env, job.job_id, found('quietcircuit', '33333333-2222-4333-8444-555555555555'))).toEqual(
			expect.any(String),
		);
		expect(await finishJob(env, job.job_id, found('other', '33333333-2222-4333-8444-555555555555'))).toBeNull();
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual(['https://other.example.com/', 'https://other.example.com/tour']);
	});

	it('lets a removed page be approved again', async () => {
		await answer();
		await press('Quiet Circuit', 'not-this-band');
		await press('Quiet Circuit', 'approve-page', tour);
		expect(await approved()).toEqual([tour]);
	});

	it('keeps a link that a person added', async () => {
		await answer();
		await add('Quiet Circuit', 'https://venue.example.com/list');
		await press('Quiet Circuit', 'approve-page', 'https://venue.example.com/list');
		await press('Quiet Circuit', 'not-this-band');
		expect(await approved()).toEqual(['https://venue.example.com/list']);
		expect((await nextJob(env))!.input.rejected).toMatchObject({ pages: [site, tour] });
	});

	it('is done once, however often and however late it is pressed', async () => {
		await answer();
		const old = await formOf('Quiet Circuit', 'not-this-band');
		const approve = await formOf('Quiet Circuit', 'approve');
		await post('sources', old);
		await post('sources', old);
		await post('sources', approve);
		expect(await env.DB.prepare("SELECT count(*) AS n FROM jobs WHERE type = 'research'").first('n')).toBe(2);
		await answer(found('other', '33333333-2222-4333-8444-555555555555'));
		await post('sources', old);
		await post('sources', approve);
		expect(await env.DB.prepare("SELECT count(*) AS n FROM jobs WHERE type = 'research'").first('n')).toBe(2);
		expect(await approved()).toEqual([]);
	});

	it('leaves the new pages undecided when "Approve" was pressed on the old ones', async () => {
		await answer();
		const old = await formOf('Quiet Circuit', 'approve');
		await press('Quiet Circuit', 'not-this-band');
		await answer(found('other', '33333333-2222-4333-8444-555555555555'));
		await post('sources', old);
		expect(await approved()).toEqual([]);
	});

	it('removes nothing while the new search is still running', async () => {
		await answer();
		await press('Quiet Circuit', 'not-this-band');
		await press('Quiet Circuit', 'approve-page', tour);
		const { id, job } = (await env.DB.prepare("SELECT input ->> 'artist_id' AS id, max(id) AS job FROM jobs").first())!;
		await post('sources', [['id', String(id)], ['job', String(job)], ['do', 'not-this-band']]);
		expect(await approved()).toEqual([tour]);
	});

	it('is not undone by an older result that arrives afterwards', async () => {
		const old = (await nextJob(env))!;
		const rejected = JSON.stringify({ musicbrainz_ids: [], pages: [] });
		await env.DB.prepare("INSERT INTO jobs (type, input) SELECT type, json_set(input, '$.rejected', json(?)) FROM jobs").bind(rejected).run();
		expect(await finishJob(env, old.job_id, found())).toBeNull();
		expect(await row('Quiet Circuit')).toContain('Researching');
		expect(await row('Quiet Circuit')).not.toContain(tour);
	});

	const other = found('other', '33333333-2222-4333-8444-555555555555');
	const nothing = { outcome: 'nothing_found', note: 'Nothing else.' };

	it.each([
		['Search again', [nothing], ['search-again']],
		['Not this band', [other], ['not-this-band']],
		['both', [nothing, other], ['search-again', 'not-this-band']],
	])('keeps a page that was approved again, also through %s', async (_what, results, buttons) => {
		await answer();
		await press('Quiet Circuit', 'not-this-band');
		await press('Quiet Circuit', 'approve-page', tour);
		for (const [index, button] of buttons.entries()) {
			await answer(results[index]);
			await press('Quiet Circuit', button);
		}
		expect(await approved()).toEqual([tour]);
		// "Not this band" no longer calls it wrong. "Search again" leaves the list as it was.
		const rejected = (await nextJob(env))!.input.rejected as { pages: string[] };
		expect(rejected.pages.includes(tour)).toBe(buttons.at(-1) === 'search-again');
	});

	it('keeps a page that was approved again, also when a later search suggests it too', async () => {
		await answer();
		await press('Quiet Circuit', 'not-this-band');
		await press('Quiet Circuit', 'approve-page', tour);
		await answer(other);
		await press('Quiet Circuit', 'not-this-band');
		const third = found('third', '44444444-2222-4333-8444-555555555555');
		await answer({ ...third, pages: [...third.pages, found().pages[1]] });
		await press('Quiet Circuit', 'not-this-band');
		expect(await approved()).toEqual([tour]);
		expect((await nextJob(env))!.input.rejected).toMatchObject({ pages: expect.not.arrayContaining([tour]) });
	});

	it.each(['nothing_found', 'could_not_complete'])('can follow %s', async (outcome) => {
		await answer({ outcome, note: 'Nothing loaded.' });
		expect(await row('Quiet Circuit')).not.toContain('value="not-this-band"');
		await press('Quiet Circuit', 'search-again');
		expect(await row('Quiet Circuit')).toContain('Researching');
		expect((await nextJob(env))!.input).toMatchObject({ name: 'Quiet Circuit' });
	});

	it('can follow research that never finished', async () => {
		for (let attempt = 0; attempt < 3; attempt++) {
			await nextJob(env);
			now += JOB_MS;
		}
		await press('Quiet Circuit', 'search-again');
		expect(await row('Quiet Circuit')).toContain('Researching');
		expect(await nextJob(env)).not.toBeNull();
	});
});

describe('a pasted link', () => {
	beforeEach(() => pick('Quiet Circuit'));

	it('waits for "Approve", and the app says it opened', async () => {
		expect(await add('Quiet Circuit', 'https://venue.example.com/list#top')).toBe('opened');
		expect(await approved()).toEqual([]);
		expect(await waitingLinks()).toEqual(['https://venue.example.com/list']);
		expect(await row('Quiet Circuit')).toContain('Added by you');
	});

	it('is "Added by you" only for the person who added it', async () => {
		await add('Quiet Circuit', 'https://venue.example.com/list');
		await env.DB.prepare("UPDATE sources SET added_by = 'other'").run();
		expect(await row('Quiet Circuit')).toContain('venue.example.com/list');
		expect(await row('Quiet Circuit')).not.toContain('Added by you');
	});

	it('is refused without any request when it is very long', async () => {
		expect(await add('Quiet Circuit', `https://example.com/${'x'.repeat(2000)}`)).toBe('refused');
		expect(fetched).toEqual([]);
	});

	it.each([
		['is missing', () => new Response('gone', { status: 404 })],
		['is not a page', () => new Response('x', { headers: { 'content-type': 'image/png' } })],
		[
			'does not answer',
			() => {
				throw new Error('timeout');
			},
		],
		['redirects for ever', () => new Response(null, { status: 302, headers: { location: '/again' } })],
	])('is kept when the page %s, and the app says so', async (_what, respond) => {
		web = respond;
		expect(await add('Quiet Circuit', 'https://venue.example.com/list')).toBe('unopened');
		expect(await waitingLinks()).toEqual(['https://venue.example.com/list']);
		expect(fetched.length).toBeLessThanOrEqual(6);
		expect(await row('Quiet Circuit')).toContain('Could not be opened');
	});

	it('is not refused for a redirect to a very long public address', async () => {
		web = (url) =>
			url.endsWith('/list')
				? new Response(null, { status: 302, headers: { location: `/consent?return=${'x'.repeat(520)}` } })
				: new Response('ok', { headers: { 'content-type': 'text/html' } });
		expect(await add('Quiet Circuit', 'https://venue.example.com/list')).toBe('opened');
		expect(await waitingLinks()).toEqual(['https://venue.example.com/list']);
	});

	it('has not opened when the page breaks off half way', async () => {
		let reads = 0;
		const body = new ReadableStream({
			pull: (stream) => (reads++ ? stream.error(new Error('lost')) : stream.enqueue(new TextEncoder().encode('<p>'))),
		});
		web = () => new Response(body, { headers: { 'content-type': 'text/html' } });
		expect(await add('Quiet Circuit', 'https://venue.example.com/list')).toBe('unopened');
	});

	it('follows a redirect to another public page', async () => {
		web = (url) =>
			url.endsWith('/list')
				? new Response(null, { status: 301, headers: { location: 'https://new.example.com/' } })
				: new Response('ok', { headers: { 'content-type': 'text/html' } });
		expect(await add('Quiet Circuit', 'https://venue.example.com/list')).toBe('opened');
		expect(fetched).toEqual(['https://venue.example.com/list', 'https://new.example.com/']);
	});

	it('is refused when the page redirects to an address that is not public', async () => {
		web = () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } });
		expect(await add('Quiet Circuit', 'https://venue.example.com/list')).toBe('refused');
		expect(fetched).toEqual(['https://venue.example.com/list']);
		expect(await approved()).toEqual([]);
	});

	it('is refused without any request when it is not a public web page', async () => {
		expect(await add('Quiet Circuit', 'http://localhost/x')).toBe('refused');
		expect(fetched).toEqual([]);
		expect(await approved()).toEqual([]);
	});
});

describe('a public web address', () => {
	/** What the browser may load. It sees an address as the parser writes it. */
	const forBrowser = new RegExp(PUBLIC_PATTERN);

	it.each([
		'https://example.com',
		'http://www.example.org/tour?city=1',
		'https://bücher.example.net/',
		'https://группа.рф/tour',
		'https://xn--80afe0be6a.xn--p1ai/',
		'https://example.com:443/',
		`https://пример.example.com/${'ж'.repeat(400)}?q=ж ж#ж`,
	])('is accepted, and again as it is stored: %s', (url) => {
		const stored = publicUrl(url);
		expect(stored).not.toBeNull();
		expect(publicUrl(stored!)).toBe(stored);
		expect(forBrowser.test(stored!)).toBe(true);
	});

	it.each([
		'',
		'example.com/tour',
		'ftp://example.com/',
		'file:///etc/passwd',
		'javascript:alert(1)',
		'data:text/html,x',
		'https://user@example.com/',
		'https://user:pass@example.com/',
		'https://example.com:8080/',
		'http://example.com:443/',
		'http://127.0.0.1/',
		'http://10.0.0.5/',
		'http://93.184.216.34/',
		'http://2130706433/',
		'http://0x7f.0.0.1/',
		'http://[::1]/',
		'http://[2001:db8::1]/',
		'http://localhost/',
		'http://группа.рф:8080/',
		'https://user@группа.рф/',
		'http://localhost./',
		'http://router/',
		'http://printer.local/',
		'http://db.internal/',
		'http://nas.lan/',
		'http://box.home.arpa/',
		'http://app.localhost/',
		'https://raresp.net/concerts',
		'https://www.raresp.net./',
		'https://anything.someone.workers.dev/mcp/x',
		'https://raresp.net?x=.example.com/',
		'https://workers.dev/',
		'http://localhost#.example.com/',
		'http://10.0.0.5/?next=https://example.com/',
		'http://db.internal./',
		'wss://example.com/socket',
		'blob:https://example.com/1',
	])('is refused: %s', (url) => {
		expect(publicUrl(url)).toBeNull();
		expect(forBrowser.test(url)).toBe(false);
		if (URL.canParse(url)) expect(forBrowser.test(new URL(url).href)).toBe(false);
	});
});

describe('a page that Claude could not open', () => {
	// Its Spotify ID, unlike those of `pick`, can stand in an address.
	const artist = 'InventedArtist0000001';
	const newSite = 'https://quietcircuit-new.example.com/';
	const foundOn = 'https://encyclopedia.example.net/wiki/1';
	const unopened = { kind: 'official_site', url: newSite, reason: 'The newer site.', could_not_open: { found_on: foundOn } };
	const withUnopened = () => ({ ...found(), pages: [found().pages[1], unopened] });
	const html = (body: string) => () => new Response(body, { headers: { 'content-type': 'text/html' } });
	const link = (address: string) => html(`<footer><a class="icon" href="${address}">Listen</a></footer>`);
	const MARK = 'Claude could not open this page';
	const MATCH = 'It links to this band on Spotify';
	/** Why the row says that the band needs a look. */
	const reasons = async () => [...(await row('Quiet Circuit')).matchAll(/<li>([^<]*)<\/li>/g)].map((item) => item[1]);
	const ONLY_UNOPENED = ['Claude could not open a suggested page.'];

	beforeEach(async () => {
		const form = new FormData();
		form.append('pick', artist);
		for (const [key, value] of [['name', 'Quiet Circuit'], ['volume', '90'], ['was', '90']]) form.set(`${key}:${artist}`, value);
		await watch(env, 'listener', form);
	});

	it('is shown, marked, with where the address was found', async () => {
		await answer(withUnopened());
		const shown = await row('Quiet Circuit');
		expect(shown).toContain(`href="${newSite}"`);
		expect(shown).toContain(MARK);
		expect(shown).toContain(`href="${foundOn}"`);
		expect(shown).not.toContain(MATCH);
	});

	it('shows where the address was found as text, also when that is HTML', async () => {
		const place = '<script>alert(1)</script> <a href="https://example.com/">a list</a>';
		await answer({ ...found(), pages: [{ ...unopened, could_not_open: { found_on: place } }] });
		const shown = await row('Quiet Circuit');
		expect(shown).toContain(
			'Address found on: &lt;script&gt;alert(1)&lt;/script&gt; &lt;a href=&quot;https://example.com/&quot;&gt;a list&lt;/a&gt;',
		);
		expect(shown).not.toContain('<script>alert');
		expect(shown).not.toContain('href="https://example.com/"');
	});

	it.each(['https://listener@example.com/list', 'https://listener:invented@example.com/list'])(
		'is refused when the place where it was found is %s',
		async (place) => {
			const job = (await nextJob(env))!;
			const pages = [{ ...unopened, could_not_open: { found_on: place } }];
			expect(await finishJob(env, job.job_id, { ...found(), pages })).toBe('An address must not contain a user name or password.');
		},
	);

	it('is named in the row as left out by "Approve"', async () => {
		const LEFT_OUT = '"Approve" leaves out pages that Claude could not open.';
		await answer(withUnopened());
		expect(await row('Quiet Circuit')).toContain(LEFT_OUT);
		// Once a person approved that page, nothing is left out.
		await press('Quiet Circuit', 'approve-page', newSite);
		expect(await row('Quiet Circuit')).not.toContain(LEFT_OUT);
	});

	it('never makes a band look right, so "Approve all" leaves the band out', async () => {
		await answer(withUnopened());
		expect(await row('Quiet Circuit')).toContain('Needs a look');
		expect(await reasons()).toEqual(ONLY_UNOPENED);
		expect(await show('?show=review')).not.toContain('action="/concerts/bands/approve-all"');
		const { id, job } = (await env.DB.prepare("SELECT input ->> 'artist_id' AS id, id AS job FROM jobs").first())!;
		await post('approve-all', [['seen', `${id}:${job}`]]);
		expect(await approved()).toEqual([]);
	});

	it('is left out by "Approve", and can be approved on its own', async () => {
		await answer(withUnopened());
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual([tour]);
		await press('Quiet Circuit', 'approve-page', newSite);
		expect(await approved()).toEqual([tour, newSite]);
		expect(await row('Quiet Circuit')).toContain(MARK);
	});

	it('gets no "Approve" for the row when there is nothing else', async () => {
		await answer({ ...found(), pages: [unopened] });
		const shown = await row('Quiet Circuit');
		expect(shown).not.toContain('value="approve"');
		expect(shown).toContain('value="approve-page"');
		expect(shown).not.toContain('No official site was found.');
	});

	it('stays marked when the result also lists the address as opened', async () => {
		await answer({ ...found(), pages: [unopened, { kind: 'official_site', url: newSite, reason: 'Opened.' }] });
		expect(await row('Quiet Circuit')).toContain(MARK);
		expect(await row('Quiet Circuit')).not.toContain('value="approve"');
	});

	it.each([
		['a link', `https://open.spotify.com/artist/${artist}`],
		['a link with a query', `https://open.spotify.com/artist/${artist}?si=abc`],
		['a link for one country', `https://open.spotify.com/intl-de/artist/${artist}/`],
	])('is said to link to the band when it has %s', async (_what, address) => {
		web = link(address);
		await answer(withUnopened());
		expect(await row('Quiet Circuit')).toContain(MATCH);
		expect(await row('Quiet Circuit')).toContain(MARK);
		expect(await reasons()).toEqual(ONLY_UNOPENED);
		// Only the page that Claude could not open, and only when the result arrives.
		expect(fetched).toEqual([newSite]);
	});

	it.each([
		['another artist', link('https://open.spotify.com/artist/InventedArtist0000002')],
		['a longer ID that starts the same', link(`https://open.spotify.com/artist/${artist}x`)],
		['the ID in other capitals', link(`https://open.spotify.com/artist/${artist.toLowerCase()}`)],
		['an album', link(`https://open.spotify.com/album/${artist}`)],
		['another host', link(`https://open.spotify.com.example.com/artist/${artist}`)],
		['the address as text only', html(`<p>https://open.spotify.com/artist/${artist}</p>`)],
		['a browser check', () => new Response('<p>Checking your browser</p>', { status: 403 })],
		['a redirect to a private address', () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } })],
	])('is not said to match with %s', async (_what, respond) => {
		web = respond;
		await answer(withUnopened());
		expect(await row('Quiet Circuit')).toContain(MARK);
		expect(await row('Quiet Circuit')).not.toContain(MATCH);
		expect(fetched).toEqual([newSite]);
	});

	it('is followed through a redirect to another public page', async () => {
		web = (url) =>
			url === newSite
				? new Response(null, { status: 301, headers: { location: 'https://www.quietcircuit-new.example.com/' } })
				: link(`https://open.spotify.com/artist/${artist}`)();
		await answer(withUnopened());
		expect(await row('Quiet Circuit')).toContain(MATCH);
	});

	it('is not fetched when its address is not public', async () => {
		await answer({ ...found(), pages: [{ ...unopened, url: 'https://quietcircuit-new.example.com:8443/' }] });
		expect(fetched).toEqual([]);
		expect(await reasons()).toEqual([...ONLY_UNOPENED, 'The suggested official site cannot be used.']);
	});

	it.each([
		['is not an official site or tour page', [{ ...unopened, kind: 'tickets' }]],
		['is one of three', [1, 2, 3].map((n) => ({ ...unopened, url: `${newSite}${n}` }))],
		['says for itself that it links to the band', [{ ...unopened, could_not_open: { found_on: foundOn, links_to_artist: true } }]],
		['does not say where the address was found', [{ ...unopened, could_not_open: {} }]],
		['gives an empty place where it was found', [{ ...unopened, could_not_open: { found_on: '' } }]],
		['gives only spaces as the place', [{ ...unopened, could_not_open: { found_on: '  \n ' } }]],
	])('is refused when it %s', async (_what, pages) => {
		const job = (await nextJob(env))!;
		expect(await finishJob(env, job.job_id, { ...found(), pages })).toEqual(expect.any(String));
	});

	it.each([
		[
			'the look at the page',
			() => {
				const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
					throw new Error('invented');
				});
				return { used: env, restore: () => spy.mockRestore() };
			},
		],
		[
			'saving what was seen',
			() => {
				const prepare = (sql: string) => {
					if (sql.startsWith('UPDATE jobs SET result')) throw new Error('invented');
					return env.DB.prepare(sql);
				};
				return { used: { DB: { prepare, batch: env.DB.batch } } as unknown as Env, restore: () => {} };
			},
		],
	])('is saved, and Claude is told so, when %s fails', async (_what, broken) => {
		web = link(`https://open.spotify.com/artist/${artist}`);
		const job = (await nextJob(env))!;
		const { used, restore } = broken();
		try {
			expect(await finishJob(used, job.job_id, withUnopened())).toBeNull();
		} finally {
			restore();
		}
		expect(await row('Quiet Circuit')).toContain(MARK);
		expect(await row('Quiet Circuit')).not.toContain(MATCH);
	});

	it('is asked for, and Claude is told to look for a newer official site', async () => {
		const job = (await nextJob(env))!;
		expect(job.instructions).toContain('could_not_open');
		expect(job.instructions).toMatch(/out of date/);
		expect(JSON.stringify(job.result_format)).toContain('found_on');
	});
});

describe('several pasted links', () => {
	const listed = async () => (await row('Quiet Circuit')).match(/<h2>Suggested sources<\/h2>[\s\S]*?<\/ul>/)?.[0] ?? '';

	beforeEach(async () => {
		await pick('Quiet Circuit');
		await answer();
	});

	it('are added one after another, with the row open and the field ready', async () => {
		for (const n of [1, 2, 3]) {
			const fields = await formOf('Quiet Circuit', 'add');
			const response = await post('sources', [...fields, ['url', link(n)]]);
			const address = response.headers.get('location')!;
			expect(address).not.toContain('#');
			const shownAgain = await show(address.slice(address.indexOf('?')));
			expect(shownAgain).toMatch(/aria-expanded="true"/);
			expect(shownAgain).toMatch(/type="url"[^>]* autofocus>/);
		}
		expect(await approved()).toEqual([]);
		expect(await show('?show=review')).toContain('To review <span id="waiting">1</span>');
		expect((await listed()).match(/Added by you/g)).toHaveLength(3);
		expect(await show()).not.toContain(' autofocus');

		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual([link(1), link(2), link(3), site, tour]);
		expect(await waitingLinks()).toEqual([]);
		expect(await show()).not.toContain('To review');
	});

	it('are approved by "Approve" also when they could not be opened', async () => {
		web = () => new Response('gone', { status: 404 });
		await add('Quiet Circuit', link(1));
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toContain(link(1));
	});

	it('are approved by "Approve all that look right" too', async () => {
		await add('Quiet Circuit', link(1));
		await post('approve-all', await seen());
		expect(await approved()).toEqual([link(1), site, tour]);
	});

	it('keep the band under "To review" when a page is approved on its own', async () => {
		await add('Quiet Circuit', link(1));
		await press('Quiet Circuit', 'approve-page', site);
		expect(await approved()).toEqual([site]);
		expect(await show()).toContain('To review <span id="waiting">1</span>');
		expect(await row('Quiet Circuit')).toContain('Link to approve');
		await press('Quiet Circuit', 'approve-page', link(1));
		expect(await approved()).toEqual([link(1), site]);
		expect(await show()).not.toContain('To review');
	});

	it('wait also for a band that is watched already, which "Approve all" leaves alone', async () => {
		await press('Quiet Circuit', 'approve');
		await add('Quiet Circuit', link(1));
		expect(await approved()).toEqual([site, tour]);
		expect(await show()).toContain('To review <span id="waiting">1</span>');
		expect(await show('?show=review')).not.toContain('action="/concerts/bands/approve-all"');
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual([site, tour, link(1)]);
	});

	it('can be removed, and pasted again they wait again', async () => {
		await add('Quiet Circuit', link(1));
		await press('Quiet Circuit', 'approve-page', link(1));
		await press('Quiet Circuit', 'remove-page', link(1));
		expect(await add('Quiet Circuit', link(1))).toBe('opened');
		expect(await approved()).toEqual([]);
		expect(await waitingLinks()).toEqual([link(1)]);
		await press('Quiet Circuit', 'remove-page', link(1));
		expect(await waitingLinks()).toEqual([]);
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual([site, tour]);
	});

	it('list a suggested page once when it is pasted, marked as added', async () => {
		await add('Quiet Circuit', tour);
		expect((await listed()).split(`aria-label="Approve ${tour}"`)).toHaveLength(2);
		expect(await listed()).toContain('Added by you');
		expect(await row('Quiet Circuit')).not.toContain('<h2>Removed</h2>');
		expect(await approved()).toEqual([]);
	});

	it('that are every page Claude suggested leave the band looking right', async () => {
		await add('Quiet Circuit', site);
		await add('Quiet Circuit', tour);
		expect(await row('Quiet Circuit')).toContain('Looks right');
		await post('approve-all', await seen());
		expect(await approved()).toEqual([site, tour]);
	});

	it('leave a page that is watched as it is, and say so', async () => {
		await press('Quiet Circuit', 'approve-page', tour);
		expect(await add('Quiet Circuit', tour)).toBe('watched');
		expect(await approved()).toEqual([tour]);
		expect(await waitingLinks()).toEqual([]);
	});

	it('are never both waiting and approved', async () => {
		await add('Quiet Circuit', link(1));
		await expect(env.DB.prepare('UPDATE sources SET approved = 1').run()).rejects.toThrow();
		expect(await approved()).toEqual([]);
	});

	it.each(['not-this-band', 'search-again'])('keep waiting through "%s", and are not called wrong', async (button) => {
		await add('Quiet Circuit', link(1));
		await add('Quiet Circuit', tour);
		await press('Quiet Circuit', button);
		expect(await waitingLinks()).toEqual([link(1), tour]);
		expect(await approved()).toEqual([]);
		expect(await listed()).toContain(link(1));
		const rejected = (await nextJob(env))!.input.rejected as { pages: string[] } | undefined;
		expect(rejected?.pages ?? []).not.toContain(link(1));
		expect(rejected?.pages ?? []).not.toContain(tour);
	});

	it('are not approved by a screen that was loaded before they were added', async () => {
		const one = await formOf('Quiet Circuit', 'approve');
		const all = await seen();
		await add('Quiet Circuit', link(1));
		await post('approve-all', all);
		await post('sources', one);
		expect(await approved()).toEqual([site, tour]);
		expect(await waitingLinks()).toEqual([link(1)]);
	});

	it('leave suggestions that arrived after the screen was loaded undecided', async () => {
		await press('Quiet Circuit', 'search-again');
		await add('Quiet Circuit', link(1));
		const old = await formOf('Quiet Circuit', 'approve');
		await answer(found('other', '33333333-2222-4333-8444-555555555555'));
		await post('sources', old);
		expect(await approved()).toEqual([link(1), site, tour]);
	});
});

// Each of these pastes many links, one request after another.
describe('the limit of pages for a band', { timeout: 30_000 }, () => {
	beforeEach(async () => {
		await pick('Quiet Circuit');
		await answer();
	});

	// The form is read once: a page load for every link would double the time of these tests.
	const paste = async (count: number) => {
		const fields = await formOf('Quiet Circuit', 'add');
		for (let n = 1; n <= count; n++) expect(await said(post('sources', [...fields, ['url', link(n)]]))).toBe('opened');
	};

	it('is 10, and refuses the next link without opening it', async () => {
		expect(MAX_PAGES).toBe(10);
		await paste(10);
		fetched = [];
		expect(await add('Quiet Circuit', link(11))).toBe('full');
		expect(fetched).toEqual([]);
		expect(await waitingLinks()).toHaveLength(10);
		expect(await row('Quiet Circuit')).toContain('Remove one to add another.');
		// One that is listed already takes no room.
		expect(await add('Quiet Circuit', link(1))).toBe('opened');
		await press('Quiet Circuit', 'remove-page', link(1));
		expect(await add('Quiet Circuit', link(11))).toBe('opened');
		expect(await add('Quiet Circuit', link(1))).toBe('full');
	});

	it('holds for one page at a time, suggested or removed', async () => {
		await press('Quiet Circuit', 'remove-page', tour);
		await paste(10);
		expect(await said(press('Quiet Circuit', 'approve-page', tour))).toBe('full');
		expect(await said(press('Quiet Circuit', 'approve-page', site))).toBe('full');
		expect(await said(press('Quiet Circuit', 'approve-page', link(1)))).toBe('approved');
		expect(await approved()).toEqual([link(1)]);
	});

	it('holds for "Approve", which then approves nothing', async () => {
		await paste(9);
		expect(await row('Quiet Circuit')).toContain('would make more than 10 pages');
		expect(await said(press('Quiet Circuit', 'approve'))).toBe('full');
		expect(await approved()).toEqual([]);
		// One line about the limit is enough, also after a refusal and with 10 pages.
		const lines = async (query: string) => (await show(query)).match(/at most 10 pages|has 10 pages|more than 10 pages/g);
		expect(await lines('')).toEqual(['more than 10 pages']);
		const id = (await formOf('Quiet Circuit', 'approve')).find(([name]) => name === 'id')![1];
		expect(await lines(`?said=full&open=${id}`)).toEqual(['at most 10 pages']);
		await add('Quiet Circuit', link(10));
		expect(await lines('')).toEqual(['has 10 pages']);
		await press('Quiet Circuit', 'remove-page', link(10));
		await press('Quiet Circuit', 'remove-page', link(1));
		expect(await said(press('Quiet Circuit', 'approve'))).toBe('approved');
		expect(await approved()).toHaveLength(10);
	});

	it('leaves a band that would pass it out of "Approve all that look right"', async () => {
		await paste(8);
		expect(await row('Quiet Circuit')).toContain('Looks right');
		const before = await seen();
		await add('Quiet Circuit', link(9));
		expect(await row('Quiet Circuit')).toContain('Needs a look');
		expect(await show('?show=review')).not.toContain('action="/concerts/bands/approve-all"');
		await post('approve-all', before);
		expect(await approved()).toEqual([]);
	});

	it('holds when a link is pasted while "Approve all" runs', async () => {
		await paste(8);
		const form = new FormData();
		for (const [key, value] of await seen()) form.append(key, value);
		const batch = async (statements: D1PreparedStatement[]) => {
			await add('Quiet Circuit', link(9));
			return env.DB.batch(statements);
		};
		const racing = { DB: { prepare: env.DB.prepare.bind(env.DB), batch } } as unknown as Env;
		expect(await approveAll(racing, 'listener', form)).toBe(0);
		expect(await approved()).toEqual([]);
	});

	it('holds when two links are pasted at once', async () => {
		await paste(9);
		// Neither page answers before both are asked for, so both requests saw room.
		const waiting: (() => void)[] = [];
		web = () =>
			new Promise((resolve) => {
				waiting.push(() => resolve(new Response('ok', { headers: { 'content-type': 'text/html' } })));
				if (waiting.length === 2) waiting.forEach((release) => release());
			});
		const answers = await Promise.all([add('Quiet Circuit', link(10)), add('Quiet Circuit', link(11))]);
		expect(answers.sort()).toEqual(['full', 'opened']);
		expect(await waitingLinks()).toHaveLength(10);
	});
});

describe('"Search again"', { timeout: 30_000 }, () => {
	const rows = async () => (await env.DB.prepare('SELECT * FROM sources ORDER BY id').all()).results;

	beforeEach(async () => {
		await pick('Quiet Circuit');
	});

	it('keeps every decision and lists nothing new as rejected', async () => {
		const first = await answer();
		await press('Quiet Circuit', 'approve-page', site);
		await press('Quiet Circuit', 'remove-page', tour);
		const before = await rows();
		expect(await said(press('Quiet Circuit', 'search-again'))).toBe('searching');
		expect(await rows()).toEqual(before);
		const next = (await nextJob(env))!;
		expect(next.input).toEqual(first.input);
		// The same pages again, and one more.
		const extra = 'https://quietcircuit.example.com/more';
		const more = { ...found(), pages: [...found().pages, { kind: 'other', url: extra, reason: 'New.' }] };
		expect(await finishJob(env, next.job_id, more)).toBeNull();
		expect(await approved()).toEqual([site]);
		expect(await rows()).toEqual(before);
		const shown = await row('Quiet Circuit');
		expect(shown).toContain(`aria-label="Approve ${extra}"`);
		expect(shown).not.toContain(`aria-label="Approve ${site}"`);
		expect(shown.split('<h2>Removed</h2>')[1]).toContain(tour);
		expect(shown.split('<h2>Removed</h2>')[0]).not.toContain(`href="${tour}"`);
	});

	it('keeps what was rejected before rejected', async () => {
		await answer();
		await press('Quiet Circuit', 'not-this-band');
		const second = await answer(found('other', '33333333-2222-4333-8444-555555555555'));
		await press('Quiet Circuit', 'search-again');
		const third = (await nextJob(env))!;
		expect(third.input).toEqual(second.input);
		expect(third.input.rejected).toMatchObject({ pages: [site, tour] });
	});

	it('is done once, and not while a search runs', async () => {
		await answer();
		const old = await formOf('Quiet Circuit', 'search-again');
		const wrong = await formOf('Quiet Circuit', 'not-this-band');
		await post('sources', old);
		expect(await said(post('sources', old))).toBe('changed');
		expect(await said(post('sources', wrong))).toBe('changed');
		expect(await row('Quiet Circuit')).not.toContain('value="search-again"');
		await answer(found('other', '33333333-2222-4333-8444-555555555555'));
		expect(await said(post('sources', old))).toBe('changed');
		expect(await said(post('sources', wrong))).toBe('changed');
		expect(await env.DB.prepare("SELECT count(*) AS n FROM jobs WHERE type = 'research'").first('n')).toBe(2);
	});

	it('stands beside "Not this band", which says what it does', async () => {
		await answer();
		const shown = await row('Quiet Circuit');
		expect(shown).toContain('value="search-again"');
		expect(shown).toContain('value="not-this-band"');
		expect(shown).toContain('"Not this band" is for a wrong artist');
	});

	it.each([
		['suggests the same pages', found()],
		['suggests other pages', found('other', '33333333-2222-4333-8444-555555555555')],
	])('followed by "Not this band" leaves nothing that was found, when the second search %s', async (_what, second) => {
		await answer();
		await press('Quiet Circuit', 'approve');
		await press('Quiet Circuit', 'search-again');
		await answer(second);
		await press('Quiet Circuit', 'not-this-band');
		expect(await approved()).toEqual([]);
		const third = (await nextJob(env))!;
		const rejected = third.input.rejected as { musicbrainz_ids: string[]; pages: string[] };
		expect(rejected.pages).toEqual(expect.arrayContaining([site, tour, ...second.pages.map((page) => page.url)]));
		expect(rejected.musicbrainz_ids).toEqual(expect.arrayContaining([found().mbid, second.mbid]));
		// A page that is approved again after that is the person's own choice, also through later searches.
		await press('Quiet Circuit', 'approve-page', tour);
		expect(await finishJob(env, third.job_id, found('third', '44444444-2222-4333-8444-555555555555'))).toBeNull();
		await press('Quiet Circuit', 'search-again');
		await answer(found('fourth', '55555555-2222-4333-8444-555555555555'));
		await press('Quiet Circuit', 'not-this-band');
		expect(await approved()).toEqual([tour]);
	});

	const elsewhere = found('other', '33333333-2222-4333-8444-555555555555');

	it.each([
		['the same pages, directly', found(), false],
		['other pages, directly', elsewhere, false],
		['the same pages, after "Search again"', found(), true],
		['other pages, after "Search again"', elsewhere, true],
	])('"Not this band" removes what nobody turned down when a job copied by hand found %s', async (_what, second, again) => {
		await answer();
		await press('Quiet Circuit', 'approve');
		await env.DB.prepare('INSERT INTO jobs (type, input) SELECT type, input FROM jobs').run();
		await answer(second);
		if (again) {
			await press('Quiet Circuit', 'search-again');
			await answer(second);
		}
		await press('Quiet Circuit', 'not-this-band');
		expect(await approved()).toEqual([]);
		const rejected = (await nextJob(env))!.input.rejected as { pages: string[] };
		expect(rejected.pages).toEqual(expect.arrayContaining([site, tour, ...second.pages.map((page) => page.url)]));
	});

	it('"Not this band" removes a page that was removed and approved again, which no search had turned down', async () => {
		await answer();
		await press('Quiet Circuit', 'remove-page', tour);
		await press('Quiet Circuit', 'approve-page', tour);
		await press('Quiet Circuit', 'not-this-band');
		expect(await approved()).toEqual([]);
	});

	it.each([
		['finds nothing', { outcome: 'nothing_found', note: 'Nothing else.' }, 'The latest search found no sources.'],
		['cannot be completed', { outcome: 'could_not_complete', note: 'Nothing loaded.' }, 'The research could not be completed.'],
		['never finishes', null, 'The research did not finish.'],
	])('keeps the suggestions that nobody decided on when the new search %s', async (_what, result, line) => {
		await answer();
		await press('Quiet Circuit', 'remove-page', tour);
		await press('Quiet Circuit', 'search-again');
		if (result) await answer(result);
		else {
			for (let attempt = 0; attempt < 3; attempt++) {
				await nextJob(env);
				now += JOB_MS;
			}
		}
		const shown = await row('Quiet Circuit');
		expect(shown).toContain(line);
		expect(shown).toContain(`aria-label="Approve ${site}"`);
		expect(shown.split('<h2>Removed</h2>')[0]).not.toContain(`href="${tour}"`);
		expect(shown).toContain('value="not-this-band"');
		await press('Quiet Circuit', 'approve');
		expect(await approved()).toEqual([site]);
	});

	describe('with suggestions that nobody has decided on', () => {
		const NEW = 'https://other.example.com/list';
		const page = { kind: 'promoter_or_venue', url: NEW, reason: 'Lists a show.' };
		const OTHER_ID = 'An earlier search did not give the same MusicBrainz ID';
		const suggested = async () =>
			[...(await row('Quiet Circuit')).matchAll(/aria-label="Approve (http[^"]*)"/g)].map((button) => button[1]);
		const again = async (result: object) => {
			await press('Quiet Circuit', 'search-again');
			await answer(result);
		};

		beforeEach(() => answer());

		it('keeps them on the screen while it runs, where they can be approved', async () => {
			await press('Quiet Circuit', 'search-again');
			expect(await row('Quiet Circuit')).toContain('Researching');
			expect(await suggested()).toEqual([site, tour]);
			await press('Quiet Circuit', 'approve-page', tour);
			await press('Quiet Circuit', 'approve');
			expect(await approved()).toEqual([tour, site]);
		});

		it.each(['approve', 'approve-all', 'approve-page'])('offers them next to other pages of the same band, also to "%s"', async (how) => {
			// Two searches, so that the first is not only the one before the latest.
			await again({ ...found(), pages: [found().pages[0], page] });
			await again({ ...found(), summary: 'Newest line.', pages: [found().pages[0], { ...page, url: `${NEW}/2` }] });
			const all = [site, `${NEW}/2`, NEW, tour];
			expect(await suggested()).toEqual(all);
			const shown = await row('Quiet Circuit');
			expect(shown).toContain('Looks right');
			expect(shown).toContain('Newest line.');
			expect(shown).not.toContain('Invented synth trio.');
			expect(shown.match(/From an earlier search\./g)).toHaveLength(2);
			if (how === 'approve') await press('Quiet Circuit', 'approve');
			if (how === 'approve-all') await post('approve-all', await seen());
			if (how === 'approve-page') for (const url of all) await press('Quiet Circuit', 'approve-page', url);
			expect(await approved()).toEqual(all);
		});

		it('says of a page that both searches gave what the newer one says', async () => {
			const unopened = { ...found().pages[0], reason: 'Behind a check.', could_not_open: { found_on: 'A database' } };
			await again({ ...found(), pages: [unopened] });
			expect(await suggested()).toEqual([site, tour]);
			expect(await row('Quiet Circuit')).toContain('Behind a check.');
			expect(await row('Quiet Circuit')).not.toContain('Linked from two databases.');
			expect(await row('Quiet Circuit')).toContain('Claude could not open this page.');
			await again({ ...found(), pages: [{ ...unopened, could_not_open: undefined }] });
			expect(await row('Quiet Circuit')).not.toContain('Claude could not open');
			expect(await row('Quiet Circuit')).toContain('Looks right');
		});

		it('needs a look while a page of an earlier search that Claude could not open is still there', async () => {
			await again({ ...found(), pages: [{ ...found().pages[1], url: `${tour}/2`, could_not_open: { found_on: 'A database' } }] });
			await again(found());
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			expect(await row('Quiet Circuit')).toContain('Claude could not open a suggested page.');
			await press('Quiet Circuit', 'approve');
			expect(await approved()).toEqual([site, tour]);
		});

		it.each([
			['another MusicBrainz ID', '33333333-2222-4333-8444-555555555555'],
			['the first ID it has', undefined],
		])('needs a look, and says why, when it gives %s', async (_what, mbid) => {
			if (!mbid) {
				await press('Quiet Circuit', 'not-this-band');
				await answer({ ...found('first'), mbid: undefined });
			}
			const old = mbid ? [site, tour] : ['https://first.example.com/', 'https://first.example.com/tour'];
			const newer = { ...found(), mbid: mbid ?? '44444444-2222-4333-8444-555555555555' };
			await again({ ...newer, pages: [{ ...found().pages[0], url: old[0] }, page] });
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			expect(await row('Quiet Circuit')).toContain(OTHER_ID);
			expect(await show('?show=review')).not.toContain('action="/concerts/bands/approve-all"');
			// Without the page that only the earlier search gave, nothing speaks against it.
			await press('Quiet Circuit', 'remove-page', old[1]);
			expect(await row('Quiet Circuit')).not.toContain(OTHER_ID);
			expect(await row('Quiet Circuit')).toContain('Looks right');
		});

		it('takes the same MusicBrainz ID in capitals for the same', async () => {
			const mbid = 'abcdefab-2222-4333-8444-555555555555';
			await again({ ...found(), mbid, pages: [found().pages[0], page] });
			await again({ ...found(), mbid: mbid.toUpperCase(), pages: found().pages });
			expect(await suggested()).toEqual([site, tour, NEW]);
			expect(await row('Quiet Circuit')).toContain('Looks right');
		});

		it('needs a look when the two searches gave different official sites', async () => {
			await again({ ...found(), pages: [{ ...found().pages[0], url: 'https://www.quietcircuit.example.com' }] });
			expect(await row('Quiet Circuit')).toContain('Looks right');
			await again({ ...found(), pages: [{ ...found().pages[0], url: 'https://other.example.com/' }] });
			expect(await suggested()).toEqual(['https://other.example.com/', 'https://www.quietcircuit.example.com/', site, tour]);
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			expect(await row('Quiet Circuit')).toContain('An earlier search gave another official site.');
		});

		it('brings back none of them after "Not this band", also when two searches had found them', async () => {
			await again({ ...found(), pages: [page] });
			await press('Quiet Circuit', 'not-this-band');
			expect(await suggested()).toEqual([site, tour, NEW]);
			expect(await row('Quiet Circuit')).not.toContain('<h2>Suggested sources</h2>');
			await answer(found('third', '44444444-2222-4333-8444-555555555555'));
			expect(await row('Quiet Circuit')).not.toContain(OTHER_ID);
			expect((await row('Quiet Circuit')).split('<h2>Removed</h2>')[0]).not.toContain(site);
		});

		it('still says, once, which address of an earlier search cannot be used', async () => {
			const url = 'https://quietcircuit.example.com:8443/';
			const give = (address: string) => ({ ...found(), pages: [{ ...page, url: address }] });
			await again(give(url));
			// Only a search that was queued without being told of the address can give it a second time.
			await press('Quiet Circuit', 'search-again');
			await env.DB.prepare("UPDATE jobs SET input = json_remove(input, '$.unusable') WHERE finished_at IS NULL").run();
			await answer(give(url));
			await again(give(tour));
			expect((await row('Quiet Circuit')).split(`cannot be used: ${url}`)).toHaveLength(2);
		});

		it('says so when every page was removed', async () => {
			await press('Quiet Circuit', 'remove-page', site);
			await press('Quiet Circuit', 'remove-page', tour);
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			expect(await row('Quiet Circuit')).toContain('No page is left to approve.');
		});
	});

	describe('of a band with pages that are watched or waiting', () => {
		const NEW = 'https://other.example.com/list';
		const extra = { kind: 'promoter_or_venue', url: NEW, reason: 'Lists a show.' };
		const wrong = { ...found('other', '33333333-2222-4333-8444-555555555555'), summary: 'Another artist.' };
		const again = async (result: object) => {
			await press('Quiet Circuit', 'search-again');
			await answer(result);
		};
		const doubted = async (name = 'Quiet Circuit') =>
			[...((await row(name)).match(/<ul class="doubts">[\s\S]*?<\/ul>/)?.[0] ?? '').matchAll(/<li>([^<]*)/g)].map((item) => item[1]);
		const DIFFERENT = [
			'An earlier search did not give the same MusicBrainz ID, so the pages may be of different artists.',
			'An earlier search gave another official site.',
		];
		const isLeft = async () => expect(await doubted()).toEqual(['Claude could not open a suggested page.']);
		const isDone = async () => {
			expect(await row('Quiet Circuit')).toContain('No dates yet');
			expect(await doubted()).toEqual([]);
			expect(await show()).not.toContain('To review');
		};

		it('warns when the new pages may be of another artist, until they are decided', async () => {
			await answer();
			await press('Quiet Circuit', 'approve');
			await again({ ...wrong, similar_names: true, sources_disagree: true });
			const shown = await row('Quiet Circuit');
			expect(shown).toContain('Needs a look');
			expect(shown).toContain('Another artist.');
			expect(await doubted()).toEqual(['Other artists have a similar name.', 'The sources disagree.', ...DIFFERENT]);
			const review = await show('?show=review');
			expect(review).toContain('To review <span id="waiting">1</span>');
			expect(review).not.toContain('action="/concerts/bands/approve-all"');
			expect(await approved()).toEqual([site, tour]);

			for (const page of wrong.pages) await press('Quiet Circuit', 'remove-page', page.url);
			await isDone();
			// The band is again who it was.
			expect(await row('Quiet Circuit')).toContain('Invented synth trio.');
			expect(await row('Quiet Circuit')).not.toContain('Another artist.');
			// Also for the next search.
			await again({ ...found(), pages: [extra, ...found().pages] });
			expect(await doubted()).toEqual([]);
			expect(await row('Quiet Circuit')).toContain('New page to approve');
		});

		it('compares with the search of a watched page, also when its official site is not watched', async () => {
			await answer();
			await press('Quiet Circuit', 'remove-page', site);
			await press('Quiet Circuit', 'approve');
			await again({ ...wrong, mbid: found().mbid });
			expect(await doubted()).toEqual([DIFFERENT[1]]);
			await again({ ...found(), mbid: wrong.mbid, pages: [found().pages[0], found().pages[1], extra] });
			expect(await doubted()).toContain(DIFFERENT[0]);
		});

		it('warns also when the watched page was approved again after "Not this band"', async () => {
			await answer();
			await press('Quiet Circuit', 'not-this-band');
			await press('Quiet Circuit', 'approve-page', tour);
			await answer(wrong);
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			expect(await doubted()).toEqual(DIFFERENT);
			// Without that page, the searches that were called wrong do not count.
			await press('Quiet Circuit', 'remove-page', tour);
			expect(await row('Quiet Circuit')).toContain('Looks right');
		});

		it.each([[1], [2]])('warns also when all pages of the first search were pasted, %s in number', async (count) => {
			const pages = found().pages.slice(0, count);
			await answer({ ...found(), pages: count === 1 ? [{ ...pages[0], could_not_open: { found_on: 'A database' } }] : pages });
			for (const page of pages) await add('Quiet Circuit', page.url);
			await again(wrong);
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			expect(await doubted()).toEqual(DIFFERENT);
			expect(await show('?show=review')).not.toContain('action="/concerts/bands/approve-all"');
		});

		it('still warns when the pages of another artist were pasted beside watched ones', async () => {
			await answer();
			await press('Quiet Circuit', 'approve');
			await again(wrong);
			for (const page of wrong.pages) await add('Quiet Circuit', page.url);
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			expect(await doubted()).toEqual(DIFFERENT);
		});

		const SAME = ['Quiet Circuit was given the same MusicBrainz ID.', 'Quiet Circuit was given the same official site.'];
		it.each([
			['the same', found(), '', found(), SAME],
			['a page without an ID or a site', { ...found(), mbid: undefined, pages: [extra] }, 'approve', found(), SAME],
			['another artist, undecided', wrong, '', found(), SAME],
			['another artist, undecided too', wrong, '', wrong, SAME],
			['another artist, pasted', wrong, 'paste', wrong, SAME],
			['another artist, removed', wrong, 'remove', found(), SAME],
			['another artist, removed, which the other band is', wrong, 'remove', wrong, []],
			['nothing yet after "Not this band", with one page approved again', null, 'approve again', found(), SAME],
			['nothing yet after "Not this band"', null, '', found(), []],
		])('is compared with another band when the second search gave %s', async (_what, second, then, theirs, expected) => {
			await pick('Soft Relay');
			await answer();
			await press('Quiet Circuit', 'approve');
			const held = (await nextJob(env))!;
			if (second) await again(second);
			else await press('Quiet Circuit', 'not-this-band');
			if (then === 'approve') await press('Quiet Circuit', 'approve');
			if (then === 'approve again') await press('Quiet Circuit', 'approve-page', tour);
			for (const { url } of wrong.pages) {
				if (then === 'paste') await add('Quiet Circuit', url);
				if (then === 'remove') await press('Quiet Circuit', 'remove-page', url);
			}
			expect(await finishJob(env, held.job_id, theirs)).toBeNull();
			expect(await doubted('Soft Relay')).toEqual(expected);
			expect(await row('Soft Relay')).toContain(expected.length ? 'Needs a look' : 'Looks right');
		});

		it('says that there is a new page when nothing speaks against it', async () => {
			await answer();
			await press('Quiet Circuit', 'approve');
			await again({ ...found(), pages: [...found().pages, extra] });
			expect(await row('Quiet Circuit')).toContain('New page to approve');
			expect(await doubted()).toEqual([]);
			expect(await show('?show=review')).toContain('To review <span id="waiting">1</span>');
			expect(await show('?show=review')).not.toContain('action="/concerts/bands/approve-all"');
			// Pasting a link decides nothing about the new page.
			await add('Quiet Circuit', link(1));
			await press('Quiet Circuit', 'remove-page', link(1));
			expect(await row('Quiet Circuit')).toContain('New page to approve');
			await press('Quiet Circuit', 'approve');
			expect(await approved()).toEqual([site, tour, NEW]);
			await isDone();
		});

		it('has no doubt about a page that Claude could not open once a person approved it', async () => {
			const unopened = { ...found().pages[0], could_not_open: { found_on: 'A database' } };
			await answer({ ...found(), pages: [unopened, found().pages[1]] });
			await press('Quiet Circuit', 'approve');
			await isLeft();
			await press('Quiet Circuit', 'approve-page', site);
			await again({ ...found(), pages: [unopened, extra] });
			expect(await row('Quiet Circuit')).toContain('New page to approve');
			expect(await doubted()).toEqual([]);
		});

		it.each([
			['the same pages', { ...found(), similar_names: true }],
			['no pages', { outcome: 'nothing_found', note: 'Nothing else.' }],
		])('is not under "To review" when the search gave %s', async (_what, result) => {
			await answer();
			await press('Quiet Circuit', 'approve');
			await again(result);
			await isDone();
		});

		it.each(['approve-page', 'approve'])('does not come back for pages that were left when "%s" was pressed', async (button) => {
			await answer({ ...found(), similar_names: true });
			// Found by the second search, and seen before anything was approved.
			await again({ ...found(), similar_names: true, pages: [...found().pages, { ...extra, kind: 'tour_page', could_not_open: { found_on: 'A database' } }] });
			if (button === 'approve') await add('Quiet Circuit', site);
			await press('Quiet Circuit', button, button === 'approve' ? undefined : site);
			const quiet = async () => {
				expect(await row('Quiet Circuit')).toContain('No dates yet');
				expect(await show()).not.toContain('To review');
				// "Approve" would still act on them, so their doubts stay.
				expect(await doubted()).toContain('Other artists have a similar name.');
			};
			await quiet();
			await press('Quiet Circuit', 'remove-page', site);
			await press('Quiet Circuit', 'approve-page', site);
			await quiet();
			await again({ ...found(), similar_names: true });
			await quiet();
		});

		it.each(['approve-page', 'approve'])('does not come back after "%s" of a pasted link beside a new page, also when that is removed', async (button) => {
			await answer();
			await press('Quiet Circuit', 'approve');
			await again({ ...found(), pages: [{ ...found().pages[1], url: `${tour}/2`, could_not_open: { found_on: 'A database' } }] });
			await add('Quiet Circuit', link(1));
			expect(await row('Quiet Circuit')).toContain('Needs a look');
			await press('Quiet Circuit', button, button === 'approve' ? undefined : link(1));
			expect(await approved()).toEqual([site, tour, link(1)]);
			expect(await show()).not.toContain('To review');
			await press('Quiet Circuit', 'remove-page', link(1));
			expect(await show()).not.toContain('To review');
		});

		it('shows what the search found after a page was approved while it ran', async () => {
			await answer();
			await press('Quiet Circuit', 'search-again');
			const old = await formOf('Quiet Circuit', 'approve');
			await answer({ ...found(), pages: [...found().pages, extra] });
			await post('sources', old);
			expect(await approved()).toEqual([site, tour]);
			expect(await row('Quiet Circuit')).toContain('New page to approve');
		});
	});

	it('brings back nothing that "Not this band" turned down', async () => {
		await answer();
		await press('Quiet Circuit', 'not-this-band');
		await answer({ outcome: 'nothing_found', note: 'Nothing else.' });
		const shown = await row('Quiet Circuit');
		expect(shown).toContain('No sources were found.');
		expect(shown).not.toContain('Invented synth trio.');
		expect(shown).not.toContain('value="not-this-band"');
	});

	it('still compares another band with what an earlier search of this one found', async () => {
		await pick('Soft Relay');
		await answer();
		await answer(found('softrelay'));
		await press('Quiet Circuit', 'search-again');
		await answer({ outcome: 'nothing_found', note: 'Nothing else.' });
		expect(await row('Soft Relay')).toContain('Quiet Circuit was given the same MusicBrainz ID.');
	});
});

describe('links that were approved before pasted links had to wait', () => {
	it('stay approved and watched, and only pages of a later search are new', async () => {
		const old = await testDatabase('0006');
		try {
			await old.DB.batch([
				old.DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES ('listener', 1, 50, 0)"),
				old.DB.prepare(
					`INSERT INTO sources (artist_id, url, kind, added_by, approved, reachable) VALUES
					(1, 'https://venue.example.com/list', 'added', 'listener', 1, 0), (1, 'https://quietcircuit.example.com/', 'official_site', NULL, 1, NULL)`,
				),
			]);
			// Band 2 was corrected with "Not this band", then searched again. Band 1 has no search.
			const jobs = ['{"artist_id":2}', '{"artist_id":2,"rejected":{}}', '{"artist_id":2,"rejected":{}}', '{"artist_id":3}'];
			await old.DB.batch([
				...jobs.map((input) => old.DB.prepare("INSERT INTO jobs (type, input) VALUES ('research', ?)").bind(input)),
				old.DB.prepare("INSERT INTO sources (artist_id, url, kind, approved) VALUES (2, 'https://softrelay.example.com/', 'other', 1)"),
			]);
			await old.migrate();
			const { results } = await old.DB.prepare('SELECT seen FROM sources ORDER BY id').all();
			expect(results.map((source) => source.seen)).toEqual([0, 0, 2]);
			expect((await approvedPages({ DB: old.DB } as Env)).map((page) => page.url)).toEqual([
				'https://venue.example.com/list',
				site,
			]);
		} finally {
			await old.dispose();
		}
	}, 60_000);
});
