import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { PAGES_PER_STEP } from '../src/import';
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

// An invented library behind a faked Spotify.
const artist = (n: number) => ({ id: `id${n}`, name: `Invented Band ${n}` });
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => artist(from + i));
let calls: string[];
let spotify: {
	allowed: boolean;
	saved: number;
	topPages: number;
	limited: boolean;
	retryAfter: string;
	quota: boolean;
	/** The address that gets no answer at all. */
	down: string;
	refused: (url: URL) => number | undefined;
};
/** What was sent to renew or get a token. */
let grants: string[];

beforeEach(async () => {
	calls = [];
	spotify = { allowed: true, saved: 620, topPages: 2, limited: false, retryAfter: '7', quota: false, down: '', refused: () => undefined };
	grants = [];
	for (const table of ['users', 'sessions', 'imports', 'spotify_artists', 'watches', 'people']) await env.DB.prepare(`DELETE FROM ${table}`).run();
	vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
		const url = new URL(input);
		calls.push(url.pathname + url.search);
		if (spotify.down && url.pathname.endsWith(spotify.down)) throw new TypeError('network connection lost');
		if (url.hostname === 'accounts.spotify.com') grants.push(String(init?.body));
		const status = spotify.refused(url);
		if (status) return new Response('', { status });
		if (url.hostname === 'accounts.spotify.com') return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 });
		if (!spotify.allowed) return new Response('the user may not be registered', { status: 403 });
		const offset = Number(url.searchParams.get('offset'));
		if (url.pathname === '/v1/me') return Response.json({ id: 'listener' });
		if (url.pathname === '/v1/me/following') {
			const after = url.searchParams.get('after');
			return Response.json({ artists: { items: after ? range(50, 60) : range(0, 50), cursors: { after: after ? null : 'id49' } } });
		}
		if (url.pathname === '/v1/me/top/artists') {
			// With one page only, Spotify is imitated as ignoring the offset.
			const start = spotify.topPages === 2 ? offset : 0;
			return Response.json({ items: range(start, start + 50), total: 130 });
		}
		if (spotify.quota) return new Response('{"reason":"QUOTA_EXCEEDED"}', { status: 429 });
		if (spotify.limited) return new Response('', { status: 429, headers: { 'retry-after': spotify.retryAfter } });
		const count = Math.min(50, spotify.saved - offset);
		// Each song is by one of 70 artists, and every one features artist 0.
		const items = Array.from({ length: count }, (_, i) => ({ track: { artists: [artist(((offset + i) % 70) + 100), artist(0)] } }));
		return Response.json({ items, total: spotify.saved, next: offset + count < spotify.saved ? 'more' : null });
	});
});

const send = (address: string, init?: RequestInit) => app.fetch(new Request(address, init), env);

async function connect(site = SITE) {
	const login = await send(`${site}/spotify/login`);
	const location = new URL(login.headers.get('location')!);
	const state = login.headers.get('set-cookie')!.split(';')[0];
	const back = await send(`${site}/spotify/callback?code=c&state=${location.searchParams.get('state')}`, {
		headers: { cookie: state },
	});
	const session = back.headers.getSetCookie().find((value) => value.startsWith('session='));
	return { location, back, session, headers: { cookie: session?.split(';')[0] ?? '' } };
}

async function readAll(headers: Record<string, string>) {
	const answers: { goto?: string; text?: string; wait?: number }[] = [];
	do {
		const before = calls.length;
		answers.push(await (await send(`${SITE}/spotify/import`, { method: 'POST', headers })).json());
		expect(calls.length - before).toBeLessThanOrEqual(PAGES_PER_STEP);
	} while (!answers.at(-1)!.goto);
	return answers;
}

describe('connecting Spotify', () => {
	it('asks for the three reading scopes and keeps the browser connected', async () => {
		const { location, back, session } = await connect();
		expect(location.origin + location.pathname).toBe('https://accounts.spotify.com/authorize');
		expect(location.searchParams.get('redirect_uri')).toBe(`${SITE}/spotify/callback`);
		expect(location.searchParams.get('scope')).toBe('user-follow-read user-top-read user-library-read');
		expect(back.headers.get('location')).toBe('/concerts');
		expect(session).toMatch(/Path=\/concerts; Max-Age=15552000; HttpOnly; SameSite=Lax; Secure$/);
	});

	it('works on a developer\'s computer without https', async () => {
		const { location, session } = await connect('http://127.0.0.1:8787/concerts');
		expect(location.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:8787/concerts/spotify/callback');
		expect(session).not.toContain('Secure');
	});

	it('never uses plain http on the internet', async () => {
		const { headers } = await connect();
		const http = 'http://raresp.net/concerts';
		// Every address only sends on to https, and does nothing else.
		for (const [path, method] of [['', 'GET'], ['/spotify/login', 'GET'], ['/spotify/callback?code=c&state=s', 'GET'], ['/spotify/import', 'POST']]) {
			const response = await send(`${http}${path}`, { method, headers });
			expect(response.status).toBe(308);
			expect(response.headers.get('location')).toBe(`${SITE}${path}`);
			expect(response.headers.get('set-cookie')).toBeNull();
		}
	});

	it('rejects a return that this browser did not start', async () => {
		const response = await send(`${SITE}/spotify/callback?code=c&state=forged`);
		expect(response.headers.get('location')).toBe('/concerts?problem=failed');
		expect(calls).toEqual([]);
	});

	it('gives an account that Spotify does not allow a message and nothing else', async () => {
		spotify.allowed = false;
		const { back, session } = await connect();
		expect(back.headers.get('location')).toBe('/concerts?problem=refused');
		expect(session).toBeUndefined();
		expect(await env.DB.prepare('SELECT count(*) AS n FROM users').first('n')).toBe(0);
		expect(await (await send(`${SITE}?problem=refused`)).text()).toContain('does not allow this account');
	});

	it.each(['/api/token', '/v1/me'])('says that it did not work when %s gives no answer', async (path) => {
		spotify.down = path;
		const { back, session } = await connect();
		expect(back.headers.get('location')).toBe('/concerts?problem=failed');
		expect(session).toBeUndefined();
	});

	const expire = () => env.DB.prepare('UPDATE users SET expires_at = 0').run();
	const step = async (headers: Record<string, string>) => (await send(`${SITE}/spotify/import`, { method: 'POST', headers })).json();

	it('renews an expired token before it reads on', async () => {
		const { headers } = await connect();
		await expire();
		grants = [];
		expect(await step(headers)).toEqual({ text: expect.any(String) });
		expect(grants).toEqual(['grant_type=refresh_token&refresh_token=r']);
		expect(await env.DB.prepare('SELECT expires_at > 0 AS fresh FROM users').first('fresh')).toBe(1);
	});

	it('ends the session when an expired token cannot be renewed', async () => {
		const { headers } = await connect();
		await expire();
		spotify.refused = (url) => (url.pathname === '/api/token' ? 400 : undefined);
		expect(await step(headers)).toEqual({ goto: '/concerts?problem=expired' });
		expect(await (await send(SITE, { headers })).text()).toContain('Login with Spotify</a>');
	});

	it('reads nothing for a session that has expired', async () => {
		const { headers } = await connect();
		await env.DB.prepare('UPDATE sessions SET expires_at = 0').run();
		calls = [];
		const response = await send(`${SITE}/spotify/import`, { method: 'POST', headers });
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ goto: '/concerts' });
		expect(calls).toEqual([]);
	});

	it('ends the connection when Spotify refuses later', async () => {
		const { headers } = await connect();
		spotify.allowed = false;
		expect(await readAll(headers)).toEqual([{ goto: '/concerts?problem=refused' }]);
		expect(await (await send(SITE, { headers })).text()).not.toContain('Spotify connected');
	});
});

describe('without a connection', () => {
	it.each(['', '/bands'])('shows only the connect screen on /concerts%s', async (path) => {
		const html = await (await send(SITE + path, { headers: { cookie: 'session=made-up' } })).text();
		expect(html).toContain('Login with Spotify</a>');
		expect(html).not.toMatch(/Hello|<nav>|Found/);
	});

	it('reads nothing', async () => {
		expect((await send(`${SITE}/spotify/import`, { method: 'POST' })).status).toBe(401);
		expect(calls).toEqual([]);
	});
});

describe('reading the library', () => {
	it.each([
		['/concerts', 'Home'],
		['/concerts/bands', 'Bands'],
	])('shows the header on %s with %s marked as the active view', async (path, active) => {
		const { headers } = await connect();
		const html = await (await send(`https://raresp.net${path}`, { headers })).text();
		expect(html).toContain('<a href="/concerts"');
		expect(html).toContain('<a href="/concerts/bands"');
		expect(html.match(/<a [^>]*aria-current="page"[^>]*>(\w+)<\/a>/g)).toHaveLength(1);
		expect(html).toMatch(new RegExp(`aria-current="page">${active}</a>`));
	});

	it('counts followed, top and saved artists in small steps', async () => {
		const { headers } = await connect();
		const answers = await readAll(headers);
		expect(answers.map((answer) => answer.text ?? answer.goto)).toContain('Reading your saved songs: 200 of 620');
		const row = (id: string) =>
			env.DB.prepare('SELECT followed, year_rank, half_rank, saved_songs FROM spotify_artists WHERE artist_id = ?').bind(id).first();
		expect(await row('id0')).toEqual({ followed: 1, year_rank: 1, half_rank: 1, saved_songs: 620 });
		expect(await row('id99')).toEqual({ followed: 0, year_rank: 100, half_rank: 100, saved_songs: 0 });
		expect(await row('id100')).toEqual({ followed: 0, year_rank: null, half_rank: null, saved_songs: 9 });
		const html = await (await send(SITE, { headers })).text();
		expect(html).toContain('Found 170 artists');
		expect(html).toContain('60 you follow, 100 among your most played, 71 with saved songs.');
		expect(html).toContain('Ranks from Spotify: 100 for the last year (it reports 130), 100');
		expect(html).not.toContain('Invented Band');
	});

	it('does not take a repeated page for ranks above 50', async () => {
		spotify.topPages = 1;
		const { headers } = await connect();
		await readAll(headers);
		expect(await env.DB.prepare('SELECT year_ranks, half_ranks FROM imports').first()).toEqual({ year_ranks: 50, half_ranks: 50 });
	});

	it('stops at 50 top artists when Spotify refuses the second page', async () => {
		spotify.refused = (url) => (url.pathname === '/v1/me/top/artists' && url.searchParams.get('offset') === '50' ? 400 : undefined);
		const { headers } = await connect();
		expect((await readAll(headers)).at(-1)).toEqual({ goto: '/concerts/choose' });
		expect(await env.DB.prepare('SELECT year_ranks, half_ranks FROM imports').first()).toEqual({ year_ranks: 50, half_ranks: 50 });
	});

	it('does not wait for an exhausted quota', async () => {
		const { headers } = await connect();
		const step = async () => (await send(`${SITE}/spotify/import`, { method: 'POST', headers })).json();
		spotify.quota = true;
		await step();
		await step();
		expect(await step()).toEqual({ message: 'Spotify cannot be read right now. Reload this page later to carry on.' });
	});

	it.each([
		['60', 'about 1 minute'],
		['1190', 'about 20 minutes'],
		['40000', 'about 11 hours'],
	])('says so when Spotify asks to wait %s seconds', async (seconds, time) => {
		const { headers } = await connect();
		const step = async () => (await send(`${SITE}/spotify/import`, { method: 'POST', headers })).json();
		await step();
		await step();
		spotify.limited = true;
		spotify.retryAfter = seconds;
		expect(await step()).toEqual({
			wait: Number(seconds),
			text: `Spotify asks us to wait ${time}. You can leave this page and come back.`,
		});
		spotify.limited = false;
		expect((await readAll(headers)).at(-1)).toEqual({ goto: '/concerts/choose' });
	});

	it('counts a step once when two tabs run it together', async () => {
		spotify.saved = 50;
		const { headers } = await connect();
		const step = () => send(`${SITE}/spotify/import`, { method: 'POST', headers });
		await step();
		await step();
		await Promise.all([step(), step()]);
		expect(await env.DB.prepare("SELECT saved_songs FROM spotify_artists WHERE artist_id = 'id0'").first('saved_songs')).toBe(50);
	});

	it('waits as long as Spotify asks, then carries on', async () => {
		const { headers } = await connect();
		const step = async () => (await send(`${SITE}/spotify/import`, { method: 'POST', headers })).json();
		spotify.limited = true;
		await step();
		await step();
		expect(await step()).toEqual({ wait: 7 });
		spotify.limited = false;
		expect((await readAll(headers)).at(-1)).toEqual({ goto: '/concerts/choose' });
	});
});
