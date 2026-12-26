import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { compose, romanianTime, sendDigest, type News } from '../src/digest';
import app from '../src/index';
import { save } from '../src/reading';
import { testDatabase } from './database';

// Invented bands, pages and addresses. The email binding is a stand-in: nothing is sent.
const HOUR = 3_600_000;
const TOUR = 'https://quietcircuit.example.com/tour';
/** 26 December, 09:00 in Romania. */
const MORNING = Date.UTC(2026, 11, 26, 7);
let env: Env;
let dispose: () => Promise<void>;
let now: number;
const send = vi.fn();

beforeAll(async () => {
	const database = await testDatabase();
	env = { DB: database.DB, EMAIL: { send }, OWNER_EMAIL: 'owner@example.com', DIGEST_FROM_ADDRESS: 'news@example.com' } as unknown as Env;
	dispose = database.dispose;
}, 60_000);

afterAll(() => dispose());

beforeEach(async () => {
	now = MORNING;
	vi.spyOn(Date, 'now').mockImplementation(() => now);
	vi.spyOn(console, 'log').mockImplementation(() => {});
	send.mockReset().mockResolvedValue({ messageId: 'invented' });
	const { DB } = env;
	await DB.batch([
		...['jobs', 'artists', 'watches', 'sources', 'readings', 'events', 'evidence', 'emails', 'owner'].map((table) => DB.prepare(`DELETE FROM ${table}`)),
		DB.prepare("INSERT INTO owner (user_id) VALUES ('owner')"),
		DB.prepare("INSERT INTO artists (id, name) VALUES (1, 'Quiet Circuit'), (2, 'Paper Harbour')"),
		DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES ('owner', 1, 50, 0), ('other', 2, 90, 0)"),
		DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (1, 1, ?1, 'tour_page', 1), (2, 2, 'https://paperharbour.example.com/', 'tour_page', 1)").bind(TOUR),
		DB.prepare("INSERT INTO readings (source_id, state, done, read_at, checked_at, again_at) VALUES (1, 'code', 'code', 5, ?1, ?2), (2, 'code', 'code', 5, ?1, ?2)").bind(MORNING, MORNING + 1000 * HOUR),
	]);
});

/** A date that a page lists. It is confirmed unless there is a doubt. */
async function concert(id: number, date: string, city: string, { artist = 1, source = 0, doubt = null as string | null } = {}) {
	await env.DB.batch([
		env.DB.prepare('INSERT INTO events (id, artist_id, date, city_key) VALUES (?, ?, ?, ?)').bind(id, artist, date, city.toLowerCase()),
		env.DB.prepare("INSERT INTO evidence (event_id, source_id, read_at, city, passage, doubt, sure, seen_at) VALUES (?, ?, 5, ?, '', ?, 1, ?)").bind(id, source || artist, city, doubt, now),
	]);
}
const sent = () => send.mock.calls.map(([email]) => email as { to: string; subject: string; text: string; html: string });

describe('the daily email', () => {
	it('sends a confirmed date once, with its source (the repeat test)', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await sendDigest(env);
		await sendDigest(env);
		now += 24 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
		expect(sent()[0]).toMatchObject({ to: 'owner@example.com', from: 'news@example.com', subject: 'Quiet Circuit announced 1 date' });
		expect(sent()[0].text).toContain(`Fri 5 Feb 2027\nSibiu\nListed on quietcircuit.example.com, seen 26 Dec: ${TOUR}`);
		expect(sent()[0].html).toContain(`href="${TOUR}"`);
	});

	it("links to the page that confirms a date, not to the band's own page that doubts it", async () => {
		await env.DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (3, 1, 'https://venue.example.com/', 'other', 1)").run();
		await env.DB.prepare("INSERT INTO readings (source_id, state, done, read_at) VALUES (3, 'code', 'code', 5)").run();
		await concert(1, '2027-02-05', 'Köln', { doubt: 'Not clear.' });
		await concert(2, '2027-02-05', 'Cologne', { source: 3 });
		await env.DB.prepare("UPDATE evidence SET venue = 'Gloria'").run();
		await sendDigest(env);
		expect(sent()[0].text).toContain('Köln, Gloria\nListed on venue.example.com, seen 26 Dec: https://venue.example.com/');
		expect(sent()[0].text).not.toContain(TOUR);
	});

	it('sends one email when two runs come at once', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await Promise.all([sendDigest(env), sendDigest(env)]);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('never sends what a page claims without being confirmed or approved (the Cugir test)', async () => {
		await env.DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (3, 1, 'https://rumour.example.com/', 'added', 0)").run();
		await env.DB.prepare("INSERT INTO readings (source_id, state) VALUES (3, 'code')").run();
		await concert(1, '2027-02-05', 'Cugir', { source: 3 });
		await concert(2, '2027-03-05', 'Cugir', { doubt: 'Not clear.' });
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
		// Confirmed later, by a person: sent then.
		await env.DB.prepare('UPDATE events SET decided = 1 WHERE id = 2').run();
		await sendDigest(env);
		expect(sent()[0].text).toContain('5 Mar 2027');
		expect(sent()[0].text).not.toContain('5 Feb');
	});

	it("keeps another person's bands and muted bands out", async () => {
		await concert(1, '2027-02-05', 'Sibiu', { artist: 2 });
		await concert(2, '2027-02-06', 'Sibiu');
		await env.DB.prepare('UPDATE watches SET muted = 1 WHERE artist_id = 1').run();
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
	});

	it('sends nothing when nobody is noted as the owner', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await env.DB.prepare('DELETE FROM owner').run();
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
	});

	it('tries a failed email again after an hour, at most 5 times a day, and the next day', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		send.mockRejectedValue(Object.assign(new Error('owner@example.com'), { code: 'E_DELIVERY_FAILED' }));
		for (let run = 0; run < 20; run++) {
			await sendDigest(env);
			now += HOUR / 2;
		}
		expect(send).toHaveBeenCalledTimes(5);
		expect(console.log).toHaveBeenLastCalledWith('Sending the email failed with E_DELIVERY_FAILED');
		send.mockResolvedValue({ messageId: 'invented' });
		now = MORNING + 24 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(6);
		expect(sent()[5].text).toContain('5 Feb');
	});

	it('does not send again that day after an error without a code, and sends the dates the next day', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		send.mockRejectedValueOnce(new Error('cut off'));
		await sendDigest(env);
		now += 5 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
		now += 24 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(2);
		expect(sent()[1].text).toContain('5 Feb');
	});

	it('does not send again the day of a stopped run, and sends its dates the next day', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await env.DB.prepare("INSERT INTO emails VALUES ('owner', '2026-12-26', 'sending', 1, ?, '[\"1:2027-02-05\"]')").bind(now).run();
		now += 5 * HOUR;
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
		now += 24 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it.each([
		['winter', Date.UTC(2026, 11, 26, 6)],
		['summer', Date.UTC(2027, 5, 26, 5)],
		['the day the clocks go forward', Date.UTC(2027, 2, 28, 5)],
		['the day the clocks go back', Date.UTC(2027, 9, 31, 6)],
	])('starts at 08:00 in Romania: %s', async (_when, eight) => {
		await concert(1, '2028-02-05', 'Sibiu');
		now = eight - 60_000;
		expect(romanianTime(now).hour).toBe(7);
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
		now = eight;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it.each([
		['a page has not been read yet', "DELETE FROM readings WHERE source_id = 3"],
		['Claude has a reading to do', "INSERT INTO jobs (type, input) VALUES ('read_page', '{}')"],
	])('waits while %s, at most 3 hours', async (_why, sql) => {
		await concert(1, '2027-02-05', 'Sibiu');
		await env.DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (3, 1, 'https://venue.example.com/', 'added', 1)").run();
		if (sql.startsWith('DELETE')) await env.DB.prepare(sql).run();
		else {
			await env.DB.prepare("INSERT INTO readings (source_id, state, read_at) VALUES (3, 'code', 5)").run();
			await env.DB.prepare(sql).run();
		}
		await sendDigest(env);
		now += 3 * HOUR - 60_000;
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
		now += 60_000;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('shows two spellings of one day as one date, and marks what a first reading gave', async () => {
		const page = { source_id: 1, artist_id: 1, read_at: now };
		const reading = (date: string, city: string) => ({ date, city, end: null, venue: null, passage: '', doubt: null });
		await env.DB.prepare('UPDATE readings SET read_at = NULL WHERE source_id = 1').run();
		await env.DB.batch(save(env, page, [reading('2027-02-05', 'Sibiu'), reading('2027-02-05', 'Hermannstadt')]));
		await env.DB.batch(save(env, { ...page, read_at: now + 1 }, [reading('2027-02-05', 'Sibiu'), reading('2027-02-05', 'Hermannstadt'), reading('2027-03-05', 'Arad')]));
		await sendDigest(env);
		const { subject, text } = sent()[0];
		expect(subject).toBe('Quiet Circuit announced 1 date');
		expect(text).toContain('Fri 5 Feb 2027 (Already announced)');
		expect(text).not.toContain('5 Mar 2027 (Already');
		expect(text.match(/5 Feb/g)).toHaveLength(1);
		expect(text).toContain('Hermannstadt');
	});

	it('runs with the checks, in a run that opens no page', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await app.scheduled({} as ScheduledController, env);
		expect(send).toHaveBeenCalledTimes(1);
	});
});

const day = (date: string, city: string, url = TOUR) => ({ date, end: null, announced: false, places: [{ city, venue: null, url, seen: MORNING }] });

describe('the content of the email', () => {
	it.each(['', 'javascript:alert(1)', 'quietcircuit.example.com'])('refuses a date whose source is "%s" (the source test)', (url) => {
		expect(() => compose([{ name: 'Quiet Circuit', dates: [day('2027-02-05', 'Sibiu', url)] }])).toThrow('source link');
		expect(() => compose([{ name: 'Quiet Circuit', dates: [{ ...day('2027-02-05', 'Sibiu'), places: [] }] }])).toThrow('source link');
	});

	it('shows 5 dates of a band, Romania first, and counts the rest', () => {
		const dates = [1, 2, 3, 4, 5, 6].map((n) => day(`2027-02-0${n}`, 'Lyon'));
		const { subject, text } = compose([{ name: 'Quiet Circuit', dates: [...dates, day('2027-05-01', 'Cluj-Napoca')] }]);
		expect(subject).toBe('Quiet Circuit announced 7 dates');
		expect(text.indexOf('Cluj-Napoca')).toBeLessThan(text.indexOf('Lyon'));
		expect(text.match(/Lyon/g)).toHaveLength(4);
		expect(text).toContain('and 2 more in the app: https://raresp.net/concerts/bands');
	});

	it('says "announced" only of dates that are new, else names the bands', () => {
		const old = { ...day('2027-02-05', 'Sibiu'), announced: true };
		const loud = { name: 'Quiet Circuit', dates: [old] };
		expect(compose([loud]).subject).toBe('Coming concerts of Quiet Circuit');
		expect(compose([loud, { name: 'Paper Harbour', dates: [old] }]).subject).toBe('Coming concerts of Quiet Circuit and 1 more band');
		expect(compose([loud, { name: 'Paper Harbour', dates: [old, day('2027-03-05', 'Sibiu')] }]).subject).toBe('Paper Harbour announced 1 date');
	});

	it('escapes text from pages and keeps the subject on one line', () => {
		const news: News[] = [{ name: 'Quiet\r\nBcc: <b>', dates: [day('2027-02-05', '<script>alert(1)</script>')] }];
		const { subject, html } = compose(news);
		expect(subject).toBe('Quiet Bcc: <b> announced 1 date');
		expect(html).not.toContain('<script>');
		expect(html).toContain('&lt;script&gt;');
		expect(html).not.toContain('<b>');
	});
});
