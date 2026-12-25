import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { watch } from '../src/bands';
import app from '../src/index';
import { finishJob, JOB_MS, nextJob } from '../src/jobs';
import { hash } from '../src/session';
import { approveAll, approvedPages } from '../src/sources';
import { publicUrl } from '../src/web';
import { testDatabase } from './database';

// Invented bands and pages. `fetch` is faked, so nothing here reaches the web.
const COOKIE = 'invented-session';
let env: Env;
let dispose: () => Promise<void>;
let now: number;
let fetched: string[];
let web: (url: string) => Response;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB } as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	now = 1_800_000_000_000;
	vi.spyOn(Date, 'now').mockImplementation(() => now);
	for (const table of ['jobs', 'artists', 'watches', 'sessions', 'sources']) await env.DB.prepare(`DELETE FROM ${table}`).run();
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
const seen = async () => [...(await show('?show=review')).matchAll(/name="seen" value="([^"]*)"/g)].map((field) => ['seen', field[1]]);
/** The addresses under "Watched pages" of the band. */
const watchedPages = async () => {
	const list = (await row('Quiet Circuit')).match(/<h2>Watched pages<\/h2>[\s\S]*?<\/ul>/)?.[0] ?? '';
	return [...list.matchAll(/href="([^"]*)"/g)].map((link) => link[1]);
};
const approved = async () => (await approvedPages(env)).map((page) => page.url);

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
		await press('Quiet Circuit', 'approve');
		await add('Quiet Circuit', `${long}/2`);
		expect(await approved()).toEqual([publicUrl(long), publicUrl(`${long}/2`)]);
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
		await press('Quiet Circuit', 'search');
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
		await press('Quiet Circuit', 'search');
		await press('Quiet Circuit', 'approve-page', tour);
		expect(await approved()).toEqual([tour]);
	});

	it('keeps a link that a person added', async () => {
		await answer();
		await add('Quiet Circuit', 'https://venue.example.com/list');
		await press('Quiet Circuit', 'search');
		expect(await approved()).toEqual(['https://venue.example.com/list']);
		expect((await nextJob(env))!.input.rejected).toMatchObject({ pages: [site, tour] });
	});

	it('is done once, however often and however late it is pressed', async () => {
		await answer();
		const old = await formOf('Quiet Circuit', 'search');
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
		await press('Quiet Circuit', 'search');
		await answer(found('other', '33333333-2222-4333-8444-555555555555'));
		await post('sources', old);
		expect(await approved()).toEqual([]);
	});

	it('removes nothing while the new search is still running', async () => {
		await answer();
		await press('Quiet Circuit', 'search');
		await press('Quiet Circuit', 'approve-page', tour);
		const { id, job } = (await env.DB.prepare("SELECT input ->> 'artist_id' AS id, max(id) AS job FROM jobs").first())!;
		await post('sources', [['id', String(id)], ['job', String(job)], ['do', 'search']]);
		expect(await approved()).toEqual([tour]);
	});

	it('is not undone by an older result that arrives afterwards', async () => {
		const old = (await nextJob(env))!;
		await env.DB.prepare("INSERT INTO jobs (type, input) SELECT type, input FROM jobs").run();
		expect(await finishJob(env, old.job_id, found())).toBeNull();
		expect(await row('Quiet Circuit')).toContain('Researching');
		expect(await row('Quiet Circuit')).not.toContain(tour);
	});

	it.each([
		['Search again', { outcome: 'nothing_found', note: 'Nothing else.' }],
		['Not this band', found('other', '33333333-2222-4333-8444-555555555555')],
	])('keeps a page that was approved again, also through "%s"', async (_button, next) => {
		await answer();
		await press('Quiet Circuit', 'search');
		await press('Quiet Circuit', 'approve-page', tour);
		await answer(next);
		await press('Quiet Circuit', 'search');
		expect(await approved()).toEqual([tour]);
		expect((await nextJob(env))!.input.rejected).toMatchObject({ pages: expect.not.arrayContaining([tour]) });
	});

	it('keeps a page that was approved again, also when a later search suggests it too', async () => {
		await answer();
		await press('Quiet Circuit', 'search');
		await press('Quiet Circuit', 'approve-page', tour);
		await answer({ outcome: 'nothing_found', note: 'Nothing else.' });
		await press('Quiet Circuit', 'search');
		const other = found('other', '33333333-2222-4333-8444-555555555555');
		await answer({ ...other, pages: [...other.pages, found().pages[1]] });
		await press('Quiet Circuit', 'search');
		expect(await approved()).toEqual([tour]);
		expect((await nextJob(env))!.input.rejected).toMatchObject({ pages: expect.not.arrayContaining([tour]) });
	});

	it.each(['nothing_found', 'could_not_complete'])('can follow %s', async (outcome) => {
		await answer({ outcome, note: 'Nothing loaded.' });
		await press('Quiet Circuit', 'search');
		expect(await row('Quiet Circuit')).toContain('Researching');
		expect((await nextJob(env))!.input).toMatchObject({ name: 'Quiet Circuit' });
	});

	it('can follow research that never finished', async () => {
		for (let attempt = 0; attempt < 3; attempt++) {
			await nextJob(env);
			now += JOB_MS;
		}
		await press('Quiet Circuit', 'search');
		expect(await row('Quiet Circuit')).toContain('Researching');
		expect(await nextJob(env)).not.toBeNull();
	});
});

describe('a pasted link', () => {
	beforeEach(() => pick('Quiet Circuit'));

	it('counts as approved, and the app says it opened', async () => {
		expect(await add('Quiet Circuit', 'https://venue.example.com/list#top')).toBe('opened');
		expect(await approved()).toEqual(['https://venue.example.com/list']);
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
		expect(await approved()).toEqual(['https://venue.example.com/list']);
		expect(fetched.length).toBeLessThanOrEqual(6);
		expect(await row('Quiet Circuit')).toContain('Could not be opened');
	});

	it('is not refused for a redirect to a very long public address', async () => {
		web = (url) =>
			url.endsWith('/list')
				? new Response(null, { status: 302, headers: { location: `/consent?return=${'x'.repeat(520)}` } })
				: new Response('ok', { headers: { 'content-type': 'text/html' } });
		expect(await add('Quiet Circuit', 'https://venue.example.com/list')).toBe('opened');
		expect(await approved()).toEqual(['https://venue.example.com/list']);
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
	it.each([
		'https://example.com',
		'http://www.example.org/tour?city=1',
		'https://bücher.example.net/',
		'https://example.com:443/',
		`https://пример.example.com/${'ж'.repeat(400)}?q=ж ж#ж`,
	])('is accepted, and again as it is stored: %s', (url) => {
		const stored = publicUrl(url);
		expect(stored).not.toBeNull();
		expect(publicUrl(stored!)).toBe(stored);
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
	])('is refused: %s', (url) => expect(publicUrl(url)).toBeNull());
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
		expect(await reasons()).toEqual(ONLY_UNOPENED);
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
				return { used: { DB: { prepare } } as unknown as Env, restore: () => {} };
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
