import { describe, expect, it } from 'vitest';
import app from '../src/index';

const get = (address: string) => app.fetch(new Request(address));

describe('the app at raresp.net/concerts', () => {
	it.each([
		['/concerts', 'Home'],
		['/concerts?from=email', 'Home'],
		['/concerts/bands', 'Bands'],
	])('shows the header on %s with %s marked as the active view', async (path, active) => {
		const response = get(`https://raresp.net${path}`);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
		const html = await response.text();
		expect(html).toContain('<a href="/concerts"');
		expect(html).toContain('<a href="/concerts/bands"');
		expect(html.match(/<a [^>]*aria-current="page"[^>]*>(\w+)<\/a>/g)).toHaveLength(1);
		expect(html).toMatch(new RegExp(`aria-current="page">${active}</a>`));
	});

	it('sends the trailing slash to the one address', () => {
		const response = get('https://raresp.net/concerts/?from=email');
		expect(response.status).toBe(301);
		expect(response.headers.get('location')).toBe('https://raresp.net/concerts?from=email');
	});

	it.each(['/', '/concertsx', '/concerts/nothing', '/concerts/__test-resolve', '/__test-resolve', '/bands'])(
		'answers "not found" on %s',
		(path) => {
			expect(get(`https://raresp.net${path}`).status).toBe(404);
		},
	);

	it.each(['http://127.0.0.1:8787/concerts', 'http://localhost:8787/concerts'])('also runs on this computer at %s', (address) => {
		expect(get(address).status).toBe(200);
	});
});

describe('every other host, such as workers.dev', () => {
	const paths = ['/', '/concerts', '/concerts/', '/concerts/bands', '/__test-resolve', '/admin/reset-onboarding', '/mcp/x'];

	it.each(paths)('answers "not found" on %s', (path) => {
		expect(get(`https://concert-watch.example.workers.dev${path}`).status).toBe(404);
		expect(get(`https://example.com${path}`).status).toBe(404);
	});
});
