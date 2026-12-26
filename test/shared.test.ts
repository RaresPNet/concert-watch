// What the two of us see of each other's bands. All bands are invented.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/index';
import { hash } from '../src/session';
import { loudness } from '../src/bands';
import { daysBetweenChecks, startingVolume } from '../src/volume';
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

const NAMES = { r: 'Rareș', p: 'Paula' } as const;
type Who = keyof typeof NAMES;
const other = (who: Who): Who => (who === 'r' ? 'p' : 'r');
const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values).run();
const all = async (sql: string) => (await env.DB.prepare(sql).all()).results;

async function connect(who: Who) {
	await run('INSERT INTO people (name, spotify_id) VALUES (?, ?)', NAMES[who], who);
	await run("INSERT INTO users VALUES (?, 't', 't', ?)", who, Date.now() + 1e9);
	await run('INSERT INTO sessions VALUES (?, ?, ?)', await hash(who), who, Date.now() + 1e9);
	await run("INSERT INTO imports (user_id, phase) VALUES (?, 'done')", who);
}

async function watches(who: Who, id: number, volume: number, muted = 0) {
	await run('INSERT INTO watches (user_id, artist_id, volume, set_by_hand, muted) VALUES (?, ?, ?, 1, ?)', who, id, volume, muted);
	await run('INSERT INTO has_watched VALUES (?) ON CONFLICT DO NOTHING', who);
}

const LONG = 'The Extraordinarily Long Named Midnight Orchestra of Somewhere Far Away';

beforeEach(async () => {
	for (const table of ['people', 'users', 'sessions', 'imports', 'spotify_artists', 'offered', 'artists', 'watches', 'has_watched', 'jobs']) {
		await run(`DELETE FROM ${table}`);
	}
	await run(
		"INSERT INTO artists (id, spotify_id, name) VALUES (1, 'a1', 'Both Band'), (2, 'a2', 'Rares Only'), (3, 'a3', 'Paula Only'), (4, 'a4', '<b>\"Tags\" & Co')",
	);
	vi.unstubAllGlobals();
});

/** Both connected. Band 1 is watched by both, 2 by Rareș, 3 and 4 by Paula. */
async function both() {
	await connect('r');
	await connect('p');
	await watches('r', 1, 70);
	await watches('p', 1, 30, 1);
	await watches('r', 2, 60);
	await watches('p', 3, 40);
	await watches('p', 4, 90);
}
/** The bands that only this one watches. */
const ONLY = { r: [2], p: [4, 3] };

const get = (path: string, who: Who) => app.fetch(new Request(SITE + path, { headers: { cookie: `session=${who}` } }), env);
const read = async (path: string, who: Who) => (await get(path, who)).text();
const post = (path: string, who: Who, fields: Record<string, string | number>) =>
	app.fetch(
		new Request(SITE + path, {
			method: 'POST',
			headers: { cookie: `session=${who}`, origin: 'https://raresp.net' },
			body: new URLSearchParams(Object.entries(fields).map(([k, v]) => [k, String(v)])),
		}),
		env,
	);

/** The rows of a list by the ID of the band, in the order shown. */
const rows = (html: string) => new Map([...html.matchAll(/<li class="row" data-id="(\w+)"([\s\S]*?)\n<\/li>/g)].map(([, id, row]) => [id, row]));
const ids = (html: string) => [...rows(html).keys()].map(Number);
const hearted = (html: string) => [...rows(html)].filter(([, row]) => row.includes('class="heart"')).map(([id]) => Number(id));

describe.each(['r', 'p'] as const)('for %s', (who) => {
	const them = NAMES[other(who)];
	beforeEach(both);

	it('marks the shared band with a heart and counts it, muted or not', async () => {
		const html = await read('/bands', who);
		expect(hearted(html)).toEqual([1]);
		expect(html).toContain(`${them} watches this too`);
		expect(html).toMatch(/href="\/concerts\/bands\?show=common"[^>]*>.*In common <span id="common">1<\/span>/);
		// Outside the name, which the search and the questions read.
		expect(rows(html).get('1')).toContain('<span class="name">Both Band</span><span class="heart">');
		const filtered = await read('/bands?show=common', who);
		expect(ids(filtered)).toEqual([1]);
		expect(filtered).toContain('id="find"');
		expect(filtered).toContain('name="show" value="common"');
		expect(filtered).not.toContain('action="/concerts/bands/approve-all"');
	});

	it('stays on the filter after an action in a row', async () => {
		const answer = await post('/bands/sources', who, { id: 1, do: 'add', url: 'not a link', show: 'common' });
		expect(answer.headers.get('location')).toContain('/concerts/bands?show=common&');
	});

	it('lists the other one in the menu and their bands, loudest first, with nothing to change', async () => {
		expect(await read('/bands', who)).toContain(`<a href="/concerts/theirs">${them}</a></nav>`);
		const html = await read('/theirs', who);
		expect(html).toContain(`<a href="/concerts/theirs" aria-current="page">${them}</a></nav>`);
		expect(ids(html)).toEqual(who === 'r' ? [4, 3, 1] : [1, 2]);
		expect(hearted(html)).toEqual([1]);
		expect(html).toContain('You watch this too');
		expect(html).toContain('No dates yet');
		expect(html.includes('Muted')).toBe(who === 'r');
		expect(html).not.toMatch(/type="range"|\/concerts\/bands\/|\/concerts\/sync|class="[^"]*remove/);
		expect([...html.matchAll(/<form [^>]*action="([^"]*)"/g)].map(([, action]) => action)).toEqual(
			ONLY[other(who)].map(() => '/concerts/theirs'),
		);
	});

	it('adds a band from their list, and leaves theirs as it was', async () => {
		const theirs = () => all(`SELECT * FROM watches WHERE user_id = '${other(who)}' ORDER BY artist_id`);
		const before = await theirs();
		const [id] = ONLY[other(who)];
		await run('DELETE FROM has_watched WHERE user_id = ?', who);
		const answer = await post('/theirs', who, { id, volume: 3, name: 'Forged', user_id: other(who) });
		expect(answer.status).toBe(303);
		expect(answer.headers.get('location')).toBe(`/concerts/theirs?added=${id}#band-${id}`);
		const after = await read(`/theirs?added=${id}`, who);
		expect(rows(after).get(String(id))).toContain('<span class="muted" role="status">Added</span>');
		expect(hearted(after)).toContain(id);
		expect(hearted(await read('/bands', who))).toEqual(expect.arrayContaining([1, id]));
		expect(await read('/bands', who)).toContain('<span id="common">2</span>');
		expect(hearted(await read('/bands', other(who)))).toEqual(expect.arrayContaining([1, id]));
		expect(await theirs()).toEqual(before);
		// Nothing of mine says anything about the band: it starts at 50, not set by hand.
		expect(await all(`SELECT volume, set_by_hand, muted FROM watches WHERE user_id = '${who}' AND artist_id = ${id}`)).toEqual([
			{ volume: 50, set_by_hand: 0, muted: 0 },
		]);
		expect(await all(`SELECT 1 AS yes FROM has_watched WHERE user_id = '${who}'`)).toEqual([{ yes: 1 }]);
		// Twice does no harm.
		const rowsBefore = await all('SELECT * FROM watches ORDER BY user_id, artist_id');
		expect((await post('/theirs', who, { id })).status).toBe(303);
		expect(await all('SELECT * FROM watches ORDER BY user_id, artist_id')).toEqual(rowsBefore);
	});

	it('shows both lists as they are after a remove', async () => {
		await post('/bands/remove', who, { id: 1 });
		const mine = await read('/bands', who);
		expect(ids(mine)).not.toContain(1);
		expect(mine).not.toContain('show=common');
		const theirs = await read('/bands', other(who));
		expect(ids(theirs)).toContain(1);
		expect(hearted(theirs)).toEqual([]);
		expect(theirs).not.toContain('show=common');
		// Their band is offered to me again, and mine is gone from their view of me.
		expect(rows(await read('/theirs', who)).get('1')).toContain('>Add</button>');
		expect(ids(await read('/theirs', other(who)))).not.toContain(1);
		// Gone from them too: nothing to add.
		await post('/bands/remove', other(who), { id: 1 });
		expect((await post('/theirs', who, { id: 1 })).status).toBe(303);
		expect(await all('SELECT 1 FROM watches WHERE artist_id = 1')).toEqual([]);
	});

	it('takes no band that the other one does not watch', async () => {
		const everything = () => all('SELECT * FROM watches ORDER BY user_id, artist_id');
		const before = await everything();
		for (const id of [ONLY[who][0], 999, 'x']) expect((await post('/theirs', who, { id })).status).toBe(303);
		expect(await everything()).toEqual(before);
	});

	it('starts an added band at the volume of my own listening', async () => {
		const [id] = ONLY[other(who)];
		await run("INSERT INTO spotify_artists (user_id, artist_id, name, followed, year_rank, half_rank, saved_songs) VALUES (?, ?, 'x', 0, 1, NULL, 30)", who, `a${id}`);
		await post('/theirs', who, { id });
		expect(await all(`SELECT volume FROM watches WHERE user_id = '${who}' AND artist_id = ${id}`)).toEqual([{ volume: startingVolume(30, 1, null) }]);
	});

	it('does not ask for a new search of a band that has one', async () => {
		const [id] = ONLY[other(who)];
		const searches = () => all(`SELECT * FROM jobs WHERE type = 'research' AND input ->> 'artist_id' = ${id}`);
		await run("INSERT INTO jobs (type, input) VALUES ('research', json_object('artist_id', ?))", id);
		await post('/theirs', who, { id });
		expect(await searches()).toHaveLength(1);
	});

	it('marks a band in Choose bands that the other one watches, also one added by name', async () => {
		const [id] = ONLY[other(who)];
		await run("INSERT INTO spotify_artists (user_id, artist_id, name, followed, year_rank, half_rank, saved_songs) VALUES (?1, ?2, 'Theirs', 1, NULL, NULL, 0), (?1, 'new', 'New Band', 1, NULL, NULL, 0)", who, `a${id}`);
		const html = await read('/choose', who);
		expect(rows(html).get(`a${id}`)).toContain('<span class="heart">');
		expect(rows(html).get(`a${id}`)).toContain(`${them} watches this too`);
		expect(rows(html).get('new')).not.toContain('class="heart"');
		vi.stubGlobal('fetch', async () => Response.json({ artists: { items: [{ id: `a${id}`, name: 'Theirs' }] } }));
		expect(await (await post('/choose/add', who, { name: 'theirs' })).json()).toEqual({
			add: { id: `a${id}`, name: 'Theirs', volume: 50, shared: true },
		});
		// The empty row that the script fills in has the heart, hidden.
		expect(html).toContain(`<span class="heart" hidden>`);
	});
});

describe('the names and pages', () => {
	it('escapes a name and keeps a long one', async () => {
		await both();
		await run('UPDATE artists SET name = ? WHERE id = 3', LONG);
		const html = await read('/theirs', 'r');
		expect(html).toContain('&lt;b&gt;&quot;Tags&quot; &amp; Co');
		expect(html).not.toContain('<b>"Tags"');
		expect(html).toContain('aria-label="Add &lt;b&gt;&quot;Tags&quot; &amp; Co"');
		expect(html).toContain(LONG);
	});

	it('has one line for an empty list, and leaves the preview for Rareș as it was', async () => {
		await connect('r');
		await connect('p');
		expect(await read('/theirs', 'r')).toContain('<p>Paula watches no band yet.</p>');
		expect((await get('/paula', 'r')).status).toBe(200);
		expect((await get('/paula', 'p')).status).toBe(404);
		expect(await read('', 'p')).toContain('class="welcome"');
	});

	it('has no list before the other one has connected', async () => {
		await connect('r');
		await watches('r', 1, 50);
		expect(await read('/bands', 'r')).toContain('<a href="/concerts/paula">Paula</a></nav>');
		expect(await read('/bands', 'r')).not.toMatch(/concerts\/theirs|show=common|class="heart"/);
		expect((await get('/theirs', 'r')).status).toBe(404);
		expect((await post('/theirs', 'r', { id: 3 })).status).toBe(404);
	});

	it('does not add for someone who is not logged in', async () => {
		await both();
		const answer = await post('/theirs', 'x' as Who, { id: 3 });
		expect(answer.headers.get('location')).toBe('/concerts');
		expect(await all('SELECT 1 FROM watches WHERE artist_id = 3')).toHaveLength(1);
	});

	it('has a heart on Home for a shared concert only, until the other one removes the band', async () => {
		await both();
		const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
		for (const id of [1, 2]) {
			await run("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (?1, ?1, 'https://example.com/' || ?1, 'tour_page', 1)", id);
			await run("INSERT INTO readings (source_id, state, done, read_at, checked_at, again_at) VALUES (?, 'code', 'code', 5, 5, 5)", id);
			await run('INSERT INTO events (id, artist_id, date, city_key, found_at) VALUES (?1, ?1, ?2, ?3, 5)', id, day, `city ${id}`);
			await run("INSERT INTO evidence (event_id, source_id, read_at, city, passage, sure, seen_at) VALUES (?1, ?1, 5, 'Cluj', '', 1, 5)", id);
		}
		const html = await read('', 'r');
		expect(html).toMatch(/<h1>Both Band<span class="heart">/);
		expect(html).toMatch(/<span class="name">Both Band<span class="heart">/);
		expect(html).toContain('<h1>Rares Only</h1>');
		// The list of the other one has the same confirmed date.
		expect(rows(await read('/theirs', 'p')).get('1')).toContain('· Cluj');
		await post('/bands/remove', 'p', { id: 1 });
		expect(await read('', 'r')).not.toContain('class="heart"');
		for (const table of ['sources', 'readings', 'events', 'evidence']) await run(`DELETE FROM ${table}`);
	});
});

describe.each(['r', 'p'] as const)('the volume of a shared band, for %s', (who) => {
	const them = other(who);
	const louder = `${NAMES[them]} has this louder, so it is checked`;
	const every = (days: number) => (days === 1 ? 'every day' : `every ${days} days`);

	/** Band 1 as this one sees it in Bands: the popup, and where the other one's heart stands. */
	async function seen(mine: number, theirs: number, mutedByMe = 0, mutedByThem = 0) {
		await connect('r');
		await connect('p');
		await watches(who, 1, mine, mutedByMe);
		await watches(them, 1, theirs, mutedByThem);
		const row = rows(await read('/bands', who)).get('1')!;
		return { row, tip: /class="tip"[^>]*>([^<]*)</.exec(row)![1], heart: /data-theirs="(\d+)"/.exec(row)?.[1] };
	}
	const days = async () => daysBetweenChecks((await loudness(env)).get(1)!);

	it.each([
		['louder', 80, 30, false],
		['quieter', 30, 80, true],
		['equal', 60, 60, false],
		['a little quieter, with the same days', 99, 100, false],
	])('says the days of the checks when mine is %s', async (_, mine, theirs, told) => {
		const { tip, heart, row } = await seen(mine, theirs);
		const said = every(await days());
		expect(tip).toBe(told ? `${louder} ${said}` : `Checked ${said}`);
		expect(heart).toBe(String(theirs));
		expect(row).toContain(`aria-valuetext="${mine}. ${tip}"`);
		expect(row).toContain('class="marker"');
	});

	it('says that a band I muted is still checked, at the other one\'s volume', async () => {
		const { tip, heart } = await seen(90, 75, 1);
		expect(tip).toBe(`Muted for you, still checked ${every(await days())}`);
		expect(heart).toBe('75');
	});

	it('shows no heart and no notice when the other one muted it', async () => {
		const { tip, heart, row } = await seen(30, 80, 0, 1);
		expect(tip).toBe(`Checked ${every(await days())}`);
		expect(heart).toBeUndefined();
		expect(row).not.toContain('class="marker"');
	});

	it('says "not checked" when both muted it', async () => {
		const { tip, heart } = await seen(30, 80, 1, 1);
		expect(tip).toBe('Muted: not checked');
		expect(heart).toBeUndefined();
	});

	it('gives the script every text, so that the browser works out no days', async () => {
		await seen(30, 80);
		const html = await read('/bands', who);
		const texts = (name: string) => JSON.parse(new RegExp(`const ${name} = (\\[[^\\]]*\\]);`).exec(html)![1]) as string[];
		expect(texts('LOUDER')[80]).toBe(`${louder} ${every(daysBetweenChecks(80))}`);
		expect(texts('STILL')[80]).toBe(`Muted for you, still checked ${every(daysBetweenChecks(80))}`);
		expect(texts('LOUDER')[100]).toBe(`${louder} every day`);
	});

	it('saves only my volume, also below the other one\'s', async () => {
		await seen(70, 60);
		const before = await all(`SELECT * FROM watches WHERE user_id = '${them}'`);
		await post('/bands/volume', who, { id: 1, volume: 5 });
		expect(await all(`SELECT * FROM watches WHERE user_id = '${them}'`)).toEqual(before);
		expect(await all(`SELECT volume FROM watches WHERE user_id = '${who}' AND artist_id = 1`)).toEqual([{ volume: 5 }]);
	});
});
