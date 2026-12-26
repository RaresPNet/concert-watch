import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addressOf } from '../src/brand';
import app from '../src/index';
import { hash } from '../src/session';
import { testDatabase } from './database';

const COOKIE = 'invented-session';
let env: Env;
let dispose: () => Promise<void>;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB } as Env;
	dispose = database.dispose;
	await env.DB.prepare("INSERT INTO people VALUES ('Rareș', 'listener')").run();
	await env.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash(COOKIE), 'listener', Date.now() + 1e9).run();
}, 60_000);

afterAll(() => dispose());

const send = (address: string, cookie = `session=${COOKIE}`) => app.fetch(new Request(address, { headers: { cookie } }), env);
const read = async (path: string, cookie?: string) => (await send(`https://raresp.net${path}`, cookie)).text();

/** The addresses of the tab icons that a page names. */
const icons = (page: string) => [...page.matchAll(/<link rel="icon"[^>]* href="([^"]+)"/g)].map((found) => found[1]);

const FILES = [
	['eye-logo', 'png', 'image/png'],
	['eye-motion', 'webp', 'image/webp'],
	['favicon-32', 'png', 'image/png'],
	['favicon', 'ico', 'image/x-icon'],
] as const;

/** Where the pages find a file. */
async function address(name: string, extension: string) {
	const home = await read('/concerts');
	const found = home.match(new RegExp(`/concerts/${name}\\.[0-9a-f]{8}\\.${extension}`));
	expect(found, `the page names no ${name}.${extension}`).not.toBeNull();
	return found![0];
}

describe('the tab icon and the logo', () => {
	it('names the tab icon on every page', async () => {
		const pages = [await read('/concerts', ''), await read('/concerts'), await read('/concerts/bands'), await read('/concerts/choose')];
		// "Choose bands" while the library is still being read.
		await env.DB.prepare('INSERT INTO imports (user_id) VALUES (?)').bind('listener').run();
		pages.push(await read('/concerts/choose'));
		await env.DB.prepare('DELETE FROM imports').run();

		const expected = [await address('favicon', 'ico'), await address('favicon-32', 'png')];
		for (const page of pages) expect(icons(page)).toEqual(expected);
	});

	it('puts the eye and the greeting into one link to Home, on every page with the greeting', async () => {
		for (const path of ['/concerts', '/concerts/bands', '/concerts/choose']) {
			const page = await read(path);
			const link = page.match(/<a id="home" href="\/concerts">[\s\S]*?<\/a>/)?.[0];
			expect(link, path).toContain('data-eye-logo');
			expect(link, path).toMatch(/<img src="\/concerts\/eye-logo\.[0-9a-f]{8}\.png" width="48" height="32" alt="">/);
			expect(link, path).toContain('Hello, Rareș');
		}
		expect(await read('/concerts', '')).not.toContain('data-eye-logo');
	});

	it.each(FILES)('serves %s.%s unchanged, with its type, to be kept', async (name, extension, type) => {
		// Also without a login: the tab icon is on the page that asks for one.
		const response = await send(`https://raresp.net${await address(name, extension)}`, '');
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe(type);
		expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
		expect(Buffer.from(await response.arrayBuffer())).toEqual(readFileSync(`src/brand/${name}.${extension}`));
	});

	it.each(FILES)('serves %s.%s on no other host', async (name, extension) => {
		const path = await address(name, extension);
		for (const host of ['concert-watch.example.workers.dev', 'example.com']) {
			expect((await send(`https://${host}${path}`)).status).toBe(404);
		}
	});

	it('gives a changed file a new address, so that no browser keeps the old one', () => {
		const one = addressOf('eye-logo.png', new Uint8Array([1, 2, 3]).buffer);
		expect(one).toMatch(/^\/concerts\/eye-logo\.[0-9a-f]{8}\.png$/);
		expect(addressOf('eye-logo.png', new Uint8Array([1, 2, 4]).buffer)).not.toBe(one);
		expect(addressOf('eye-logo.png', new Uint8Array([1, 2, 3]).buffer)).toBe(one);
	});
});
