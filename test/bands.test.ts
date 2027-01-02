import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { testDatabase } from './database';

const SITE = 'https://raresp.net/concerts';
let env: Env;
let dispose: () => Promise<void>;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB, SPOTIFY_CLIENT_ID: 'test-client', SPOTIFY_CLIENT_SECRET: 'test-secret' } as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

// Invented artists behind a faked Spotify: one followed, one in each top list, one only saved.
const followed = { id: 'follow1', name: 'Quiet Circuit' };
const year = { id: 'year1', name: 'Soft Relay' };
const half = { id: 'half1', name: 'Glass <Choir>' };
const saved = { id: 'saved1', name: 'Night Atlas' };
let searches: URL[];
// What the faked Spotify lists as followed, and the status with which it refuses the saved songs.
let following: { id: string; name: string }[];
let refusal: number;
let searchAnswer: () => Response;
// The releases of each artist, by ID. An artist that is not here is refused.
let releases: Record<string, { name: string; release_date: string }[]>;
let releasesAsked: string[];
const found = (...items: { id: string; name: string }[]) => () => Response.json({ artists: { items } });

beforeEach(async () => {
	searches = [];
	following = [followed];
	refusal = 0;
	searchAnswer = found();
	releases = {};
	releasesAsked = [];
	for (const table of ['users', 'sessions', 'imports', 'spotify_artists', 'offered', 'artists', 'watches']) {
		await env.DB.prepare(`DELETE FROM ${table}`).run();
	}
	vi.stubGlobal('fetch', async (input: string) => {
		const url = new URL(input);
		if (url.hostname === 'accounts.spotify.com') return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
		if (url.pathname === '/v1/me') return Response.json({ id: 'listener' });
		if (url.pathname === '/v1/me/following') return Response.json({ artists: { items: following, cursors: { after: null } } });
		if (url.pathname === '/v1/me/top/artists') {
			const items = url.searchParams.get('offset') === '0' ? [url.searchParams.get('time_range') === 'long_term' ? year : half] : [];
			return Response.json({ items, total: 1 });
		}
		if (url.pathname === '/v1/search') {
			searches.push(url);
			return searchAnswer();
		}
		const artist = /^\/v1\/artists\/(\w+)\/albums$/.exec(url.pathname)?.[1];
		if (artist) {
			releasesAsked.push(artist);
			return releases[artist] ? Response.json({ items: releases[artist] }) : new Response('', { status: 500 });
		}
		if (refusal) return new Response('', { status: refusal });
		return Response.json({ items: [{ track: { artists: [saved, followed] } }], total: 1, next: null });
	});
});

const send = (address: string, init?: RequestInit) => app.fetch(new Request(address, init), env);

/** Connects a new browser and returns what it sends along. */
async function connect() {
	const login = await send(`${SITE}/spotify/login`);
	const state = new URL(login.headers.get('location')!).searchParams.get('state');
	const back = await send(`${SITE}/spotify/callback?code=c&state=${state}`, {
		headers: { cookie: login.headers.get('set-cookie')!.split(';')[0] },
	});
	const session = back.headers.getSetCookie().find((value) => value.startsWith('session='))!;
	return { cookie: session.split(';')[0], origin: 'https://raresp.net' };
}

type Browser = Awaited<ReturnType<typeof connect>>;

async function read(headers: Browser) {
	let goto: string | undefined;
	while (!goto) ({ goto } = await (await send(`${SITE}/spotify/import`, { method: 'POST', headers })).json<{ goto?: string }>());
	return goto;
}

async function connected() {
	const headers = await connect();
	await read(headers);
	return headers;
}

const show = async (path: string, headers: Browser) => (await send(SITE + path, { headers })).text();

const post = (path: string, headers: Record<string, string>, fields: [string, string | number][]) =>
	send(SITE + path, { method: 'POST', headers, body: new URLSearchParams(fields.map(([k, v]) => [k, String(v)])) });

/** What the choose screen sends for one ticked band. */
const pick = (artist: { id: string; name: string }, volume: number, was = volume): [string, string | number][] => [
	['pick', artist.id],
	[`name:${artist.id}`, artist.name],
	[`volume:${artist.id}`, volume],
	[`was:${artist.id}`, was],
];

const watches = async () =>
	(
		await env.DB.prepare(
			'SELECT spotify_id, name, volume, set_by_hand FROM watches JOIN artists ON id = artist_id ORDER BY volume DESC',
		).all()
	).results;

const rows = (html: string) => [...html.matchAll(/<li class="row" data-id="(\w+)"[\s\S]*?<\/li>/g)];

describe('choosing bands', () => {
	it('comes right after the first reading', async () => {
		expect(await read(await connect())).toBe('/concerts/choose');
	});

	it('lists followed and most played artists once each, loudest first, nothing ticked', async () => {
		const html = await show('/choose', await connected());
		// follow1: 1 saved song. year1: rank 1 for the year. half1: rank 1 for six months.
		expect(rows(html).map((row) => row[1])).toEqual(['year1', 'half1', 'follow1']);
		expect(html).not.toContain('Night Atlas');
		expect(html).not.toMatch(/type="checkbox"[^>]* checked/);
		expect(html).toContain('Glass &lt;Choir&gt;');
		expect(html).not.toContain('<Choir>');
		expect(html).toContain('#1 this year');
		expect(html).toContain('#1 in six months');
		expect(html).toContain('1 saved song<');
	});

	it('tags only the followed artists', async () => {
		const html = await show('/choose', await connected());
		expect(rows(html).map((row) => [row[1], row[0].includes('>Followed</span>')])).toEqual([
			['year1', false],
			['half1', false],
			['follow1', true],
		]);
	});

	it('saves the ticked bands, and says which volumes the person set', async () => {
		const headers = await connected();
		const response = await post('/choose', headers, [...pick(year, 68), ...pick(followed, 80, 38), ['volume:half1', 59]]);
		expect(response.headers.get('location')).toBe('/concerts/bands');
		expect(await watches()).toEqual([
			{ spotify_id: 'follow1', name: 'Quiet Circuit', volume: 80, set_by_hand: 1 },
			{ spotify_id: 'year1', name: 'Soft Relay', volume: 68, set_by_hand: 0 },
		]);
		expect(rows(await show('/choose', headers)).map((row) => row[1])).toEqual(['half1']);
	});

	it('never changes the volume of a band that is already watched', async () => {
		const headers = await connected();
		await post('/choose', headers, pick(year, 90, 68));
		await post('/choose', headers, pick(year, 10, 68));
		expect(await watches()).toMatchObject([{ volume: 90 }]);
	});

	it('leaves out a volume that is not from 0 to 100', async () => {
		const headers = await connected();
		await post('/choose', headers, [...pick(year, 101), ...pick(half, -1), ['pick', 'follow1']]);
		expect(await watches()).toEqual([]);
	});

	it('takes no change from another site or without a connection', async () => {
		const headers = await connected();
		expect((await post('/choose', { ...headers, origin: 'https://other.example.com' }, pick(year, 68))).status).toBe(404);
		const ended = await post('/choose', { origin: headers.origin }, pick(year, 68));
		// A plain form sends this one, so the browser must land on a page.
		expect([ended.status, ended.headers.get('location')]).toEqual([303, '/concerts']);
		expect((await post('/bands/remove', { origin: headers.origin }, [['id', 1]])).status).toBe(401);
		expect(await watches()).toEqual([]);
	});
});

describe('the Bands page', () => {
	it('keeps the bands for another browser, also while the library is read again', async () => {
		const first = await connected();
		await post('/choose', first, [...pick(year, 68), ...pick(followed, 80, 38)]);
		const second = await connect();
		const during = await show('/bands', second);
		expect(rows(during).map((row) => row[0].match(/value="(\d+)"/)![1])).toEqual(['80', '68']);
		// Looked for in the row: the script holds the text for every volume.
		const loudest = rows(during)[0][0];
		expect(loudest).toContain('<span class="tip" aria-hidden="true">Checked every 2 days</span>');
		expect(loudest).toContain('aria-valuetext="80. Checked every 2 days"');
		// Every connection after the first reads again, and then offers only what is new.
		expect(await read(second)).toBe('/concerts/choose?new');
		expect(await show('/bands', second)).toContain('Soft Relay');
	});

	/** Each header with the explanation that describes it. */
	const headers = (html: string) =>
		[...html.matchAll(/<button type="button" aria-describedby="([\w-]+)">([^<]+)<\/button><span class="explain" role="tooltip" id="\1">([^<]+)</g)].map((found) => [found[2], found[3]]);

	it('explains each column, to a keyboard and a screen reader too', async () => {
		const browser = await connected();
		expect(headers(await show('/choose', browser))).toEqual([
			['Artist', 'Tick the bands you want to watch.'],
			['Why', 'Why it is suggested: your saved songs and most played artists.'],
			['Starting volume', 'Worked out from your listening. You can change it later.'],
		]);
		await post('/choose', browser, pick(year, 68));
		const html = await show('/bands', browser);
		expect(headers(html)).toEqual([
			['Artist', "Click a row to see the band's pages."],
			['Next concert', 'The next date found. Before that, how far the search is.'],
			['Volume', 'How often the band is checked, from every 90 days to every day. The speaker mutes it.'],
		]);
		expect(html).not.toMatch(/class="columns[^>]*aria-hidden/);
	});

	it('removes with an X that says what it removes, and keeps a closed panel out of reach', async () => {
		const browser = await connected();
		await post('/choose', browser, pick(year, 68));
		const closed = await show('/bands', browser);
		expect(closed).toMatch(/<button type="button" class="x remove" aria-label="Remove Soft Relay" title="Remove"><svg/);
		expect(closed).toMatch(/<div class="fold" id="detail-\d+" inert>/);
		const id = closed.match(/id="band-(\d+)"/)![1];
		expect(await show(`/bands?open=${id}`, browser)).toMatch(/<div class="fold" id="detail-\d+">/);
	});

	it('asks in its own panel before it removes a band, and never with a pop-up', async () => {
		const browser = await connected();
		await post('/choose', browser, pick(year, 68));
		const html = await show('/bands', browser);
		expect(html.match(/<dialog /g)).toHaveLength(1);
		expect(html).toContain('Checks and emails for it stop. If you add it again, its pages are still here, but its volume starts over.');
		expect(html).toContain('<button class="button" value="stop">Stop watching</button>');
		expect(html).toContain('<button class="plain" value="keep">Keep</button>');
		// The name goes in as text, so that no name can become HTML.
		expect(html).toContain("getElementById('ask-title').textContent = 'Stop watching '");
		expect(html).toContain("ask.querySelector('[value=keep]').focus()");
		expect(html).not.toMatch(/\b(confirm|alert|prompt)\(/);
	});

	it('changes a volume and removes a band', async () => {
		const headers = await connected();
		await post('/choose', headers, [...pick(year, 68), ...pick(followed, 38)]);
		const { id } = (await env.DB.prepare("SELECT id FROM artists WHERE spotify_id = 'year1'").first<{ id: number }>())!;
		expect((await post('/bands/volume', headers, [['id', id], ['volume', 5]])).status).toBe(204);
		expect(await watches()).toMatchObject([{ volume: 38 }, { spotify_id: 'year1', volume: 5, set_by_hand: 1 }]);
		expect((await post('/bands/volume', headers, [['id', id], ['volume', 'loud']])).status).toBe(400);
		expect((await post('/bands/remove', headers, [['id', id]])).status).toBe(204);
		expect(await watches()).toMatchObject([{ spotify_id: 'follow1' }]);
		// Another tab still shows the removed band: nothing is saved, and it must not say so.
		expect((await post('/bands/volume', headers, [['id', id], ['volume', 40]])).status).toBe(404);
	});
});

describe('muting a band', () => {
	it('is kept after a reload, apart from the volume, and is undone with the same volume', async () => {
		const headers = await connected();
		await post('/choose', headers, pick(year, 68));
		const { id } = (await env.DB.prepare("SELECT id FROM artists WHERE spotify_id = 'year1'").first<{ id: number }>())!;
		const row = async () => rows(await show('/bands', headers))[0][0];
		const muted = async () => (await env.DB.prepare('SELECT volume, muted FROM watches').first())!;
		// A button with a name and a state, so that the keyboard and a screen reader can use it.
		expect(await row()).toContain('<button type="button" class="speaker" aria-pressed="false" aria-label="Mute Soft Relay">');
		expect(await row()).toContain('data-level="3"');

		expect((await post('/bands/mute', headers, [['id', id], ['muted', 1]])).status).toBe(204);
		expect(await muted()).toEqual({ volume: 68, muted: 1 });
		expect(await row()).toContain('aria-pressed="true"');
		expect(await row()).toMatch(/<input type="range"[^>]* value="68" disabled [^>]*aria-valuetext="68. Muted: not checked"/);
		expect(await row()).toContain('data-muted');

		expect((await post('/bands/mute', headers, [['id', id], ['muted', 0]])).status).toBe(204);
		expect(await muted()).toEqual({ volume: 68, muted: 0 });
		expect(await row()).not.toContain('disabled');
	});

	it('is not the same as a volume of 0', async () => {
		const headers = await connected();
		await post('/choose', headers, pick(year, 0, 68));
		const html = rows(await show('/bands', headers))[0][0];
		expect(html).toContain('data-level="0"');
		expect(html).toContain('aria-pressed="false"');
		expect(html).toContain('Checked every 90 days');
	});

	it.each([
		[1, 1],
		[33, 1],
		[34, 2],
		[66, 2],
		[67, 3],
		[100, 3],
	])('shows at volume %i a speaker with %i lines, and no button before the band is watched', async (volume, lines) => {
		const headers = await connected();
		await post('/choose', headers, pick(year, volume, 68));
		expect(rows(await show('/bands', headers))[0][0]).toContain(`data-level="${lines}"`);
		expect(await show('/choose', headers)).toContain('<span class="speaker">');
	});

	it('refuses a band that is not watched, and a value that is neither', async () => {
		const headers = await connected();
		expect((await post('/bands/mute', headers, [['id', 99], ['muted', 1]])).status).toBe(404);
		expect((await post('/bands/mute', headers, [['id', 99], ['muted', 'yes']])).status).toBe(400);
	});
});

describe('adding a band by name', () => {
	const add = async (headers: Browser, name: string) => (await post('/choose/add', headers, [['name', name]])).json();

	it('takes the artist Spotify knows by exactly that name, to start at 50', async () => {
		const headers = await connected();
		searchAnswer = found({ id: 'other', name: 'Paper Satellites Tribute' }, { id: 'paper', name: 'Paper Satellites' });
		expect(await add(headers, '  paper satellites ')).toEqual({ add: { id: 'paper', name: 'Paper Satellites', volume: 50 } });
		expect(Object.fromEntries(searches[0].searchParams)).toEqual({ q: 'paper satellites', type: 'artist', limit: '10' });
		// Nothing is watched before "Start watching".
		expect(await watches()).toEqual([]);
	});

	it('offers what Spotify found when no name is the same', async () => {
		const headers = await connected();
		searchAnswer = found({ id: 'a', name: 'Low Lanterns' }, { id: 'b', name: 'Lower Lantern' });
		expect(await add(headers, 'lanterns')).toEqual({
			choices: [
				{ id: 'a', name: 'Low Lanterns', volume: 50 },
				{ id: 'b', name: 'Lower Lantern', volume: 50 },
			],
		});
	});

	it('says when there is nothing to add', async () => {
		const headers = await connected();
		expect(await add(headers, 'Nobody At All')).toEqual({ message: 'Spotify knows no artist by that name.' });
		await post('/choose', headers, pick(year, 68));
		expect(await add(headers, 'soft relay')).toEqual({ message: 'You already watch Soft Relay.' });
	});

	it('does not offer a band that is already watched', async () => {
		const headers = await connected();
		await post('/choose', headers, pick(year, 68));
		searchAnswer = found(year, { id: 'b', name: 'Soft Relays' });
		expect(await add(headers, 'relay')).toEqual({ choices: [{ id: 'b', name: 'Soft Relays', volume: 50 }] });
		searchAnswer = found(year);
		expect(await add(headers, 'relay')).toEqual({ message: 'You already watch Soft Relay.' });
	});

	it('says when Spotify cannot be asked, and ends a refused connection', async () => {
		const headers = await connected();
		searchAnswer = () => new Response('', { status: 429, headers: { 'retry-after': '7' } });
		expect(await add(headers, 'Anything')).toEqual({ message: 'Spotify is busy. Try again in a moment.' });
		searchAnswer = () => new Response('', { status: 401 });
		expect(await add(headers, 'Anything')).toEqual({ goto: '/concerts?problem=expired' });
		expect((await post('/choose/add', headers, [['name', 'Anything']])).status).toBe(401);
	});
});

describe('two artists with the same name', () => {
	const add = async (headers: Browser, name: string) => (await post('/choose/add', headers, [['name', name]])).json();
	const first = { id: 'paper1', name: 'Paper Satellites' };
	const second = { id: 'paper2', name: 'Paper Satellites' };
	const both = () => {
		searchAnswer = found(first, second, { id: 'tribute', name: 'Paper Satellites Tribute' });
		releases = {
			paper1: [
				{ name: 'Older One', release_date: '2019' },
				{ name: 'Night Tide', release_date: '2024-05-03' },
			],
			paper2: [{ name: 'Salt Road', release_date: '2016-11' }],
		};
	};
	const choices = [
		{ ...first, volume: 50, release: 'Night Tide (2024)' },
		{ ...second, volume: 50, release: 'Salt Road (2016)' },
	];

	it('are both offered, each with a release, and no artist of another name', async () => {
		const headers = await connected();
		both();
		expect(await add(headers, 'paper satellites')).toEqual({
			message: 'Spotify has 2 artists called Paper Satellites. Which one?',
			choices,
		});
		expect(releasesAsked).toEqual(['paper1', 'paper2']);
	});

	it.each([
		['the first', [first]],
		['the second', [second]],
		['both together', [first, second]],
	])('can be added: %s', async (_, picked) => {
		const headers = await connected();
		await post(
			'/choose',
			headers,
			picked.flatMap((artist) => pick(artist, 50)),
		);
		expect((await watches()).map((row) => row.spotify_id).sort()).toEqual(picked.map((artist) => artist.id));
	});

	it('leaves the other one to add when one is watched', async () => {
		const headers = await connected();
		both();
		await post('/choose', headers, pick(first, 50));
		expect(await add(headers, 'Paper Satellites')).toEqual({
			message: 'You already watch one Paper Satellites. Spotify has another artist of that name.',
			choices: [choices[1]],
		});
		await post('/choose', headers, pick(second, 50));
		expect(await watches()).toHaveLength(2);
		expect(await add(headers, 'Paper Satellites')).toEqual({ message: 'You already watch Paper Satellites.' });
	});

	it('offers both when one is listed as a suggestion', async () => {
		const headers = await connected();
		const other = { id: 'year2', name: year.name };
		searchAnswer = found(year, other);
		expect(await add(headers, year.name)).toMatchObject({ choices: [{ id: 'year1' }, { id: 'year2' }] });
		await post('/choose', headers, [...pick(year, 68), ...pick(other, 50)]);
		expect(await watches()).toHaveLength(2);
	});

	it('are offered without a release when Spotify does not give it', async () => {
		const headers = await connected();
		searchAnswer = found(first, second);
		expect(await add(headers, 'Paper Satellites')).toMatchObject({
			choices: [
				{ id: 'paper1', name: 'Paper Satellites', volume: 50 },
				{ id: 'paper2', name: 'Paper Satellites', volume: 50 },
			],
		});
	});

	it('does not count an accent as the same name', async () => {
		const headers = await connected();
		searchAnswer = found({ id: 'accent', name: 'Maná' }, { id: 'plain', name: 'Mana' });
		expect(await add(headers, 'mana')).toEqual({ add: { id: 'plain', name: 'Mana', volume: 50 } });
		await post('/choose', headers, pick({ id: 'plain', name: 'Mana' }, 50));
		expect(await add(headers, 'Maná')).toEqual({ add: { id: 'accent', name: 'Maná', volume: 50 } });
		expect(releasesAsked).toEqual([]);
	});
});

describe('the choose screen with nothing left to suggest', () => {
	it('says so, and still adds a band by name', async () => {
		const headers = await connected();
		expect(await show('/choose', headers)).not.toContain('Nothing left to suggest.');
		await post('/choose', headers, [...pick(year, 68), ...pick(half, 59), ...pick(followed, 38)]);
		const html = await show('/choose', headers);
		expect(rows(html)).toEqual([]);
		expect(html).toContain('<p id="none">Nothing left to suggest.');
		expect(html).toContain('<form id="add">');
		expect(html).toContain('<template id="row">');

		const added = { id: 'paper', name: 'Paper Satellites' };
		searchAnswer = found(added);
		expect(await (await post('/choose/add', headers, [['name', added.name]])).json()).toEqual({ add: { ...added, volume: 50 } });
		await post('/choose', headers, pick(added, 50));
		expect(await watches()).toHaveLength(4);
	});
});

describe('syncing Spotify again', () => {
	const fresh = { id: 'fresh1', name: 'Paper Harbor' };
	const sync = (headers: Browser) => post('/sync', headers, []);
	const step = async (headers: Browser) =>
		(await send(`${SITE}/spotify/import`, { method: 'POST', headers })).json<{ goto?: string; message?: string }>();
	const listed = async (headers: Browser, path = '/choose?new') => rows(await show(path, headers)).map((row) => row[1]);
	const everything = async () =>
		(await env.DB.prepare('SELECT * FROM watches ORDER BY artist_id').all()).results;

	/** Connected, watching one band at a volume of their own, and muted. */
	async function watching() {
		const headers = await connected();
		await post('/choose', headers, pick(year, 90, 68));
		await env.DB.prepare('UPDATE watches SET muted = 1').run();
		return headers;
	}

	it('offers only a newly followed artist, with a link to all suggestions', async () => {
		const headers = await watching();
		following = [followed, fresh];
		expect((await sync(headers)).headers.get('location')).toBe('/concerts/choose');
		expect(await read(headers)).toBe('/concerts/choose?new');
		expect(await listed(headers)).toEqual(['fresh1']);
		expect(await show('/choose?new', headers)).toContain('href="/concerts/choose">Show all suggestions</a>');
		expect((await listed(headers, '/choose')).sort()).toEqual(['follow1', 'fresh1', 'half1']);
	});

	it('removes no band and changes no volume or mute', async () => {
		const headers = await watching();
		await post('/choose', headers, pick(followed, 38));
		const before = await everything();
		following = [];
		await sync(headers);
		await read(headers);
		expect(await everything()).toEqual(before);
	});

	it('says in one sentence that there is nothing new', async () => {
		const headers = await watching();
		await sync(headers);
		await read(headers);
		const html = await show('/choose?new', headers);
		expect(rows(html)).toEqual([]);
		expect(html).toContain('Nothing new since your last sync.');
		expect(html).toContain('href="/concerts/bands">Back to Bands</a>');
	});

	it('keeps what was offered when a sync stops half way and is started again', async () => {
		const headers = await watching();
		following = [followed, fresh];
		await sync(headers);
		refusal = 500;
		await step(headers);
		await step(headers);
		expect((await step(headers)).message).toBeTruthy();

		const bands = await show('/bands', headers);
		expect(bands).toContain('Soft Relay');
		expect(bands).toContain('A Spotify sync is unfinished.');
		expect(bands).not.toContain('action="/concerts/sync"');
		expect(await show('', headers)).not.toContain('id="progress"');

		// Pressed again, from a page that was still open: it carries on.
		await sync(headers);
		refusal = 0;
		await read(headers);
		expect(await listed(headers)).toEqual(['fresh1']);
	});

	it('keeps what was offered when the login expires and Spotify is connected again', async () => {
		const headers = await watching();
		following = [followed, fresh];
		await sync(headers);
		await step(headers);
		refusal = 401;
		await step(headers);
		expect((await step(headers)).goto).toBe('/concerts?problem=expired');

		refusal = 0;
		const again = await connected();
		expect(await listed(again)).toEqual(['fresh1']);
	});

	it('takes a doubled press as one sync', async () => {
		const headers = await watching();
		following = [followed, fresh];
		await Promise.all([sync(headers), sync(headers)]);
		await read(headers);
		expect(await listed(headers)).toEqual(['fresh1']);
	});

	it('takes no sync from another site', async () => {
		const headers = await watching();
		expect((await sync({ ...headers, origin: 'https://other.example.com' })).status).toBe(404);
		expect(await show('/bands', headers)).toContain('action="/concerts/sync"');
	});
});
