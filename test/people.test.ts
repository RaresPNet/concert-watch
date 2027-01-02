import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { admit, personOf } from '../src/people';
import { endSessions, hash } from '../src/session';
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

const all = async (sql: string) => (await env.DB.prepare(sql).all()).results;
const people = () => all('SELECT name, spotify_id FROM people ORDER BY spotify_id');

/** Every row of every table. */
async function everything() {
	const tables = await all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB '_cf*' AND name NOT GLOB 'sqlite*' ORDER BY name");
	return Promise.all(tables.map(async ({ name }) => [name, await all(`SELECT * FROM ${name}`)]));
}

beforeEach(async () => {
	for (const table of ['people', 'users', 'sessions', 'imports', 'spotify_artists', 'artists', 'watches', 'sources', 'events', 'jobs']) {
		await env.DB.prepare(`DELETE FROM ${table}`).run();
	}
	// The faked Spotify: the code of a login is the ID of the account.
	vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
		const url = new URL(input);
		if (url.hostname === 'accounts.spotify.com') {
			const code = new URLSearchParams(String(init?.body)).get('code');
			return Response.json({ access_token: code, refresh_token: 'r', expires_in: 3600 });
		}
		return Response.json({ id: new Headers(init?.headers).get('authorization')!.split(' ')[1] });
	});
});

const send = (address: string, init?: RequestInit) => app.fetch(new Request(address, init), env);

async function connect(account: string) {
	const login = await send(`${SITE}/spotify/login`);
	const state = new URL(login.headers.get('location')!).searchParams.get('state');
	const back = await send(`${SITE}/spotify/callback?code=${account}&state=${state}`, {
		headers: { cookie: login.headers.get('set-cookie')!.split(';')[0] },
	});
	const session = back.headers.getSetCookie().find((value) => value.startsWith('session='));
	return { location: back.headers.get('location'), session, cookie: session?.split(';')[0] ?? '' };
}

const read = async (path: string, cookie: string) => (await send(SITE + path, { headers: { cookie } })).text();

const post = (path: string, cookie: string, fields: Record<string, string>) =>
	send(SITE + path, { method: 'POST', headers: { cookie, origin: 'https://raresp.net' }, body: new URLSearchParams(fields) });

describe('the two people', () => {
	it('are the first two accounts, and each is greeted by name on every page', async () => {
		const first = await connect('first');
		const second = await connect('second');
		expect(await people()).toEqual([
			{ name: 'Rareș', spotify_id: 'first' },
			{ name: 'Paula', spotify_id: 'second' },
		]);
		for (const path of ['', '/bands', '/choose']) {
			expect(await read(path, first.cookie)).toContain('<span>Hello, Rareș</span>');
			// Her home is the welcome page until she watches a band, and it has a greeting of its own.
			expect(await read(path, second.cookie)).toContain(path ? '<span>Hello, Paula</span>' : '<span>Dragă iubito,</span>');
		}
	});

	it('know who the other one is', async () => {
		await connect('first');
		expect(await personOf(env, 'first')).toEqual({ name: 'Rareș', other: { name: 'Paula', id: null } });
		await connect('second');
		expect(await personOf(env, 'first')).toEqual({ name: 'Rareș', other: { name: 'Paula', id: 'second' } });
		expect(await personOf(env, 'second')).toEqual({ name: 'Paula', other: { name: 'Rareș', id: 'first' } });
		expect(await personOf(env, 'third')).toBeNull();
	});

	it('refuses a third account and keeps nothing of it, not even in the log', async () => {
		await connect('first');
		await connect('second');
		const before = await everything();
		const log = vi.spyOn(console, 'log');
		const third = await connect('third');
		expect(third.location).toBe('/concerts?problem=other');
		expect(third.session).toBeUndefined();
		expect(await everything()).toEqual(before);
		expect(JSON.stringify(log.mock.calls)).not.toContain('third');
		log.mockRestore();
		expect(await read('?problem=other', '')).toContain('<p role="alert">This app is for two people');
	});

	it('gives two new accounts at once one place each', async () => {
		await Promise.all([connect('one'), connect('two')]);
		expect((await people()).map((row) => row.name).sort()).toEqual(['Paula', 'Rareș']);
	});

	it('lets only one of two new accounts take the last place', async () => {
		await connect('first');
		const admitted = await Promise.all([admit(env, 'one'), admit(env, 'two')]);
		expect(admitted.filter(Boolean)).toHaveLength(1);
		expect(await people()).toHaveLength(2);
	});

	it.each([
		['first', 'Hello, Rareș'],
		['second', 'Dragă iubito,'],
	])('lets %s log in again, on a second device and after the connection ended', async (account, greeting) => {
		await connect('first');
		await connect('second');
		const before = await people();
		const device = await connect(account);
		expect(await read('', device.cookie)).toContain(`<span>${greeting}</span>`);
		// What happens when Spotify no longer accepts the login.
		await endSessions(env, account);
		await env.DB.prepare('UPDATE users SET expires_at = 0 WHERE id = ?').bind(account).run();
		expect(await read('', device.cookie)).toContain('Login with Spotify</a>');
		const again = await connect(account);
		expect(await read('', again.cookie)).toContain(`<span>${greeting}</span>`);
		expect(await people()).toEqual(before);
	});

	it('does not count the session of another account as logged in', async () => {
		await connect('first');
		await env.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash('old'), 'stranger', Date.now() + 1e9).run();
		expect(await read('', 'session=old')).toContain('Login with Spotify</a>');
		expect((await send(`${SITE}/spotify/import`, { method: 'POST', headers: { cookie: 'session=old' } })).status).toBe(401);
		expect((await send(`${SITE}/bands/photos`, { headers: { cookie: 'session=old' } })).status).toBe(401);
		expect((await post('/bands/remove', 'session=old', { id: '1' })).status).toBe(401);
	});

	it('shows nothing but the button on the login page', async () => {
		const body = (await read('', '')).split('<body>')[1];
		expect(body.trim()).toBe(
			'<main class="connect">\n<a class="button" href="/concerts/spotify/login">Login with Spotify</a>\n</main>\n</body>\n</html>',
		);
	});
});

describe('neither person can change what is the other one\'s', () => {
	const watches = () => all("SELECT user_id, artist_id, volume, muted FROM watches WHERE user_id = 'first' ORDER BY artist_id");

	it('keeps bands, volumes and mutes to their owner, whatever the form says', async () => {
		await connect('first');
		const second = await connect('second');
		await env.DB.batch([
			env.DB.prepare("INSERT INTO artists (id, spotify_id, name) VALUES (1, 'a1', 'Invented Band'), (2, 'a2', 'Quiet Circuit')"),
			env.DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES ('first', 1, 50, 0), ('first', 2, 60, 0), ('second', 2, 70, 0)"),
		]);
		const before = await watches();
		// Band 1 is only the other one's, and band 2 is watched by both.
		for (const id of ['1', '2']) {
			const fields = { id, user_id: 'first', user: 'first' };
			await post('/bands/volume?user_id=first', second.cookie, { ...fields, volume: '5' });
			await post('/bands/mute', second.cookie, { ...fields, muted: '1' });
			await post('/bands/remove', second.cookie, fields);
		}
		await post('/choose', second.cookie, { user_id: 'first', pick: 'a1', 'name:a1': 'Invented Band', 'volume:a1': '9' });
		expect(await watches()).toEqual(before);
	});

	it('does not let a person touch the pages or dates of a band that only the other watches', async () => {
		await connect('first');
		const second = await connect('second');
		await env.DB.batch([
			env.DB.prepare("INSERT INTO artists (id, name) VALUES (1, 'Invented Band')"),
			env.DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES ('first', 1, 50, 0)"),
		]);
		const before = await everything();
		expect((await post('/bands/sources', second.cookie, { id: '1', do: 'add', url: 'https://example.com/tour' })).status).toBe(404);
		await post('/bands/dates', second.cookie, { id: '1', do: 'confirm', event: '1' });
		await post('/bands/approve-all', second.cookie, { seen: '1:1' });
		expect(await everything()).toEqual(before);
	});
});

describe('the migration', () => {
	it('takes the person who gets the email as Rareș, who stays logged in', async () => {
		const database = await testDatabase('0015');
		const old = { DB: database.DB } as Env;
		await old.DB.batch([
			old.DB.prepare("INSERT INTO owner (user_id) VALUES ('first')"),
			old.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash('s'), 'first', Date.now() + 1e9),
		]);
		await database.migrate();
		const home = await app.fetch(new Request(SITE, { headers: { cookie: 'session=s' } }), old);
		expect(await home.text()).toContain('Hello, Rareș');
		await database.dispose();
	}, 60_000);
});
