import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { WELCOME_SCRIPT } from '../src/scripts';
import { testDatabase } from './database';

const SITE = 'https://raresp.net/concerts';
const MESSAGE = 'An invented greeting for the tests.\nIts second line.';
let env: Env;
let dispose: () => Promise<void>;
let calls: number;
/** What the faked Spotify answers to a request for saved songs, instead of the songs. */
let saved: Response | null;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB, SPOTIFY_CLIENT_ID: 'test-client', SPOTIFY_CLIENT_SECRET: 'test-secret' } as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	for (const table of ['people', 'users', 'sessions', 'imports', 'spotify_artists', 'offered', 'artists', 'watches', 'has_watched', 'jobs']) {
		await env.DB.prepare(`DELETE FROM ${table}`).run();
	}
	env.WELCOME_MESSAGE = MESSAGE;
	calls = 0;
	saved = null;
	// The code of a login is the ID of the account. The library is 620 saved songs and nothing else.
	vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
		calls++;
		const url = new URL(input);
		if (url.hostname === 'accounts.spotify.com') {
			const code = new URLSearchParams(String(init?.body)).get('code');
			return Response.json({ access_token: code, refresh_token: 'r', expires_in: 3600 });
		}
		if (url.pathname === '/v1/me') return Response.json({ id: new Headers(init?.headers).get('authorization')!.split(' ')[1] });
		if (url.pathname === '/v1/me/following') return Response.json({ artists: { items: [], cursors: null } });
		if (url.pathname === '/v1/me/top/artists') return Response.json({ items: [], total: 0 });
		if (saved) return saved.clone();
		const offset = Number(url.searchParams.get('offset'));
		const count = Math.min(50, 620 - offset);
		const items = Array.from({ length: count }, () => ({ track: { artists: [{ id: 'a1', name: 'Invented Band' }] } }));
		return Response.json({ items, total: 620, next: offset + count < 620 ? 'more' : null });
	});
});

const send = (address: string, init?: RequestInit) => app.fetch(new Request(address, init), env);

async function connect(account: string) {
	const login = await send(`${SITE}/spotify/login`);
	const state = new URL(login.headers.get('location')!).searchParams.get('state');
	const back = await send(`${SITE}/spotify/callback?code=${account}&state=${state}`, {
		headers: { cookie: login.headers.get('set-cookie')!.split(';')[0] },
	});
	const session = back.headers.getSetCookie().find((value) => value.startsWith('session='))!;
	return { location: back.headers.get('location'), cookie: session.split(';')[0] };
}

async function both() {
	const rares = await connect('first');
	return { rares, paula: await connect('second') };
}

const get = (path: string, cookie = '') => send(SITE + path, { headers: { cookie } });
const read = async (path: string, cookie: string) => (await get(path, cookie)).text();
const post = (path: string, cookie: string, fields: Record<string, string> = {}) =>
	send(SITE + path, { method: 'POST', headers: { cookie, origin: 'https://raresp.net' }, body: new URLSearchParams(fields) });
const step = async (cookie: string) => (await post('/spotify/import', cookie)).json() as Promise<Record<string, unknown>>;

/** Reads until the import is done. */
async function finish(cookie: string) {
	while (!(await step(cookie)).goto);
}

const CONTINUE = '<p id="continue"><a class="button" href="/concerts/choose">Continue</a></p>';
const WAITING = '<p id="continue" hidden>';

describe("Paula's first visit", () => {
	it('greets her with the message and a bar, which shows a share once the total is known', async () => {
		const { paula } = await both();
		expect(paula.location).toBe('/concerts');
		const start = await read('', paula.cookie);
		expect(start).toContain('<span>Dragă iubito,</span>');
		expect(start).toContain(`<p class="message">${MESSAGE}</p>`);
		expect(start).toContain('<progress id="bar" aria-label="Reading from Spotify"></progress>');
		expect(start).toContain(WAITING);
		expect(start).not.toContain('<nav>');

		expect(await step(paula.cookie)).toEqual({ text: 'Reading your artists from Spotify' });
		await step(paula.cookie);
		expect(await step(paula.cookie)).toEqual({ text: 'Reading your saved songs: 200 of 620', read: 200, total: 620 });
		// After a reload it goes on where it was.
		const reload = await read('', paula.cookie);
		expect(reload).toContain('<progress id="bar" aria-label="Reading from Spotify" max="620" value="200"></progress>');
		expect(reload).toContain('Reading your saved songs: 200 of 620');
		expect(reload).toContain(`<p class="message">${MESSAGE}</p>`);
		expect((await step(paula.cookie)).read).toBe(400);
	});

	it('stays after the import, with "Continue", until she watches a band, and then never comes back', async () => {
		const { paula } = await both();
		await finish(paula.cookie);
		const done = await read('', paula.cookie);
		expect(done).toContain(`<p class="message">${MESSAGE}</p>`);
		expect(done).toContain(CONTINUE);
		expect(done).not.toContain('<progress');
		expect(done).not.toContain('spotify/import');
		expect(await read('/choose', paula.cookie)).toContain('Choose bands to watch');

		await post('/choose', paula.cookie, { pick: 'a1', 'name:a1': 'Invented Band', 'volume:a1': '50' });
		const home = await read('', paula.cookie);
		expect(home).toContain('<nav>');
		expect(home).not.toContain(MESSAGE.split('\n')[0]);

		const { id } = (await env.DB.prepare('SELECT id FROM artists').first<{ id: number }>())!;
		await post('/bands/remove', paula.cookie, { id: String(id) });
		expect(await env.DB.prepare('SELECT count(*) AS n FROM watches').first()).toEqual({ n: 0 });
		expect(await read('', paula.cookie)).not.toContain('class="welcome"');
		const again = await connect('second');
		expect(await read('', again.cookie)).not.toContain('class="welcome"');
	});

	it('is not the first visit of Rareș', async () => {
		const rares = await connect('first');
		expect(await read('', rares.cookie)).not.toContain('class="welcome"');
	});

	it.each([undefined, '', ' \r\n'])('has the greeting and the bar only when the secret is %j', async (secret) => {
		env.WELCOME_MESSAGE = secret;
		const { paula } = await both();
		const page = await read('', paula.cookie);
		expect(page).toContain('<progress');
		expect(page).not.toContain('class="message');
		expect(page).not.toContain('welcome-message.txt');
	});

	it('keeps the lines of the message and shows HTML in it as text', async () => {
		env.WELCOME_MESSAGE = '<b>bold</b> & "so"\r\n\r\nThe end.\r\n';
		const { paula } = await both();
		expect(await read('', paula.cookie)).toContain('<p class="message">&lt;b&gt;bold&lt;/b&gt; &amp; &quot;so&quot;\n\nThe end.</p>');
	});
});

describe('the preview', () => {
	it('shows Rareș her page during the import and finished, without reading or changing anything', async () => {
		const rares = await connect('first');
		expect(await read('', rares.cookie)).toContain('<a href="/concerts/paula">Paula</a></nav>');
		expect(await read('/bands', rares.cookie)).toContain('<a href="/concerts/paula">Paula</a></nav>');
		const rows = () => env.DB.prepare('SELECT * FROM imports').all();
		const before = (await rows()).results;
		calls = 0;
		const loading = await read('/paula', rares.cookie);
		const done = await read('/paula?done', rares.cookie);
		for (const page of [loading, done]) {
			expect(page).toContain('<span>Dragă iubito,</span>');
			expect(page).toContain(`<p class="message">${MESSAGE}</p>`);
			expect(page).not.toContain('spotify/import');
		}
		expect(loading).toContain('<progress');
		expect(loading).toContain(WAITING);
		expect(done).toContain(CONTINUE);
		expect(calls).toBe(0);
		expect((await rows()).results).toEqual(before);
	});

	it('names the file and the command while the secret is not stored', async () => {
		env.WELCOME_MESSAGE = undefined;
		const rares = await connect('first');
		expect(await read('/paula', rares.cookie)).toContain('npx wrangler secret put WELCOME_MESSAGE &lt; welcome-message.txt');
	});

	it('leaves the menu once Paula has connected, and still opens for Rareș', async () => {
		const { rares } = await both();
		expect(await read('', rares.cookie)).not.toContain('/concerts/paula"');
		expect((await get('/paula', rares.cookie)).status).toBe(200);
	});

	it('is not there for Paula', async () => {
		const { paula } = await both();
		for (const path of ['/paula', '/paula?done']) {
			const answer = await get(path, paula.cookie);
			expect([answer.status, await answer.text()]).toEqual([404, 'Not found']);
		}
	});

	it('lets nobody read the message without logging in', async () => {
		for (const path of ['', '/paula', '/paula?done', '/bands', '/choose']) {
			const page = await read(path, 'session=wrong');
			expect(page).toContain('Login with Spotify</a>');
			expect(page).not.toContain(MESSAGE.split('\n')[0]);
		}
		const rares = await connect('first');
		expect((await get('/paula', rares.cookie)).headers.get('cache-control')).toBe('no-store');
	});
});

/** The script of the page, run on stand-ins for the parts that it touches. None of them is the message. */
async function run(...answers: object[]) {
	const parts = Object.fromEntries(
		['progress', 'bar', 'continue', 'login', 'expired'].map((id) => [id, { id, textContent: id === 'expired' ? 'Log in again.' : '', hidden: id !== 'bar' && id !== 'progress', max: 0, value: 0 }]),
	);
	const asked: string[] = [];
	const goes: string[] = [];
	const said: string[] = [];
	await new Promise<void>((over) => {
		const fetch = async (address: string) => {
			asked.push(address);
			return { json: async () => answers.shift() ?? Promise.reject(new Error('no answer')) };
		};
		const later = (next: () => void) => {
			said.push(parts.progress.textContent);
			if (answers.length) next();
			else over();
		};
		new Function('document', 'fetch', 'location', 'setTimeout', WELCOME_SCRIPT)(
			{ getElementById: (id: string) => parts[id] },
			fetch,
			{ href: SITE, assign: (to: string) => goes.push(to) },
			later,
		);
		// A script that stops asks for no next step.
		setTimeout(over, 50);
	});
	return { parts, goes, said };
}

describe('the script of her page', () => {
	it('moves the bar, and shows "Continue" at the end without leaving', async () => {
		const { parts, goes } = await run({ text: 'x', read: 200, total: 620 }, { goto: '/concerts/choose?new' });
		expect(parts.bar).toMatchObject({ max: 620, value: 200, hidden: true });
		expect(parts.continue.hidden).toBe(false);
		expect(parts.progress.textContent).toBe('Your artists are ready.');
		expect(goes).toEqual([]);
	});

	it('says that Spotify asks to wait, and that it stopped answering', async () => {
		const wait = await run({ wait: 120, text: 'Spotify asks us to wait.' });
		expect(wait.said).toEqual(['Spotify asks us to wait.']);
		expect(wait.parts.bar.hidden).toBe(false);
		const stopped = await run({ message: 'Spotify cannot be read right now.' });
		expect(stopped.parts.progress.textContent).toBe('Spotify cannot be read right now.');
		expect(stopped.parts.bar.hidden).toBe(true);
		const lost = await run();
		expect(lost.parts.progress.textContent).toBe('Reading stopped. Reload this page to carry on.');
	});

	it('stays when the login has expired, and offers to log in again', async () => {
		const { parts, goes } = await run({ goto: '/concerts?problem=expired' });
		expect(parts.progress.textContent).toBe('Log in again.');
		expect(parts.login.hidden).toBe(false);
		expect(parts.continue.hidden).toBe(true);
		expect(goes).toEqual([]);
	});
});
