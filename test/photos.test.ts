import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { fetchPhotos, photoOf, PHOTOS_PER_RUN } from '../src/photos';
import { hash } from '../src/session';
import { testDatabase } from './database';

const SITE = 'https://raresp.net/concerts';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 1);
const address = (name: string) => `https://i.scdn.co/image/${name}`;
const sizes = (name: string, ...sides: number[]) => sides.map((side) => ({ url: address(`${name}-${side}`), width: side, height: side }));

let env: Env;
let dispose: () => Promise<void>;
let calls: string[];
let answer: (id: string) => Response;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB, SPOTIFY_CLIENT_ID: 'test-client', SPOTIFY_CLIENT_SECRET: 'test-secret' } as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	for (const table of ['users', 'sessions', 'imports', 'spotify_artists', 'artists', 'watches', 'jobs']) {
		await env.DB.prepare(`DELETE FROM ${table}`).run();
	}
	calls = [];
	answer = (id) => Response.json({ images: sizes(id, 640, 320, 160) });
	vi.useFakeTimers({ toFake: ['Date'], now: NOW });
	vi.stubGlobal('fetch', async (input: string) => {
		const url = new URL(input);
		if (url.hostname === 'accounts.spotify.com') return new Response('', { status: 400 });
		calls.push(url.pathname);
		return answer(url.pathname.split('/').at(-1)!);
	});
});

const connect = (expires = NOW + 365 * DAY) =>
	env.DB.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').bind('listener', 'a', 'r', expires).run();

async function band(id: number, watched = true, spotifyId: string | null = `band${id}`) {
	await env.DB.prepare('INSERT INTO artists (id, spotify_id, name) VALUES (?, ?, ?)').bind(id, spotifyId, `Invented Band ${id}`).run();
	if (watched) await env.DB.prepare('INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES (?, ?, ?, ?)').bind('listener', id, 50, 0).run();
}

const bands = async (count: number) => {
	for (let id = 1; id <= count; id++) await band(id);
};

const photo = (id: number) => env.DB.prepare('SELECT photo FROM artists WHERE id = ?').bind(id).first<string | null>('photo');

/** One run of the clock, so many minutes later. */
async function run(minutes = 1) {
	vi.advanceTimersByTime(minutes * 60_000);
	const before = calls.length;
	await fetchPhotos(env);
	return calls.slice(before);
}

describe('which photo address is kept', () => {
	it.each([
		['the smallest that is sharp enough', sizes('a', 640, 320, 160), 'a-160'],
		['one that is not too small', sizes('a', 640, 320, 64), 'a-320'],
		['the largest when all are small', sizes('a', 64, 100), 'a-100'],
		['the only one', sizes('a', 640), 'a-640'],
		['one that is wide enough on both sides', [{ url: address('wide'), width: 400, height: 100 }, ...sizes('a', 320)], 'a-320'],
		['the first, which Spotify lists widest, without sizes', [{ url: address('first'), width: null, height: null }, { url: address('second') }], 'first'],
	])('takes %s', (_name, images, kept) => {
		expect(photoOf(images)).toBe(address(kept));
	});

	it.each([
		['no list', undefined],
		['an empty list', []],
		['plain http', [{ url: 'http://i.scdn.co/image/a', width: 160, height: 160 }]],
		['another server', [{ url: 'https://example.com/image/a', width: 160, height: 160 }]],
		['a server that only looks like it', [{ url: 'https://i.scdn.co.example.com/a' }, { url: 'https://i.scdn.co@example.com/a' }]],
		['a port or a password', [{ url: 'https://i.scdn.co:8443/a' }, { url: 'https://me:x@i.scdn.co/a' }]],
		['something that is no address', [{ url: 'javascript:alert(1)' }, { url: 'i.scdn.co/a' }, {}]],
	])('keeps none from %s', (_name, images) => {
		expect(photoOf(images as Parameters<typeof photoOf>[0])).toBeNull();
	});

	it('passes over an unusable address for a usable one', () => {
		expect(photoOf([{ url: 'https://example.com/a', width: 160, height: 160 }, ...sizes('a', 640)])).toBe(address('a-640'));
	});
});

describe('asking Spotify for the photos of watched bands', () => {
	beforeEach(() => connect());

	it('asks for a few in each run, until all have one', async () => {
		await bands(PHOTOS_PER_RUN + 2);
		expect(await run()).toHaveLength(PHOTOS_PER_RUN);
		expect(await run()).toHaveLength(2);
		expect(await run()).toEqual([]);
		expect(await photo(1)).toBe(address('band1-160'));
		expect(await photo(PHOTOS_PER_RUN + 2)).toBe(address(`band${PHOTOS_PER_RUN + 2}-160`));
	});

	it('asks one artist at a time', async () => {
		await band(1);
		expect(await run()).toEqual(['/v1/artists/band1']);
	});

	it('leaves out bands that nobody watches, that Spotify does not know, or that have both photos', async () => {
		await band(1, false);
		await band(2, true, null);
		await band(3);
		await env.DB.prepare('UPDATE artists SET photo = ?1, square = ?1 WHERE id = 3').bind(address('kept')).run();
		expect(await run()).toEqual([]);
	});

	it('is what the run of every minute does', async () => {
		await band(1);
		await app.scheduled({} as ScheduledController, env);
		expect(await photo(1)).toBe(address('band1-160'));
	});

	it.each([
		['has no photo', () => Response.json({ images: [] })],
		['is unknown to Spotify', () => new Response('', { status: 404 })],
		['has an ID that Spotify refuses', () => new Response('', { status: 400 })],
	])('asks again only after a month about an artist that %s', async (_name, response) => {
		await band(1);
		answer = response;
		expect(await run()).toHaveLength(1);
		expect(await run()).toEqual([]);
		expect(await run(29 * 24 * 60)).toEqual([]);
		expect(await run(2 * 24 * 60)).toHaveLength(1);
	});

	it.each([
		['Spotify fails', () => new Response('', { status: 500 })],
		['the connection fails', () => { throw new TypeError('network'); }],
		['the answer is no JSON', () => new Response('<html>')],
	])('goes on to the other bands when %s, and asks again after a day', async (_name, response) => {
		await bands(2);
		answer = (id) => (id === 'band1' ? response() : Response.json({ images: sizes(id, 160) }));
		expect(await run()).toHaveLength(2);
		expect(await photo(2)).toBe(address('band2-160'));
		expect(await run(23 * 60)).toEqual([]);
		expect(await run(2 * 60)).toEqual(['/v1/artists/band1']);
	});

	it.each([
		['a long rate limit', () => new Response('', { status: 429, headers: { 'retry-after': '600' } }), 9, 2],
		['a used up quota', () => new Response('{"reason":"QUOTA_EXCEEDED"}', { status: 429 }), 23 * 60, 2 * 60],
		['a refused login', () => new Response('', { status: 403 }), 59, 2],
	])('stops the run and waits after %s', async (_name, response, before, after) => {
		await bands(8);
		answer = response;
		expect(await run()).toHaveLength(1);
		answer = (id) => Response.json({ images: sizes(id, 160) });
		expect(await run(before)).toEqual([]);
		expect(await run(after)).toHaveLength(PHOTOS_PER_RUN);
	});

	it('keeps the photos read before a rate limit, and carries on a minute after a short one', async () => {
		await bands(3);
		answer = (id) => (id === 'band2' ? new Response('', { status: 429, headers: { 'retry-after': '5' } }) : Response.json({ images: sizes(id, 160) }));
		expect(await run()).toHaveLength(2);
		expect(await photo(1)).toBe(address('band1-160'));
		answer = (id) => Response.json({ images: sizes(id, 160) });
		expect(await run()).toEqual(['/v1/artists/band2', '/v1/artists/band3']);
	});
});

it('waits an hour when no login can be renewed', async () => {
	await connect(NOW);
	await band(1);
	let renewals = 0;
	vi.stubGlobal('fetch', async () => {
		renewals++;
		return new Response('', { status: 400 });
	});
	await run();
	await run();
	expect(renewals).toBe(1);
	await run(61);
	expect(renewals).toBe(2);
});

it('asks nothing while nobody is connected', async () => {
	await band(1);
	expect(await run()).toEqual([]);
});

describe('the photo in a row', () => {
	const COOKIE = 'invented-session';

	beforeEach(async () => {
		await connect();
		await env.DB.prepare("INSERT OR IGNORE INTO people VALUES ('Rareș', 'listener')").run();
		await env.DB.prepare('INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)').bind(await hash(COOKIE), 'listener', NOW + DAY).run();
	});

	const send = (path: string, init: RequestInit = {}) =>
		app.fetch(new Request(SITE + path, { ...init, headers: { cookie: `session=${COOKIE}`, origin: 'https://raresp.net' } }), env);
	const read = async (path: string) => (await send(path)).text();
	const rows = (html: string) => html.split('<li class="row"').slice(1).map((row) => row.split('</li>')[0]);
	const offer = (id: string, found: string | null) =>
		env.DB.prepare('INSERT INTO spotify_artists VALUES (?, ?, ?, 1, NULL, NULL, 0, ?)').bind('listener', id, `Band ${id}`, found).run();

	const tile = (found: string | null) => (found ? `<span class="photo" data-photo="${found}"></span>` : '<span class="photo none"></span>');

	it('is offered in Choose bands, where a click on it ticks the band, and no square without it', async () => {
		await offer('a', address('a-160'));
		await offer('b', null);
		const [a, b] = rows(await read('/choose'));
		expect(a).toContain(`<label class="pick" for="pick-a">${tile(address('a-160'))}<span class="name">`);
		expect(b).toContain(`<label class="pick" for="pick-b">${tile(null)}<span class="name">`);
		expect(a).not.toContain('open.spotify.com');
	});

	it('is escaped', async () => {
		await offer('a', 'https://i.scdn.co/a"><script>');
		const [a] = rows(await read('/choose'));
		expect(a).toContain('data-photo="https://i.scdn.co/a&quot;&gt;&lt;script&gt;"');
	});

	it('goes along when the band is watched, and shows in Bands after Spotify is read anew', async () => {
		await offer('a', address('a-160'));
		await send('/choose', { method: 'POST', body: new URLSearchParams({ pick: 'a', 'name:a': 'Band a', 'volume:a': '50', 'was:a': '50' }) });
		await env.DB.prepare('DELETE FROM spotify_artists').run();
		const [row] = rows(await read('/bands'));
		expect(row).toContain(tile(address('a-160')));
		// Once more, for the largest square. The thumbnail's address stays.
		expect(await run()).toEqual(['/v1/artists/a']);
		expect(await run()).toEqual([]);
		expect(rows(await read('/bands'))[0]).toContain(tile(address('a-160')));
	});

	const set = (id: number, found: string | null, after: number) =>
		env.DB.prepare('UPDATE artists SET photo = ?, photo_after = ? WHERE id = ?').bind(found, after, id).run();

	/** Bands 1 to 5: waiting, with a photo, without one at Spotify, unknown to Spotify, and not watched. */
	async function fiveBands() {
		await band(1);
		await band(2);
		await band(3);
		await band(4, true, null);
		await band(5, false);
		await set(2, address('two'), 0);
		await set(3, null, NOW + 30 * DAY);
		await set(5, address('five'), 0);
	}

	it('waits in Bands while the address may still come, and leaves no square when there is none', async () => {
		await fiveBands();
		const html = await read('/bands');
		const row = (id: number) => rows(html).find((row) => row.includes(`data-id="${id}"`));
		expect(row(1)).toContain('<span class="photo" data-wait></span>');
		expect(row(2)).toContain(tile(address('two')));
		expect(row(3)).toContain(tile(null));
		expect(row(4)).toContain(tile(null));
	});

	const states = async (...ids: (number | string)[]) => (await send(`/bands/photos?${ids.map((id) => `id=${id}`).join('&')}`)).json();

	it('tells the page which have a photo, which wait and which have none, without asking Spotify', async () => {
		await fiveBands();
		expect(await states(1, 2, 3, 4, 5, 99, 'x')).toEqual({ 1: null, 2: address('two'), 3: '', 4: '' });
		expect(calls).toEqual([]);
	});

	it('still waits after a failure or a pause, which last a day at most', async () => {
		await band(1);
		await set(1, null, NOW + DAY);
		expect(await states(1)).toEqual({ 1: null });
	});

	it('answers nobody who is not signed in', async () => {
		await fiveBands();
		const response = await app.fetch(new Request(`${SITE}/bands/photos?id=2`), env);
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ goto: '/concerts' });
	});

	it('comes with a band that is added by name', async () => {
		answer = () => Response.json({ artists: { items: [{ id: 'a', name: 'Band a', images: sizes('a', 640, 160) }] } });
		const response = await send('/choose/add', { method: 'POST', body: new URLSearchParams({ name: 'Band a' }) });
		expect(await response.json()).toEqual({ add: { id: 'a', name: 'Band a', volume: 50, photo: address('a-160') } });
	});

	it('is treated with the file of the design, which the app serves as it is', async () => {
		const html = await read('/bands');
		await band(1);
		const path = (await read('/bands')).match(/\/concerts\/photo-treatment\.[0-9a-f]{8}\.js/)?.[0];
		expect(path, html).toBeDefined();
		const response = await app.fetch(new Request(`https://raresp.net${path}`), env);
		expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
		expect(await response.text()).toBe(readFileSync('design/photo-treatment.js', 'utf8'));
	});
});

it('keeps the photo of followed and most played artists while reading the library', async () => {
	const artist = (id: string) => ({ id, name: `Band ${id}`, images: sizes(id, 640, 320, 160) });
	await connect();
	await env.DB.prepare('INSERT INTO imports (user_id) VALUES (?)').bind('listener').run();
	await env.DB.prepare("INSERT OR IGNORE INTO people VALUES ('Rareș', 'listener')").run();
	await env.DB.prepare('INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)').bind(await hash('s'), 'listener', NOW + DAY).run();
	vi.stubGlobal('fetch', async (input: string) => {
		const url = new URL(input);
		if (url.pathname === '/v1/me/following') return Response.json({ artists: { items: [artist('followed'), artist('only-followed')], cursors: { after: null } } });
		if (url.pathname === '/v1/me/top/artists') {
			const items = url.searchParams.get('offset') === '0' ? [artist('top'), artist('followed')] : [];
			return Response.json({ items, total: 2 });
		}
		const artists = [{ id: 'top', name: 'Band top' }, { id: 'saved', name: 'Band saved' }];
		return Response.json({ items: [{ track: { artists } }], total: 1, next: null });
	});
	for (let step = 0; step < 3; step++) {
		await app.fetch(new Request(`${SITE}/spotify/import`, { method: 'POST', headers: { cookie: 'session=s' } }), env);
	}
	const { results } = await env.DB.prepare('SELECT artist_id, photo FROM spotify_artists ORDER BY artist_id').all();
	expect(results).toEqual([
		{ artist_id: 'followed', photo: address('followed-160') },
		{ artist_id: 'only-followed', photo: address('only-followed-160') },
		{ artist_id: 'saved', photo: null },
		{ artist_id: 'top', photo: address('top-160') },
	]);
});
