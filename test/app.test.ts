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

	it('sends the trailing slash of Bands to its one address', async () => {
		const response = await get('https://raresp.net/concerts/bands/?show=review');
		expect(response.status).toBe(301);
		expect(response.headers.get('location')).toBe('https://raresp.net/concerts/bands?show=review');
	});

	it.each(['', '/', '/bands', '/bands/', '/logo.png', '/spotify/login', '/spotify/callback?code=a&state=b', '/nothing'])(
		'sends plain http on to https, at /concerts%s',
		async (path) => {
			const response = await get(`http://raresp.net/concerts${path}`);
			expect(response.status).toBe(308);
			expect(response.headers.get('location')).toBe(`https://raresp.net/concerts${path}`);
		},
	);

	it('leaves this computer on http', async () => {
		expect((await get('http://127.0.0.1:8787/concerts')).status).toBe(200);
		expect((await get('http://localhost:8787/concerts')).headers.get('location')).toBeNull();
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
