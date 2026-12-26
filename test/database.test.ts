import { afterAll, beforeAll, expect, it } from 'vitest';
import { testDatabase } from './database';

// The tests' database must refuse what D1 refuses, or code that fails on the live app passes here.
let database: Awaited<ReturnType<typeof testDatabase>>;

beforeAll(async () => {
	database = await testDatabase();
}, 60_000);

afterAll(() => database.dispose());

it.each([
	['a Date', new Date(0)],
	['a URL', new URL('https://example.com/')],
])('refuses to bind %s, alone and in a batch', async (_what, value) => {
	const { DB } = database;
	const bound = DB.prepare('SELECT ?').bind(value);
	await expect(bound.first()).rejects.toThrow('cannot bind');
	await expect(DB.batch([DB.prepare('SELECT 1'), bound])).rejects.toThrow('cannot bind');
});
