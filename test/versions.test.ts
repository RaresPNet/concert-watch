import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { sendDigest } from '../src/digest';
import { fetchPhotos } from '../src/photos';
import { hash } from '../src/session';
import { fetchHeaders, HEADER_CALLS_A_DAY, HEADERS_PER_RUN, jpegSize, MAX_UPLOAD, removePhotos, VERSIONS } from '../src/versions';
import { testDatabase } from './database';

const ORIGIN = 'https://raresp.net';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 1);
const KEY = 'invented-key';
const small = (id: number) => `https://i.scdn.co/image/small${id}`;
const big = (id: number) => `https://i.scdn.co/image/big${id}`;
const wide = (id: number) => `https://image-cdn-fa.spotifycdn.com/image/wide${id}`;

type Kind = keyof typeof VERSIONS;
type Todo = { id: number; header: string | null; square: string | null; versions: { kind: Kind; from: string; width: number; height: number }[] };

let env: Env;
let dispose: () => Promise<void>;
let stored: Map<string, Uint8Array>;
let asked: { url: string; init: RequestInit }[];
let answer: (url: string) => Response | Promise<Response>;
let deleteFails: boolean;
let logged: string[];

/** The image storage, in memory. */
const images = () =>
	({
		put: async (key: string, data: Uint8Array) => void stored.set(key, data),
		get: async (key: string) => (stored.has(key) ? { body: new Response(stored.get(key)).body } : null),
		head: async (key: string) => (stored.has(key) ? {} : null),
		delete: async (keys: string | string[]) => {
			if (deleteFails) throw new Error('invented failure');
			for (const key of [keys].flat()) stored.delete(key);
		},
	}) as unknown as R2Bucket;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB } as Env;
	dispose = database.dispose;
	for (const [session, user, name] of [['one', 'listener', 'Rareș'], ['two', 'other', 'Paula']]) {
		await env.DB.prepare('INSERT INTO people VALUES (?, ?)').bind(name, user).run();
		await env.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash(session), user, NOW + 3650 * DAY).run();
	}
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	for (const table of ['artists', 'watches', 'photos']) await env.DB.prepare(`DELETE FROM ${table}`).run();
	await env.DB.prepare("UPDATE header_asking SET day = '', calls = 0, stopped_until = 0").run();
	env.IMAGES = images();
	env.RAPIDAPI_KEY = KEY;
	stored = new Map();
	deleteFails = false;
	asked = [];
	logged = [];
	answer = (url) => Response.json({ url: wide(Number(url.match(/band(\d+)/)![1])) });
	vi.useFakeTimers({ toFake: ['Date'], now: NOW });
	vi.spyOn(console, 'log').mockImplementation((line) => void logged.push(String(line)));
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		asked.push({ url, init });
		return answer(url);
	});
});

async function band(id: number, { user = 'listener', header = null as string | null, photo = true } = {}) {
	await env.DB.prepare('INSERT INTO artists (id, spotify_id, name, photo, square, header) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(id, `band${id}`, `Invented Band ${id}`, photo ? small(id) : null, photo ? big(id) : '', header)
		.run();
	if (user) await watch(id, user);
}
const watch = (id: number, user = 'listener') =>
	env.DB.prepare('INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES (?, ?, 50, 0)').bind(user, id).run();
const column = (id: number, name: string) => env.DB.prepare(`SELECT ${name} AS value FROM artists WHERE id = ?`).bind(id).first<unknown>('value');
const count = async (sql: string) => (await env.DB.prepare(sql).first<number>('n'))!;

function send(path: string, { session = 'one', ...init }: RequestInit & { session?: string } = {}) {
	const headers = new Headers(init.headers);
	if (session) headers.set('cookie', `session=${session}`);
	return app.fetch(new Request(`${ORIGIN}/concerts${path}`, { ...init, headers }), env);
}
const todo = async (session = 'one') => (await (await send('/bands/photos/missing', { session })).json()) as Todo[];

/** The start of a JPEG: an application segment, a table and the frame header with the size. */
function jpeg(width: number, height: number, length = 40): Uint8Array<ArrayBuffer> {
	const data = new Uint8Array(length);
	data.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc4, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255]);
	return data;
}
const fitting = (kind: Kind) => jpeg(VERSIONS[kind].width, VERSIONS[kind].height);

type Changes = { session?: string; origin?: string; body?: Uint8Array<ArrayBuffer>; length?: number };
function put(id: number, kind: Kind, from: string, { session, origin = ORIGIN, body = fitting(kind), length = body.length }: Changes = {}) {
	return send(`/bands/photos/upload?${new URLSearchParams({ id: String(id), kind, from })}`, {
		session,
		method: 'POST',
		headers: { origin, 'content-length': String(length) },
		body,
	});
}
/** What a page does: every version of the list, uploaded. */
async function visit(session = 'one') {
	const made: string[] = [];
	for (const { id, versions } of await todo(session)) {
		for (const { kind, from } of versions) {
			expect((await put(id, kind, from, { session })).status).toBe(204);
			made.push(`${id} ${kind}`);
		}
	}
	return made;
}
const addresses = async () =>
	(await env.DB.prepare('SELECT name FROM photos WHERE stored = 1 AND gone = 0 ORDER BY name').all<{ name: string }>()).results.map(
		({ name }) => `/photos/${name}.jpg`,
	);

/** One run of the clock, so many minutes later. */
async function run(minutes = 1) {
	vi.advanceTimersByTime(minutes * 60_000);
	const before = asked.length;
	await fetchHeaders(env);
	return asked.slice(before).map(({ url }) => url.match(/band\d+/)![0]);
}

describe('asking for the header images', () => {
	it('asks once about each watched band, a few in a run, with the key only in its header', async () => {
		for (let id = 1; id <= HEADERS_PER_RUN + 1; id++) await band(id);
		await band(9, { user: '' });
		expect(await run()).toEqual(['band1', 'band2']);
		expect(await run()).toEqual(['band3']);
		expect(await run(40 * 24 * 60)).toEqual([]);
		expect(await column(1, 'header')).toBe(wide(1));
		const [{ url, init }] = asked;
		expect(url).toBe('https://spotify-cover-api.p.rapidapi.com/artist/band1/header');
		expect(init.headers).toEqual({ 'x-rapidapi-host': 'spotify-cover-api.p.rapidapi.com', 'x-rapidapi-key': KEY });
		expect(init.redirect).toBe('manual');
		expect(init.signal).toBeInstanceOf(AbortSignal);
	});

	it('asks nothing without the key', async () => {
		await band(1);
		env.RAPIDAPI_KEY = undefined;
		expect(await run()).toEqual([]);
	});

	it('never asks twice when two runs start at once', async () => {
		await band(1);
		await Promise.all([fetchHeaders(env), fetchHeaders(env)]);
		expect(asked).toHaveLength(1);
	});

	it.each([
		['no header', () => new Response('', { status: 404 })],
		['an empty address', () => Response.json({ url: null })],
	])('takes %s as none, and asks again after a month', async (_name, response) => {
		await band(1);
		answer = response;
		await run();
		expect(await column(1, 'header')).toBe('');
		expect(await run(29 * 24 * 60)).toEqual([]);
		expect(await run(24 * 60)).toEqual(['band1']);
	});

	it.each([
		['an error of the service', () => new Response('', { status: 500 })],
		['a redirect', () => new Response(null, { status: 302, headers: { location: wide(1) } })],
		['another server', () => Response.json({ url: 'https://example.com/a.jpg' })],
		['plain http', () => Response.json({ url: 'http://i.scdn.co/a' })],
		['a port', () => Response.json({ url: 'https://i.scdn.co:8443/a' })],
		['a login', () => Response.json({ url: 'https://me@image-cdn-fa.spotifycdn.com/a' })],
		['no address at all', () => Response.json({ message: 'invented' })],
		['no JSON', () => new Response('<html>')],
		['a long answer', () => Response.json({ url: wide(1), more: 'x'.repeat(3000) })],
		['no answer', () => Promise.reject(new DOMException(`secret ${KEY}`, 'TimeoutError'))],
	])('takes %s as a failure, tried again a day later', async (_name, response) => {
		await band(1);
		answer = response;
		await run();
		expect(await column(1, 'header')).toBeNull();
		expect(await run(23 * 60)).toEqual([]);
		expect(await run(60)).toEqual(['band1']);
		expect(logged.join()).not.toContain(KEY);
		expect(await (await send('/bands')).text()).not.toContain(KEY);
	});

	it.each([401, 403, 429])('stops all asking for a day after status %i', async (status) => {
		for (let id = 1; id <= 3; id++) await band(id);
		answer = () => new Response('', { status });
		expect(await run()).toEqual(['band1']);
		expect(await run(23 * 60)).toEqual([]);
		expect(await run(60)).toHaveLength(1);
	});

	it('never makes more calls in a day than the limit', async () => {
		for (let id = 1; id <= 3; id++) await band(id);
		await env.DB.prepare("UPDATE header_asking SET day = '2026-01-01', calls = ?").bind(HEADER_CALLS_A_DAY - 1).run();
		expect(await run()).toEqual(['band1']);
		expect(await run()).toEqual([]);
		expect(await run(24 * 60)).toEqual(['band2', 'band3']);
	});

	it('keeps the largest square for the wide versions, beside the thumbnail address', async () => {
		env.SPOTIFY_CLIENT_ID = 'test-client';
		await env.DB.prepare('INSERT INTO users VALUES (?, ?, ?, ?)').bind('listener', 'a', 'r', NOW + DAY).run();
		await env.DB.prepare("INSERT INTO artists (id, spotify_id, name, photo) VALUES (1, 'band1', 'Invented Band 1', ?)").bind(small(1)).run();
		await watch(1);
		answer = () => Response.json({ images: [640, 160, 320].map((side) => ({ url: `${big(1)}-${side}`, width: side, height: side })) });
		await fetchPhotos(env);
		expect(await column(1, 'square')).toBe(`${big(1)}-640`);
		expect(await column(1, 'photo')).toBe(small(1));
		await env.DB.prepare('DELETE FROM users').run();
	});
});

describe('making the versions', () => {
	it('lists all five for a watched band once its header is answered, and each is made once', async () => {
		await band(1);
		expect((await todo())[0].versions.map(({ kind }) => kind)).toEqual(['thumb-pink', 'thumb-sepia']);
		await run();
		const [first] = await todo();
		expect(first.versions.map(({ kind, from }) => [kind, from])).toEqual([
			['player-pink', `${wide(1)} 0.5 0.35`],
			['email-pink', `${wide(1)} 0.5 0.35`],
			['email-sepia', `${wide(1)} 0.5 0.35`],
			['thumb-pink', small(1)],
			['thumb-sepia', small(1)],
		]);
		expect(await visit()).toHaveLength(5);
		expect(await todo()).toEqual([]);
		expect(await visit()).toEqual([]);
		expect(stored.size).toBe(5);
		for (const key of stored.keys()) expect(key).toMatch(/^[0-9a-f]{32}\.jpg$/);
	});

	it('uses the square for a band without a header', async () => {
		await band(1, { header: '' });
		expect((await todo())[0].versions[0].from).toBe(`${big(1)} 0.5 0.35`);
	});

	it('keeps old addresses when the focus point changes, and makes only the wide versions again', async () => {
		await band(1, { header: wide(1) });
		await visit();
		const old = await addresses();
		await env.DB.prepare('UPDATE artists SET focus_x = 0.2').run();
		expect(await visit()).toEqual(['1 player-pink', '1 email-pink', '1 email-sepia']);
		for (const address of old) expect((await send(address, { session: '' })).status).toBe(200);
	});

	it('stores one of two uploads at once, and changes nothing with a second', async () => {
		await band(1, { header: wide(1) });
		const both = await Promise.all([put(1, 'thumb-pink', small(1)), put(1, 'thumb-pink', small(1))]);
		expect(both.map(({ status }) => status)).toEqual([204, 204]);
		expect((await put(1, 'thumb-pink', small(1), { session: 'one' })).status).toBe(204);
		expect(stored.size).toBe(1);
		expect(await count('SELECT count(*) AS n FROM photos')).toBe(1);
	});

	it.each([
		['the wrong size', { body: jpeg(144, 145) }, 400],
		['not a JPEG', { body: new Uint8Array(new TextEncoder().encode('<svg onload=alert(1)>')) }, 400],
		['a JPEG without its size', { body: jpeg(144, 144).slice(0, 14) }, 400],
		['too large', { body: jpeg(144, 144, MAX_UPLOAD + 1) }, 413],
		['said to be too large', { length: MAX_UPLOAD + 1 }, 413],
		['not logged in', { session: '' }, 401],
		['another origin', { origin: 'https://example.com' }, 404],
		['for another person’s band', { session: 'two' }, 404],
	])('refuses an upload that is %s', async (_name, changes, status) => {
		await band(1, { header: wide(1) });
		expect((await put(1, 'thumb-pink', small(1), changes)).status).toBe(status);
		expect(stored.size).toBe(0);
	});

	it('refuses a version of another source, or of no kind', async () => {
		await band(1, { header: wide(1) });
		expect((await put(1, 'player-pink', `${wide(2)} 0.5 0.35`)).status).toBe(409);
		expect((await put(1, 'logo' as Kind, small(1), { body: jpeg(144, 144) })).status).toBe(409);
		expect(stored.size).toBe(0);
	});

	it('lists nothing to someone who is not logged in', async () => {
		expect((await send('/bands/photos/missing', { session: '' })).status).toBe(401);
	});

	it('leaves a band that failed alone for a day', async () => {
		await band(1, { header: wide(1) });
		const report = (fields: Record<string, string>, origin = ORIGIN) =>
			send('/bands/photos/failed', { method: 'POST', headers: { origin }, body: new URLSearchParams(fields) });
		expect((await report({ id: '1' }, 'https://example.com')).status).toBe(404);
		expect(await todo()).toHaveLength(1);
		await report({ id: '1' });
		expect(await todo()).toEqual([]);
		vi.advanceTimersByTime(DAY);
		expect(await todo()).toHaveLength(1);
	});

	it('leaves a band whose upload failed alone for an hour', async () => {
		await band(1, { header: wide(1) });
		await send('/bands/photos/failed', { method: 'POST', headers: { origin: ORIGIN }, body: new URLSearchParams({ id: '1', upload: '1' }) });
		vi.advanceTimersByTime(DAY / 24 - 1);
		expect(await todo()).toEqual([]);
		vi.advanceTimersByTime(1);
		expect(await todo()).toHaveLength(1);
	});

	it('finishes an upload also when the browser ends the request', async () => {
		await band(1, { header: wide(1) });
		const kept: Promise<unknown>[] = [];
		const [{ versions }] = await todo();
		const { kind, from } = versions[0];
		const body = fitting(kind);
		const request = new Request(`${ORIGIN}/concerts/bands/photos/upload?${new URLSearchParams({ id: '1', kind, from })}`, {
			method: 'POST',
			headers: { cookie: 'session=one', origin: ORIGIN, 'content-length': String(body.length) },
			body,
		});
		await app.fetch(request, env, { waitUntil: (work: Promise<unknown>) => void kept.push(work) } as unknown as ExecutionContext);
		expect(kept).toHaveLength(1);
	});

	it('uses the square for a month when the header cannot be loaded', async () => {
		await band(1, { header: wide(1) });
		await send('/bands/photos/failed', { method: 'POST', headers: { origin: ORIGIN }, body: new URLSearchParams({ id: '1', header: wide(1) }) });
		expect((await todo())[0].versions[0].from).toBe(`${big(1)} 0.5 0.35`);
		expect(await run()).toEqual([]);
		expect(await run(30 * 24 * 60)).toEqual(['band1']);
	});
});

describe('serving the versions', () => {
	it('gives the image without a login, for GET and HEAD, and nothing else', async () => {
		await band(1, { header: wide(1) });
		await put(1, 'thumb-pink', small(1));
		const [address] = await addresses();
		for (const method of ['GET', 'HEAD']) {
			const response = await send(address, { session: '', method });
			expect(response.status).toBe(200);
			expect(response.headers.get('content-type')).toBe('image/jpeg');
			expect(response.headers.get('x-content-type-options')).toBe('nosniff');
			expect(response.headers.get('cache-control')).toContain('max-age=31536000');
			expect((await response.arrayBuffer()).byteLength).toBe(method === 'GET' ? 40 : 0);
		}
		for (const path of ['/photos/', '/photos', `/photos/${'0'.repeat(32)}.jpg`, '/photos/a.jpg', `${address}x`]) {
			expect((await send(path, { session: '' })).status, path).not.toBe(200);
		}
		expect((await send(address, { method: 'POST' })).status).toBe(404);
	});

	it('shows stored thumbnails in Bands and in the other list, and tints live until both are there', async () => {
		await band(1, { header: wide(1) });
		await put(1, 'thumb-pink', small(1));
		expect(await (await send('/bands')).text()).toContain(`data-photo="${small(1)}"`);
		await put(1, 'thumb-sepia', small(1));
		for (const [path, session] of [['/bands', 'one'], ['/theirs', 'two']]) {
			const page = await (await send(path, { session })).text();
			expect(page).toMatch(/<span class="photo"><img class="sepia" src="\/concerts\/photos\/[0-9a-f]{32}\.jpg" alt="" loading="lazy"><img class="pink"/);
			expect(page).not.toContain(`data-photo="${small(1)}"`);
		}
	});

	it('reads JPEG sizes only from JPEGs', () => {
		expect(jpegSize(jpeg(1120, 440))).toEqual({ width: 1120, height: 440 });
		expect(jpegSize(new Uint8Array([0x89, 0x50]))).toBeNull();
	});
});

describe('removing a band', () => {
	const remove = (session = 'one') =>
		send('/bands/remove', { session, method: 'POST', headers: { origin: ORIGIN }, body: new URLSearchParams({ id: '1' }) });

	it('deletes the photos when nobody watches it, trying again after a failure', async () => {
		await band(1, { header: wide(1) });
		await watch(1, 'other');
		await visit();
		await remove();
		await removePhotos(env);
		expect(stored.size).toBe(5);
		const [address] = await addresses();
		await remove('two');
		deleteFails = true;
		await removePhotos(env);
		expect(stored.size).toBe(5);
		deleteFails = false;
		await removePhotos(env);
		expect(stored.size).toBe(0);
		expect(await count('SELECT count(*) AS n FROM photos')).toBe(0);
		expect((await send(address, { session: '' })).status).toBe(404);
	});

	it('starts anew when the band is added again, also before the clock ran', async () => {
		await band(1, { header: wide(1) });
		await visit();
		await remove();
		await watch(1);
		expect(await visit()).toHaveLength(5);
		await removePhotos(env);
		expect(stored.size).toBe(5);
	});

	it.each([
		['the band is removed', async () => void (await remove())],
		['the clock has deleted its photos too', async () => void (await remove(), await removePhotos(env))],
	])('keeps nothing of an upload when %s just before it is stored', async (_name, meanwhile) => {
		await band(1, { header: wide(1) });
		const bucket = env.IMAGES;
		env.IMAGES = { ...bucket, put: async (key: string, data: Uint8Array) => (await meanwhile(), bucket.put(key, data)) } as unknown as R2Bucket;
		expect((await put(1, 'thumb-pink', small(1))).status).toBe(204);
		expect(stored.size).toBe(0);
		expect(await count('SELECT count(*) AS n FROM photos')).toBe(0);
	});
});

const change = (fields: Record<string, string>, { session = 'one', origin = ORIGIN } = {}) =>
	send('/bands/photos/crop', { session, method: 'POST', headers: { origin }, body: new URLSearchParams({ id: '1', ...fields }) });
const nameOf = (kind: Kind, from: string) =>
	env.DB.prepare('SELECT name FROM photos WHERE kind = ? AND made_from = ? AND stored = 1').bind(kind, from).first<string>('name');
const player = async (from: string) => `/concerts/photos/${await nameOf('player-pink', from)}.jpg`;
const point = async () => [await column(1, 'focus_x'), await column(1, 'focus_y'), await column(1, 'use_square')];

describe('the photo in the player on Home', () => {
	beforeEach(async () => {
		for (const table of ['imports', 'sources', 'events', 'evidence', 'readings']) await env.DB.prepare(`DELETE FROM ${table}`).run();
		for (const user of ['listener', 'other']) await env.DB.prepare("INSERT INTO imports (user_id, phase) VALUES (?, 'done')").bind(user).run();
		await env.DB.prepare("INSERT OR IGNORE INTO has_watched VALUES ('other')").run();
	});

	async function concert(artist: number) {
		await env.DB.batch([
			env.DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (?1, ?1, 'https://example.com/tour', 'tour_page', 1)").bind(artist),
			env.DB.prepare("INSERT INTO readings (source_id, state, done, read_at, checked_at, again_at) VALUES (?, 'code', 'code', 5, ?, ?)").bind(artist, NOW, NOW + DAY),
			env.DB.prepare("INSERT INTO events (id, artist_id, date, city_key, found_at) VALUES (?1, ?1, '2026-03-05', 'sibiu', ?2)").bind(artist, NOW),
			env.DB.prepare("INSERT INTO evidence (event_id, source_id, read_at, city, venue, passage, doubt, sure, seen_at) VALUES (?1, ?1, 5, 'Sibiu', null, '', null, 1, ?2)").bind(artist, NOW),
		]);
	}
	const home = async (session = 'one') => (await send('', { session })).text();

	it('fills the player with the stored photo, for both people, and leaves a band without one as it was', async () => {
		await band(1, { header: wide(1) });
		await watch(1, 'other');
		await band(2, { header: wide(2) });
		await concert(1);
		await concert(2);
		expect(await home()).not.toContain('now pictured');
		await put(1, 'player-pink', `${wide(1)} 0.5 0.35`);
		const picture = `<img data-src="${await player(`${wide(1)} 0.5 0.35`)}" alt="" decoding="sync" style="object-position:50% 50%">`;
		for (const session of ['one', 'two']) expect(await home(session)).toContain(picture);
		const html = await home();
		expect(html.match(/class="now pictured"/g)).toHaveLength(1);
		expect(html.match(/<img data-src/g)).toHaveLength(1);
		expect(html).toContain('<section class="now" data-key="2-2026-03-05"');
	});

	it('runs the making of photos also without a coming concert', async () => {
		await band(1, { header: wide(1) });
		const html = await home();
		expect(html).toContain('No new dates yet');
		expect(html).toContain('/concerts/bands/photos/missing');
	});

	it('takes a new focus point, shows the last photo meanwhile, and finds an earlier one again', async () => {
		await band(1, { header: wide(1) });
		await concert(1);
		await visit();
		const first = await player(`${wide(1)} 0.5 0.35`);
		await env.DB.prepare('UPDATE artists SET make_after = ?').bind(NOW + DAY).run();
		expect((await change({ x: '0.20444', y: '0.9' })).status).toBe(204);
		expect(await point()).toEqual([0.2, 0.9, 0]);
		expect(await home()).toContain(first);
		expect((await todo())[0].versions.map(({ kind }) => kind)).toEqual(['player-pink', 'email-pink', 'email-sepia']);
		await visit();
		expect(await home()).toContain(await player(`${wide(1)} 0.2 0.9`));
		expect(await home()).not.toContain(first);
		await change({ x: '0.5', y: '0.35' });
		expect(await todo()).toEqual([]);
		expect(await home()).toContain(first);
		expect(stored.size).toBe(8);
	});

	it('switches to the square and back with the default point, and finds what is stored', async () => {
		await band(1, { header: wide(1) });
		await concert(1);
		await visit();
		const ofHeader = await player(`${wide(1)} 0.5 0.35`);
		await change({ x: '0.1', y: '0.1' });
		expect((await change({ square: '1' })).status).toBe(204);
		expect(await point()).toEqual([0.5, 0.35, 1]);
		expect((await todo())[0].versions[0].from).toBe(`${big(1)} 0.5 0.35`);
		await visit();
		expect(await home()).toContain(await player(`${big(1)} 0.5 0.35`));
		// The same source again keeps the point.
		await change({ x: '0.3', y: '0.3' });
		await change({ square: '1' });
		expect(await point()).toEqual([0.3, 0.3, 1]);
		await change({ square: '0' });
		expect(await point()).toEqual([0.5, 0.35, 0]);
		expect(await todo()).toEqual([]);
		expect(await home()).toContain(ofHeader);
	});

	it('keeps the photo of an old email while someone watches the band', async () => {
		await band(1, { header: wide(1) });
		await concert(1);
		await visit();
		const mail = vi.fn();
		Object.assign(env, { EMAIL: { send: mail }, OWNER_EMAIL: 'owner@example.com', DIGEST_FROM_ADDRESS: 'news@example.com' });
		vi.advanceTimersByTime(DAY / 2);
		await env.DB.prepare('DELETE FROM emails').run();
		await sendDigest(env);
		const address = String(mail.mock.calls[0][0].html).match(/\/concerts(\/photos\/[0-9a-f]{32}\.jpg)/)![1];
		await change({ x: '0.2', y: '0.9' });
		await visit();
		await removePhotos(env);
		expect((await send(address, { session: '' })).status).toBe(200);
		await send('/bands/remove', { method: 'POST', headers: { origin: ORIGIN }, body: new URLSearchParams({ id: '1' }) });
		await removePhotos(env);
		expect((await send(address, { session: '' })).status).toBe(404);
	});

	it('refuses a version of the old point during a change', async () => {
		await band(1, { header: wide(1) });
		await change({ x: '0.2', y: '0.2' });
		expect((await put(1, 'player-pink', `${wide(1)} 0.5 0.35`)).status).toBe(409);
	});

	it('takes a change only from someone who watches the band', async () => {
		await band(1, { header: wide(1) });
		expect((await change({ x: '0', y: '1' }, { session: 'two' })).status).toBe(404);
		expect((await change({ square: '1' }, { session: 'two' })).status).toBe(404);
		expect((await change({ x: '0', y: '1' }, { session: '' })).status).toBe(401);
		expect((await change({ x: '0', y: '1' }, { origin: 'https://example.com' })).status).toBe(404);
		expect(await point()).toEqual([0.5, 0.35, 0]);
		await watch(1, 'other');
		expect((await change({ x: '0', y: '1' }, { session: 'two' })).status).toBe(204);
		expect(await point()).toEqual([0, 1, 0]);
	});

	it.each([
		{ x: '-0.1', y: '0.5' },
		{ x: '0.5', y: '1.01' },
		{ x: 'NaN', y: '0.5' },
		{ x: '', y: '0.5' },
		{ x: '0.5' },
		{ square: '2' },
	] as Record<string, string>[])('refuses %o', async (fields) => {
		await band(1, { header: wide(1) });
		expect((await change(fields)).status).toBe(400);
		expect(await point()).toEqual([0.5, 0.35, 0]);
	});

	it('lists one changed band, also one beyond the short list', async () => {
		for (let id = 1; id <= 7; id++) await band(id, { header: wide(id) });
		expect((await (await send('/bands/photos/missing?id=7')).json() as Todo[]).map(({ id }) => id)).toEqual([7]);
		expect(await (await send('/bands/photos/missing?id=7', { session: 'two' })).json()).toEqual([]);
	});

	it('gives the open row the photo only with a wide source, and the switch only with both', async () => {
		await band(1);
		const bands = async () => (await send('/bands')).text();
		expect(await bands()).not.toContain('<div class="crop"');
		await env.DB.prepare("UPDATE artists SET header = ''").run();
		expect(await bands()).toContain('<div class="crop"');
		expect(await bands()).not.toContain('class="plain other"');
		expect((await change({ square: '1' })).status).toBe(404);
		await env.DB.prepare('UPDATE artists SET header = ?').bind(wide(1)).run();
		expect(await bands()).toContain('>Use the square photo</button>');
		await change({ square: '1' });
		expect(await bands()).toContain('>Use the wide photo</button>');
		expect(await bands()).toContain('aria-label="Photo of Invented Band 1 on Home.');
	});

	it('starts a header that replaces the square with the default point', async () => {
		await band(1, { header: '' });
		await change({ x: '0.1', y: '0.1' });
		await run();
		expect(await column(1, 'header')).toBe(wide(1));
		expect(await point()).toEqual([0.5, 0.35, 0]);
	});
});
