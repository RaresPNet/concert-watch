import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { concerts, decideConcert } from '../src/concerts';
import { save } from '../src/reading';
import { bandsPage, countdown, homeContent } from '../src/screens';
import { testDatabase } from './database';

// Invented bands and pages.
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 26, 9);
let env: Env;
let dispose: () => Promise<void>;

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB } as unknown as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	vi.spyOn(Date, 'now').mockReturnValue(NOW);
	const { DB } = env;
	await DB.batch([
		...['jobs', 'imports', 'artists', 'watches', 'sources', 'readings', 'events', 'evidence'].map((table) => DB.prepare(`DELETE FROM ${table}`)),
		DB.prepare("INSERT INTO imports (user_id, phase) VALUES ('me', 'done')"),
		DB.prepare("INSERT INTO artists (id, name) VALUES (1, 'Quiet Circuit'), (2, 'Paper <Harbour>'), (3, 'Soft Relay')"),
		DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand, muted) VALUES ('me', 1, 50, 0, 0), ('me', 2, 90, 0, 1), ('other', 3, 90, 0, 0)"),
		DB.prepare(`INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (1, 1, 'https://quiet.example.com/tour', 'tour_page', 1),
			(2, 2, 'https://paper.example.com/', 'tour_page', 1), (3, 3, 'https://relay.example.com/', 'tour_page', 1), (4, 1, 'https://venue.example.com/', 'other', 1)`),
		DB.prepare("INSERT INTO readings (source_id, state, done, read_at, checked_at, again_at) SELECT id, 'code', 'code', 5, ?1, ?2 FROM sources").bind(NOW, NOW + 100 * DAY),
	]);
});

async function concert(id: number, date: string, city: string, { artist = 1, source = 0, doubt = null as string | null, read = 5, venue = null as string | null } = {}) {
	await env.DB.batch([
		env.DB.prepare('INSERT INTO events (id, artist_id, date, city_key, found_at) VALUES (?, ?, ?, ?, ?)').bind(id, artist, date, `${city.toLowerCase()} ${id}`, NOW - 10 * DAY),
		env.DB.prepare('INSERT INTO evidence (event_id, source_id, read_at, city, venue, passage, doubt, sure, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)')
			.bind(id, source || artist, read, city, venue, '', doubt, NOW),
	]);
}
const home = () => homeContent(env, 'me');
/** The entries of the queue, as their text. */
const queue = (html: string) => [...html.matchAll(/<li><a href="#concert-[^>]*>(.*?)<\/a><\/li>/g)].map(([, inner]) => inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

describe('the player on Home', () => {
	it('queues only confirmed, listed, coming dates of the watched bands, by date', async () => {
		await concert(1, '2027-03-05', 'Sibiu');
		await concert(2, '2027-02-05', 'Cluj', { artist: 2 });
		await concert(3, '2027-01-05', 'Unsure', { doubt: 'Not clear.' });
		await concert(4, '2027-01-06', 'Gone', { read: 1 });
		await concert(5, '2026-01-06', 'Over');
		await concert(6, '2027-01-07', 'Elsewhere', { artist: 3 });
		const html = await home();
		// The muted band stays.
		expect(queue(html)).toEqual(['5 Feb 2027 Paper &lt;Harbour&gt; Cluj', '5 Mar 2027 Quiet Circuit Sibiu']);
		expect(html).not.toMatch(/Unsure|Gone|Over|Elsewhere|<Harbour>/);
		// The first one is shown, the others wait.
		expect(html).toContain('<section class="now" data-key="2-2027-02-05" data-play="https://paper.example.com/" data-said="Paper &lt;Harbour&gt;, 5 Feb 2027, Cluj">');
		expect(html).toContain('<section class="now" data-key="1-2027-03-05" data-play="https://quiet.example.com/tour" data-said="Quiet Circuit, 5 Mar 2027, Sibiu" hidden>');
		expect(html).toContain('href="#concert-1-2027-03-05"');
		expect(html).toContain('role="status"');
		expect(html).toContain('rel="noopener noreferrer"');
	});

	it('shows two entries of one day as one concert, with each city and its source', async () => {
		await concert(1, '2027-03-05', 'Sibiu', { venue: '"><script>' });
		await concert(2, '2027-03-05', 'Cluj', { source: 4 });
		const html = await home();
		expect(queue(html)).toEqual(['5 Mar 2027 Quiet Circuit Sibiu, Cluj']);
		expect(html).toContain('href="https://quiet.example.com/tour"');
		expect(html).toContain('href="https://venue.example.com/"');
		expect(html).toContain('&quot;&gt;&lt;script&gt;');
		expect(html).not.toContain('"><script>');
	});

	it('opens nothing that is not a web page', async () => {
		await env.DB.prepare("UPDATE sources SET url = 'javascript:alert(1)' WHERE id = 1").run();
		await concert(1, '2027-03-05', 'Sibiu');
		expect(await home()).not.toContain('javascript:');
	});

	it('says so without concerts, and when the next check is', async () => {
		const html = await home();
		expect(html).toContain('No new dates yet');
		expect(html).toContain('Next check');
		expect(html).not.toContain('class="player"');
		await env.DB.prepare('DELETE FROM sources').run();
		expect(await home()).not.toContain('Next check');
	});

	it('is linked from each confirmed date in Bands', async () => {
		await concert(1, '2027-03-05', 'Sibiu');
		await concert(2, '2027-04-05', 'Unsure', { doubt: 'Not clear.' });
		const html = await bandsPage(env, 'me', { name: 'Rareș', other: { name: 'Paula', id: null } }, new URLSearchParams());
		expect(html).toContain('<a href="/concerts#concert-1-2027-03-05">');
		expect(html).not.toContain('#concert-1-2027-04-05');
	});

	it('notes when a date was first found, and keeps that', async () => {
		const reading = { date: '2027-03-05', end: null, city: 'Sibiu', venue: null, passage: '', doubt: null };
		for (const read_at of [1000, 2000]) await env.DB.batch(save(env, { source_id: 1, artist_id: 1, read_at }, [reading]));
		expect(await env.DB.prepare('SELECT found_at FROM events').first('found_at')).toBe(1000);
	});
});

describe('one concert that pages name differently', () => {
	// Source 1 is the band's own tour page, source 4 another page.
	const two = async (a: [city: string, venue: string | null], b: [city: string, venue: string | null], second: { doubt?: string; read?: number } = {}) => {
		await concert(1, '2027-03-05', a[0], { venue: a[1], source: 4 });
		await concert(2, '2027-03-05', b[0], { venue: b[1], ...second });
	};
	const found = async () => (await concerts(env)).get(1) ?? [];
	const decide = (id: number, value: number) => env.DB.prepare('UPDATE events SET decided = ?2 WHERE id = ?1').bind(id, value).run();
	const PAGES = ['https://quiet.example.com/tour', 'https://venue.example.com/'];
	const urls = (all: Awaited<ReturnType<typeof found>>) => all.flatMap((one) => one.sources.map(({ url }) => url)).sort();

	it.each<[string, [string, string | null], [string, string | null]]>([
		['two spellings of a city', ['Köln', 'Gloria'], ['Cologne', 'GLORIA']],
		['a room of the venue', ['Kopenhagen', 'Pumpehuset - Kransalen'], ['Copenhagen', 'Pumpehuset']],
		['one city without a venue', ['Antwerpen', null], ['antwerpen', 'Trix']],
		['no city on one page', ['', 'Trix'], ['Antwerp', 'Trix.']],
		['the same plain name in one city', ['Wien', 'Arena'], ['Wien', 'arena']],
	])('is one line with %s', async (_, a, b) => {
		await two(a, b);
		const all = await found();
		expect(all).toHaveLength(1);
		expect(urls(all)).toEqual(PAGES);
		// As the band's own page writes it, where it does.
		expect(all[0]).toMatchObject({ city: b[0] || a[0], venue: b[1] ?? a[1], status: 'confirmed' });
	});

	it.each<[string, [string, string | null], [string, string | null]]>([
		['two venues', ['Sibiu', 'Flying Circus'], ['Sibiu', 'Form Space']],
		['two cities without a venue', ['Köln', null], ['Cologne', null]],
		['a venue in one city only', ['Köln', null], ['Cologne', 'Gloria']],
		['a word that says nothing', ['Wien', 'Arena'], ['Graz', 'Arena Nova']],
		['the same plain name in two cities', ['Wien', 'Club'], ['Graz', 'Club']],
		['a part of a word', ['Sibiu', 'Form'], ['Cluj', 'Formspace']],
	])('stays two with %s', async (_, a, b) => {
		await two(a, b);
		expect(await found()).toHaveLength(2);
		expect(urls(await found())).toEqual(PAGES);
	});

	it('does not let a page without a venue join two venues', async () => {
		await two(['Sibiu', 'Flying Circus'], ['Sibiu', 'Form Space']);
		await concert(3, '2027-03-05', 'Sibiu', { source: 4 });
		expect((await found()).map((one) => one.venue)).toEqual(['Flying Circus', 'Form Space']);
	});

	it('is confirmed when one page confirms it', async () => {
		await two(['Köln', 'Gloria'], ['Cologne', 'Gloria'], { doubt: 'Not clear.' });
		expect(await found()).toMatchObject([{ status: 'confirmed', decided: false, doubt: null, city: 'Cologne' }]);
	});

	it('is not hidden or doubted by an entry that no page lists', async () => {
		await two(['Köln', 'Gloria'], ['Cologne', 'Gloria'], { read: 1 });
		await decide(2, 0);
		expect(await found()).toMatchObject([{ status: 'confirmed', city: 'Köln', listed: [4] }]);
		await env.DB.prepare('UPDATE events SET decided = NULL').run();
		const [one] = await found();
		expect(one).toMatchObject({ status: 'confirmed', city: 'Köln', listed: [4] });
		expect(urls([one])).toEqual(PAGES);
		// Home does not say that the other page still lists it.
		expect(await home()).not.toContain('quiet.example.com');
	});

	it('puts a page that dropped the concert last, also when another page dropped it too', async () => {
		// Page 4 now writes Köln. It wrote Cologne before, as page 1 did, which has the lower id and lists nothing now.
		await concert(1, '2027-03-05', 'Köln', { venue: 'Gloria', source: 4 });
		await concert(2, '2027-03-05', 'Cologne', { venue: 'Gloria', source: 4, read: 1 });
		await env.DB.prepare("INSERT INTO evidence (event_id, source_id, read_at, city, venue, passage, sure, seen_at) VALUES (2, 1, 1, 'Cologne', 'Gloria', '', 1, ?)").bind(NOW).run();
		await env.DB.prepare("UPDATE sources SET kind = 'other' WHERE id = 1").run();
		const [one] = await found();
		expect(one.sources.map(({ source_id }) => source_id)).toEqual([4, 1]);
		expect(one.listed).toEqual([4]);
	});

	it('keeps what a person said, a confirmation before a dismissal', async () => {
		await two(['Köln', 'Gloria'], ['Cologne', 'Gloria']);
		await decide(1, 0);
		expect(await found()).toMatchObject([{ status: 'dismissed', decided: true }]);
		await decide(2, 1);
		expect(await found()).toMatchObject([{ status: 'confirmed' }]);
	});

	it('takes the buttons of its row to all of its entries', async () => {
		await two(['Köln', 'Gloria'], ['Cologne', 'Gloria'], { doubt: 'Not clear.' });
		await env.DB.prepare("UPDATE evidence SET doubt = 'Not clear.'").run();
		const html = await bandsPage(env, 'me', { name: 'Rareș', other: { name: 'Paula', id: null } }, new URLSearchParams());
		expect(html).toContain('name="event" value="2 1"');
		for (const page of PAGES) expect(html).toContain(`href="${page}"`);
		const form = new FormData();
		form.set('do', 'dismiss-date');
		form.set('event', '2 1');
		expect(await decideConcert(env, 'me', form)).toBe(true);
		expect((await env.DB.prepare('SELECT decided FROM events').all()).results).toEqual([{ decided: 0 }, { decided: 0 }]);
	});

	it('links to each page on Home, at the address it had', async () => {
		await two(['Köln', 'Gloria'], ['Cologne', 'Gloria']);
		const html = await home();
		expect(queue(html)).toEqual(['5 Mar 2027 Quiet Circuit Cologne']);
		expect(html).toContain('href="#concert-1-2027-03-05"');
		for (const page of PAGES) expect(html).toContain(`href="${page}"`);
	});
});

describe('the countdown', () => {
	it('runs from the day it was found to the day of the concert', () => {
		expect(countdown(NOW - 10 * DAY, '2027-01-05', NOW)).toEqual({ percent: 50, left: '10 days left' });
		expect(countdown(NOW - DAY, '2026-12-27', NOW)).toEqual({ percent: 50, left: '1 day left' });
	});

	it('stays on the bar with a missing or equal day, and a concert that has begun', () => {
		expect(countdown(null, '2027-01-05', NOW)).toEqual({ percent: 0, left: '10 days left' });
		expect(countdown(NOW, '2026-12-26', NOW)).toEqual({ percent: 100, left: 'Today' });
		expect(countdown(NOW + 30 * DAY, '2027-01-05', NOW).percent).toBe(0);
		expect(countdown(NOW - 10 * DAY, '2026-12-25', NOW)).toEqual({ percent: 100, left: 'On now' });
	});
});
