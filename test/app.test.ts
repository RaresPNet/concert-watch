import { describe, expect, it } from 'vitest';
import app from '../src/index';

// No cookie, so no request here reaches the database. What a connection shows is in spotify.test.ts.
const get = (address: string) => app.fetch(new Request(address), {} as Env);

describe('the app at raresp.net/concerts', () => {
	it('sends the trailing slash to the one address', async () => {
		const response = await get('https://raresp.net/concerts/?from=email');
		expect(response.status).toBe(301);
		expect(response.headers.get('location')).toBe('https://raresp.net/concerts?from=email');
	});

	it.each(['/', '/concertsx', '/concerts/nothing', '/concerts/__test-resolve', '/__test-resolve', '/bands'])(
		'answers "not found" on %s',
		async (path) => {
			expect((await get(`https://raresp.net${path}`)).status).toBe(404);
		},
	);
});

describe('every other host, such as workers.dev', () => {
	const paths = ['/', '/concerts', '/concerts/', '/concerts/bands', '/__test-resolve', '/admin/reset-onboarding', '/mcp/x'];

	it.each(paths)('answers "not found" on %s', async (path) => {
		expect((await get(`https://concert-watch.example.workers.dev${path}`)).status).toBe(404);
		expect((await get(`https://example.com${path}`)).status).toBe(404);
	});
});
