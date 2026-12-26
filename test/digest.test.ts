import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { compose, romanianTime, sendDigest, type News } from '../src/digest';
import app from '../src/index';
import { save } from '../src/reading';
import { bandsPage } from '../src/screens';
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
	env = { DB: database.DB, EMAIL: { send }, OWNER_EMAIL: 'owner@example.com', PAULA_EMAIL: 'paula@example.com', DIGEST_FROM_ADDRESS: 'news@example.com' } as unknown as Env;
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
		...['jobs', 'artists', 'watches', 'sources', 'readings', 'events', 'evidence', 'emails', 'people', 'waiting', 'looked', 'photos'].map((table) => DB.prepare(`DELETE FROM ${table}`)),
		DB.prepare("INSERT INTO people VALUES ('Rareș', 'owner')"),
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
		// The doubted date is only counted: neither it nor its city is in the email.
		expect(sent()[0].subject).toBe('Dates to check: Quiet Circuit');
		expect(JSON.stringify(sent()[0])).not.toMatch(/Cugir|Mar|Feb|rumour/);
		// Confirmed later, by a person: sent then.
		await env.DB.prepare('UPDATE events SET decided = 1 WHERE id = 2').run();
		now += 24 * HOUR;
		await sendDigest(env);
		expect(sent()[1].text).toContain('5 Mar 2027');
		expect(sent()[1].text).not.toContain('5 Feb');
	});

	it("keeps another person's bands and muted bands out", async () => {
		await concert(1, '2027-02-05', 'Sibiu', { artist: 2 });
		await concert(2, '2027-02-06', 'Sibiu');
		await env.DB.prepare('UPDATE watches SET muted = 1 WHERE artist_id = 1').run();
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
	});

	it('sends nothing when nobody has logged in', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await env.DB.prepare('DELETE FROM people').run();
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
		['Claude has a reading to do', `INSERT INTO jobs (type, input) VALUES ('read_page', '{"artist_id":1}')`],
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

const PHOTO = 'https://i.scdn.co/image/invented';
const doubt = 'Not clear.';
const link = (id: number) => `https://raresp.net/concerts/bands?open=${id}#band-${id}`;

describe('dates to check', () => {
	it('counts a new unconfirmed date in one email only, with the band and the number alone', async () => {
		await concert(1, '2027-02-05', 'Sibiu', { doubt });
		await concert(2, '2027-02-05', 'Arad', { doubt });
		await concert(3, '2027-03-05', 'Deva', { doubt });
		await env.DB.prepare("UPDATE evidence SET venue = 'Gloria'").run();
		await sendDigest(env);
		now += 24 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
		const { subject, text, html } = sent()[0];
		expect(subject).toBe('Dates to check: Quiet Circuit');
		expect(text).toContain(`Quiet Circuit: 2 dates\n${link(1)}`);
		expect(html).toContain(`href="${link(1)}"`);
		expect(JSON.stringify(sent()[0])).not.toMatch(/Sibiu|Arad|Deva|Gloria|Feb|Mar|2027|example\.com\/tour|quietcircuit/);
	});

	it("links to the band's row, open and with its dates", async () => {
		await concert(1, '2027-02-05', 'Sibiu', { doubt });
		await sendDigest(env);
		const address = new URL(sent()[0].text.match(/https:\S+open=\S+/)![0]);
		expect([address.pathname, address.hash]).toEqual(['/concerts/bands', '#band-1']);
		const row = (await bandsPage(env, 'owner', { name: 'Rareș', other: { name: 'Paula', id: null } }, address.searchParams)).split('id="band-1"')[1];
		expect(row).toContain('aria-expanded="true"');
		expect(row).toContain('Sibiu');
	});

	it('emails a counted date as a concert once it is confirmed', async () => {
		await concert(1, '2027-02-05', 'Sibiu', { doubt });
		await sendDigest(env);
		await env.DB.prepare('UPDATE events SET decided = 1').run();
		now += 24 * HOUR;
		await sendDigest(env);
		expect(sent()[1].subject).toBe('Quiet Circuit announced 1 date');
		expect(sent()[1].text).toContain('5 Feb 2027');
		expect(sent()[1].text).not.toContain('to check');
	});

	it('ends an email of confirmed dates with them, and keeps its subject', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await concert(2, '2027-03-05', 'Deva', { doubt });
		await sendDigest(env);
		const { subject, text } = sent()[0];
		expect(subject).toBe('Quiet Circuit announced 1 date');
		expect(text.indexOf('DATES TO CHECK')).toBeGreaterThan(text.indexOf('Sibiu'));
		expect(text).toContain('Quiet Circuit: 1 date\n');
		expect(text).not.toMatch(/Deva|Mar/);
	});

	it.each([
		['dismissed', 'UPDATE events SET decided = 0'],
		['of a muted band', 'UPDATE watches SET muted = 1'],
		['of a band that the person does not watch', "DELETE FROM watches WHERE user_id = 'owner'"],
		['over', "UPDATE events SET date = '2026-12-01'"],
		['no longer listed', 'UPDATE evidence SET read_at = 4'],
	])('does not count a date that is %s', async (_why, sql) => {
		await concert(1, '2027-02-05', 'Sibiu', { doubt });
		await env.DB.prepare(sql).run();
		await sendDigest(env);
		expect(send).not.toHaveBeenCalled();
	});

	it('does not remind of a day that was emailed as a concert, and does not load the concerts for it', async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await concert(2, '2027-02-05', 'Hermannstadt', { doubt });
		await sendDigest(env);
		now += 24 * HOUR;
		await env.DB.prepare('UPDATE events SET decided = NULL').run();
		await env.DB.prepare("UPDATE evidence SET doubt = 'Not clear.'").run();
		const prepare = vi.spyOn(env.DB, 'prepare');
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
		expect(prepare).toHaveBeenCalledTimes(2);
		prepare.mockRestore();
	});

	it('counts the date again after a failed send', async () => {
		await concert(1, '2027-02-05', 'Sibiu', { doubt });
		send.mockRejectedValueOnce(Object.assign(new Error(), { code: 'E_DELIVERY_FAILED' }));
		await sendDigest(env);
		now += HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(2);
		expect(sent()[1].text).toContain('Quiet Circuit: 1 date');
	});

	it('names one band or counts the others in the subject, and escapes names', () => {
		const one = { id: 1, name: 'Quiet\r\n<b>', count: 1 };
		const { subject, html } = compose('Rareș', [], [one]);
		expect(subject).toBe('Dates to check: Quiet <b>');
		expect(html).not.toContain('<b>');
		expect(compose('Rareș', [], [one, one]).subject).toBe('Dates to check for Quiet <b> and 1 more band');
		expect(compose('Rareș', [], [one, one, one]).subject).toBe('Dates to check for Quiet <b> and 2 more bands');
	});
});

describe('the logo and the photos', () => {
	const images = (html: string) => html.match(/<img [^>]*>/g) ?? [];
	const news = (photo: string | null): News[] => [{ name: 'Quiet Circuit', photo, dates: [day('2027-02-05', 'Sibiu')] }];

	it('has the eye at the top, loaded without a login, and no app name', async () => {
		const { subject, html, text } = compose('Rareș', news(null));
		const logo = images(html)[0]!;
		expect(logo).toContain('alt=""');
		const address = logo.match(/src="([^"]+)"/)![1];
		expect(address).toMatch(/^https:\/\/raresp\.net\/concerts\/eye-logo\.[0-9a-f]{8}\.png$/);
		const response = await app.fetch(new Request(address), env);
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(html.indexOf(logo)).toBeLessThan(html.indexOf('Quiet Circuit'));
		expect(`${subject}${html}${text}`).not.toMatch(/concert-watch/i);
	});

	it("shows a band's Spotify photo beside its name", () => {
		const photo = images(compose('Rareș', news(PHOTO)).html)[1];
		expect(photo).toContain(`src="${PHOTO}"`);
		expect(photo).toContain('width="64" height="64" alt=""');
	});

	it.each([null, 'https://elsewhere.example.com/a.jpg'])('shows only the name of a band with the photo %s', (photo) => {
		const { html } = compose('Rareș', news(photo));
		expect(images(html)).toHaveLength(1);
		expect(html).toContain('Quiet Circuit</h2>');
	});

	it('takes the photo from the band', async () => {
		await env.DB.prepare('UPDATE artists SET photo = ?1 WHERE id = 1').bind(PHOTO).run();
		await concert(1, '2027-02-05', 'Sibiu');
		await sendDigest(env);
		expect(sent()[0].html).toContain(`src="${PHOTO}"`);
	});
});

const wideName = (digit: string) => `${digit.repeat(32)}.jpg`;
const wideAddress = (digit: string) => `https://raresp.net/concerts/photos/${wideName(digit)}`;
/** A finished version of a band's wide photo. */
const stored = (digit: string, artist: number, tone: 'pink' | 'sepia') =>
	env.DB.prepare("INSERT INTO photos (name, artist_id, kind, made_from, stored) VALUES (?, ?, ?, 'invented 0.5 0.35', 1)")
		.bind(digit.repeat(32), artist, `email-${tone}`)
		.run();

describe('the wide photos', () => {
	beforeEach(async () => {
		await env.DB.prepare('UPDATE artists SET photo = ?1').bind(PHOTO).run();
		await concert(1, '2027-02-05', 'Sibiu');
		await concert(2, '2027-03-05', 'Arad', { artist: 2 });
		await stored('1', 1, 'pink');
		await stored('2', 1, 'sepia');
		await stored('4', 2, 'sepia');
		await stored('3', 2, 'pink');
	});

	it('is pink for a band that both watch and sepia for a band of one person, with one query for the email', async () => {
		await addPaula();
		await bothWatch(1);
		const prepare = vi.spyOn(env.DB, 'prepare');
		await run(1);
		expect(prepare.mock.calls.filter(([sql]) => sql.includes('FROM photos'))).toHaveLength(1);
		prepare.mockRestore();
		await env.DB.prepare("UPDATE watches SET muted = 0").run();
		await run(1);
		const [his] = to('owner');
		const [hers] = to('paula');
		expect(his.html).toContain(`<img src="${wideAddress('1')}" width="200" height="112" alt=""`);
		expect(his.html).not.toContain(PHOTO);
		expect(hers.html).toContain(wideAddress('1'));
		expect(hers.html).toContain(wideAddress('4'));
		expect(hers.html).not.toContain(wideAddress('3'));
	});

	it('is sepia when only one watches the band', async () => {
		await run(1);
		expect(sent()[0].html).toContain(wideAddress('2'));
		expect(sent()[0].html).not.toContain(wideAddress('1'));
	});

	it('keeps the small photo for a band with only the other tone', async () => {
		await env.DB.prepare("DELETE FROM photos WHERE kind = 'email-sepia'").run();
		await run(1);
		expect(sent()[0].html).toContain(`src="${PHOTO}" width="64"`);
		expect(sent()[0].html).not.toContain('/concerts/photos/');
	});

	it('sends the email with the small photo when the photos cannot be read', async () => {
		const prepare = env.DB.prepare.bind(env.DB);
		const broken = vi.spyOn(env.DB, 'prepare').mockImplementation((sql) => {
			if (sql.includes('FROM photos')) throw new Error('invented failure');
			return prepare(sql);
		});
		await run(1);
		broken.mockRestore();
		expect(sent()[0].html).toContain(`src="${PHOTO}"`);
		expect(sent()[0].html).not.toContain('/concerts/photos/');
	});

	it.each(['https://elsewhere.example.com/a.jpg', '/concerts/photos/../bands', `//example.com/concerts/photos/${wideName('1')}`])(
		'never shows the address %s',
		(wide) => {
			const { html } = compose('Rareș', [{ name: 'Quiet Circuit', wide, dates: [day('2027-02-05', 'Sibiu')] }]);
			expect(html.match(/<img /g)).toHaveLength(1);
		},
	);

	it('stays far below the size at which Gmail cuts an email, with 20 bands of 5 dates', () => {
		const dates = [1, 2, 3, 4, 5].map((n) => day(`2027-02-0${n}`, 'Cluj-Napoca'));
		const bands = Array.from({ length: 20 }, (_, i) => ({ name: `Invented Band ${i}`, wide: `/concerts/photos/${wideName('1')}`, shared: true, dates }));
		const size = Buffer.byteLength(compose('Rareș', bands).html);
		expect(size).toBeLessThan(80_000);
	});
});

const day = (date: string, city: string, url = TOUR) => ({ date, end: null, announced: false, places: [{ city, venue: null, url, seen: MORNING }] });

describe('the content of the email', () => {
	it.each(['', 'javascript:alert(1)', 'quietcircuit.example.com'])('refuses a date whose source is "%s" (the source test)', (url) => {
		expect(() => compose('Rareș', [{ name: 'Quiet Circuit', dates: [day('2027-02-05', 'Sibiu', url)] }])).toThrow('source link');
		expect(() => compose('Rareș', [{ name: 'Quiet Circuit', dates: [{ ...day('2027-02-05', 'Sibiu'), places: [] }] }])).toThrow('source link');
	});

	it('shows 5 dates of a band, Romania first, and counts the rest', () => {
		const dates = [1, 2, 3, 4, 5, 6].map((n) => day(`2027-02-0${n}`, 'Lyon'));
		const { subject, text } = compose('Rareș', [{ name: 'Quiet Circuit', dates: [...dates, day('2027-05-01', 'Cluj-Napoca')] }]);
		expect(subject).toBe('Quiet Circuit announced 7 dates');
		expect(text.indexOf('Cluj-Napoca')).toBeLessThan(text.indexOf('Lyon'));
		expect(text.match(/Lyon/g)).toHaveLength(4);
		expect(text).toContain('and 2 more in the app: https://raresp.net/concerts/bands');
	});

	it('says "announced" only of dates that are new, else names the bands', () => {
		const old = { ...day('2027-02-05', 'Sibiu'), announced: true };
		const loud = { name: 'Quiet Circuit', dates: [old] };
		expect(compose('Rareș', [loud]).subject).toBe('Coming concerts of Quiet Circuit');
		expect(compose('Rareș', [loud, { name: 'Paper Harbour', dates: [old] }]).subject).toBe('Coming concerts of Quiet Circuit and 1 more band');
		expect(compose('Rareș', [loud, { name: 'Paper Harbour', dates: [old, day('2027-03-05', 'Sibiu')] }]).subject).toBe('Paper Harbour announced 1 date');
	});

	it('escapes text from pages and keeps the subject on one line', () => {
		const news: News[] = [{ name: 'Quiet\r\nBcc: <b>', dates: [day('2027-02-05', '<script>alert(1)</script>')] }];
		const { subject, html } = compose('Rareș', news);
		expect(subject).toBe('Quiet Bcc: <b> announced 1 date');
		expect(html).not.toContain('<script>');
		expect(html).toContain('&lt;script&gt;');
		expect(html).not.toContain('<b>');
	});
});

/** Paula is the account `other`, who watches Paper Harbour. */
const addPaula = () => env.DB.prepare("INSERT INTO people VALUES ('Paula', 'other')").run();
const bothWatch = (muted: number) => env.DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand, muted) VALUES ('other', 1, 10, 0, ?)").bind(muted).run();
const run = async (times: number) => {
	for (let i = 0; i < times; i++) await sendDigest(env);
};
const to = (address: string) => sent().filter((email) => email.to === `${address}@example.com`);

describe('two people', () => {
	beforeEach(async () => {
		await addPaula();
		await concert(1, '2027-02-05', 'Sibiu');
		await concert(2, '2027-03-05', 'Arad', { artist: 2 });
	});

	it('sends each their own bands at their own address, once, one in a run', async () => {
		await run(1);
		expect(send).toHaveBeenCalledTimes(1);
		await run(3);
		expect(sent().map((email) => email.to)).toEqual(['owner@example.com', 'paula@example.com']);
		const [his, hers] = sent();
		expect(his.text).toMatch(/^Hello, Rareș\n\nQUIET CIRCUIT/);
		expect(hers.text).toMatch(/^Hello, Paula\n\nPAPER HARBOUR/);
		expect(his.html.indexOf('Hello, Rareș')).toBeGreaterThan(his.html.indexOf('<img'));
		expect(hers.html).toContain('Hello, Paula');
		expect(JSON.stringify(his)).not.toMatch(/Paper|Arad|paula@|follow|9829/);
		expect(JSON.stringify(hers)).not.toMatch(/Quiet|Sibiu|owner@|follow|9829/);
	});

	it.each([0, 1])('marks a band that both watch, muted by the other: %i', async (muted) => {
		await bothWatch(muted);
		await run(3);
		const [his] = to('owner');
		expect(his.html).toContain('Quiet Circuit <span style="color:#F2A5B6">&#9829;&#65038;</span></h2>');
		expect(his.text).toContain('QUIET CIRCUIT\nYou both follow them\n');
		expect(his.text).not.toContain('\u2665');
		const [hers] = to('paula');
		expect(hers.text.includes('QUIET CIRCUIT\nYou both follow them')).toBe(!muted);
		expect(hers.text.includes('QUIET CIRCUIT')).toBe(!muted);
		expect(hers.text).not.toContain('PAPER HARBOUR\nYou both');
	});

	it('gives a shared band only the heart in "Dates to check"', async () => {
		await bothWatch(1);
		await env.DB.prepare("UPDATE evidence SET doubt = 'Not clear.' WHERE event_id = 1").run();
		await run(1);
		expect(sent()[0].html).toContain('Quiet Circuit &#9829;&#65038;: 1 date</a>');
		expect(JSON.stringify(sent()[0])).not.toContain('follow');
	});

	it('sends the other when one send fails, and tries only the failed one again', async () => {
		send.mockRejectedValueOnce(Object.assign(new Error('owner@example.com'), { code: 'E_DELIVERY_FAILED' }));
		await run(3);
		expect(to('paula')).toHaveLength(1);
		now += HOUR;
		await run(2);
		expect(to('owner')).toHaveLength(2);
		expect(to('paula')).toHaveLength(1);
		expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toContain('@');
	});

	it('sends the other while one waits, each for at most 3 hours', async () => {
		await env.DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (3, 1, 'https://venue.example.com/', 'added', 1)").run();
		await run(2);
		expect(sent().map((email) => email.to)).toEqual(['paula@example.com']);
		now += 3 * HOUR;
		await run(1);
		expect(to('owner')).toHaveLength(1);
	});

	const reading = (artist: number) => env.DB.prepare("INSERT INTO jobs (type, input) VALUES ('read_page', json_object('artist_id', ?))").bind(artist).run();

	it("does not wait, or start to wait, for a reading of the other person's band", async () => {
		await reading(2);
		await run(1);
		expect(sent().map((email) => email.to)).toEqual(['owner@example.com']);
		expect((await env.DB.prepare('SELECT user_id FROM waiting').all()).results).toEqual([]);
		await run(1);
		expect((await env.DB.prepare('SELECT user_id FROM waiting').all()).results).toEqual([{ user_id: 'other' }]);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('waits for a reading of a shared band, at most 3 hours for each from when their own wait began', async () => {
		await bothWatch(0);
		await reading(1);
		await run(1);
		now += 3 * HOUR;
		await run(3);
		expect(sent().map((email) => email.to)).toEqual(['owner@example.com', 'paula@example.com']);
	});

	it('sends each once when two runs come at once', async () => {
		await Promise.all([sendDigest(env), sendDigest(env)]);
		await Promise.all([sendDigest(env), sendDigest(env)]);
		expect(sent().map((email) => email.to)).toEqual(['owner@example.com', 'paula@example.com']);
	});

	it.each([
		['PAULA_EMAIL', 'owner'],
		['OWNER_EMAIL', 'paula'],
	] as const)('sends the other email without %s', async (secret, other) => {
		const kept = env[secret];
		delete (env as Partial<Env>)[secret];
		await run(3);
		env[secret] = kept!;
		expect(sent().map((email) => email.to)).toEqual([`${other}@example.com`]);
	});

	it('sends the email to Rareș before Paula has connected', async () => {
		await env.DB.prepare("DELETE FROM people WHERE name = 'Paula'").run();
		await run(3);
		expect(sent().map((email) => email.to)).toEqual(['owner@example.com']);
	});

	it('sends the other when one email cannot be made', async () => {
		await env.DB.prepare("UPDATE sources SET url = 'no link' WHERE id = 1").run();
		await run(2);
		expect(sent().map((email) => email.to)).toEqual(['paula@example.com']);
	});

	it('asks the database twice in a minute with nothing to send, and once when both were sent', async () => {
		await run(2);
		const prepare = vi.spyOn(env.DB, 'prepare');
		await run(1);
		expect(prepare).toHaveBeenCalledTimes(1);
		now += 24 * HOUR;
		prepare.mockClear();
		await run(1);
		expect(prepare).toHaveBeenCalledTimes(2);
		prepare.mockRestore();
	});
});

describe('the migration to two emails', () => {
	it('keeps what Rareș was sent and since when his email waits', async () => {
		const database = await testDatabase('0017');
		const kept = env.DB;
		env.DB = database.DB;
		await env.DB.batch([
			env.DB.prepare("INSERT INTO owner (user_id, waiting_since) VALUES ('owner', ?)").bind(MORNING),
			env.DB.prepare("INSERT INTO people VALUES ('Rareș', 'owner')"),
			env.DB.prepare("INSERT INTO artists (id, name) VALUES (1, 'Quiet Circuit')"),
			env.DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES ('owner', 1, 50, 0)"),
			env.DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (1, 1, ?, 'tour_page', 1)").bind(TOUR),
			env.DB.prepare("INSERT INTO readings (source_id, state, done, read_at) VALUES (1, 'code', 'code', 5)"),
			env.DB.prepare(`INSERT INTO emails VALUES ('owner', '2026-12-25', 'sent', 1, 1, '["1:2027-02-05"]'), ('owner', '2026-12-26', 'sent', 1, 2, '["1:2027-03-05"]')`),
		]);
		await concert(1, '2027-02-05', 'Sibiu');
		await concert(2, '2027-03-05', 'Arad');
		await database.migrate();
		expect(await env.DB.prepare('SELECT * FROM waiting').first()).toEqual({ user_id: 'owner', since: MORNING });
		await run(1);
		now += 24 * HOUR;
		await run(1);
		expect(send).not.toHaveBeenCalled();
		await concert(3, '2027-04-05', 'Deva');
		await run(1);
		expect(sent()[0].text).toContain('Deva');
		expect(sent()[0].text).not.toMatch(/Sibiu|Arad/);
		env.DB = kept;
		await database.dispose();
	}, 60_000);
});

/** How many statements one minute prepares. */
async function calls() {
	const prepare = vi.spyOn(env.DB, 'prepare');
	await sendDigest(env);
	const count = prepare.mock.calls.length;
	prepare.mockRestore();
	return count;
}
const atVenue = (venue: string) => env.DB.prepare('UPDATE evidence SET venue = ?').bind(venue).run();

describe('a second place on a day that was emailed', () => {
	beforeEach(async () => {
		await concert(1, '2027-02-05', 'Sibiu');
		await sendDigest(env);
		now += 24 * HOUR;
	});

	it('is emailed once, without the first', async () => {
		await concert(2, '2027-02-05', 'Arad');
		await sendDigest(env);
		now += 24 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(2);
		expect(sent()[1].text).toContain('5 Feb 2027\nArad');
		expect(sent()[1].text).not.toContain('Sibiu');
	});

	it('is counted once while unconfirmed, and emailed when it is confirmed', async () => {
		await concert(2, '2027-02-05', 'Arad', { doubt: 'Not clear.' });
		await sendDigest(env);
		expect(sent()[1].text).toContain('Quiet Circuit: 1 date');
		now += 24 * HOUR;
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(2);
		await env.DB.prepare('UPDATE events SET decided = 1 WHERE id = 2').run();
		now += 24 * HOUR;
		await sendDigest(env);
		expect(sent()[2].text).toContain('Arad');
		expect(sent()[2].text).not.toContain('Sibiu');
	});

	it('is not another spelling, which also is not looked at again every minute', async () => {
		await concert(2, '2027-02-05', 'Hermannstadt');
		await atVenue('Gloria');
		await sendDigest(env);
		expect(send).toHaveBeenCalledTimes(1);
		expect(await calls()).toBe(1);
		now += HOUR;
		expect(await calls()).toBeGreaterThan(2);
		expect(await calls()).toBe(1);
		expect(send).toHaveBeenCalledTimes(1);
	});
});

it('looks only once an hour at an unconfirmed spelling of a dismissed concert', async () => {
	await concert(1, '2027-02-05', 'Sibiu');
	await concert(2, '2027-02-05', 'Hermannstadt', { doubt: 'Not clear.' });
	await atVenue('Gloria');
	await env.DB.prepare('UPDATE events SET decided = 0 WHERE id = 1').run();
	await sendDigest(env);
	expect(await calls()).toBe(1);
	expect(send).not.toHaveBeenCalled();
});

describe('the migration to events', () => {
	it('counts everything that was emailed as sent, for both people, and ends the pauses of photos', async () => {
		const database = await testDatabase('0019');
		const kept = env.DB;
		env.DB = database.DB;
		const dates = JSON.stringify(['1:2027-02-05', '1:2027-03-05', 'check:1:2027-04-05']);
		await env.DB.batch([
			env.DB.prepare("INSERT INTO people VALUES ('Rareș', 'owner'), ('Paula', 'other')"),
			env.DB.prepare("INSERT INTO artists (id, name, make_after) VALUES (1, 'Quiet Circuit', ?)").bind(MORNING + HOUR),
			env.DB.prepare("INSERT INTO watches (user_id, artist_id, volume, set_by_hand) VALUES ('owner', 1, 50, 0), ('other', 1, 50, 0)"),
			env.DB.prepare("INSERT INTO sources (id, artist_id, url, kind, approved) VALUES (1, 1, ?, 'tour_page', 1)").bind(TOUR),
			env.DB.prepare("INSERT INTO readings (source_id, state, done, read_at) VALUES (1, 'code', 'code', 5)"),
			env.DB.prepare("INSERT INTO emails VALUES ('owner', '2026-12-25', 'sent', 1, 1, ?1), ('other', '2026-12-25', 'sent', 1, 1, ?1)").bind(dates),
		]);
		await concert(1, '2027-02-05', 'Sibiu');
		await concert(2, '2027-02-05', 'Arad');
		await concert(3, '2027-03-05', 'Deva');
		await concert(4, '2027-04-05', 'Cluj', { doubt: 'Not clear.' });
		// Emailed, and dismissed by now: put back later, it is still sent.
		await env.DB.prepare('UPDATE events SET decided = 0 WHERE id = 3').run();
		await database.migrate();
		expect(await env.DB.prepare('SELECT make_after FROM artists').first('make_after')).toBe(0);
		await run(2);
		await env.DB.prepare('UPDATE events SET decided = NULL').run();
		now += 24 * HOUR;
		await run(2);
		expect(send).not.toHaveBeenCalled();
		await concert(5, '2027-02-05', 'Iasi');
		now += 24 * HOUR;
		await run(2);
		expect(sent().map((email) => email.to)).toEqual(['owner@example.com', 'paula@example.com']);
		for (const { text } of sent()) {
			expect(text).toContain('Iasi');
			expect(text).not.toMatch(/Sibiu|Arad|Deva|Cluj/);
		}
		env.DB = kept;
		await database.dispose();
	}, 60_000);
});
