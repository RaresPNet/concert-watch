import { describe, expect, it } from 'vitest';
import { dates, fold } from '../src/dates';
import { extract, hasMonthFirst, namesMore, textToRead, yearDoubts } from '../src/extract';
import { check, fromEvents, judge as judgeAll, paragraphsOf } from '../src/reading';

// Invented bands and pages. The page text is judged on 26 December 2026.
const NOW = Date.UTC(2026, 11, 26, 12);
const saved = (html: string) => textToRead(extract(html, '2026-12-26').text, '2026-12-26');
/** What the code says of a claim about a page: null is confirmed. */
function judge(html: string, date: string, city: string, passage: string, { band = 'Quiet Circuit', own = true, venue = '' } = {}) {
	return check(paragraphsOf(saved(html)), { date, city, passage, venue }, { band, own, now: NOW });
}
const doubt = (...claim: Parameters<typeof judge>) => judge(...claim).doubt;
const event = (fields: object) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'MusicEvent', name: 'Quiet Circuit', location: { name: 'Form Space', address: { addressLocality: 'Cluj-Napoca' } }, ...fields })}</script>`;

describe('a date in the text of a page', () => {
	const read = (text: string) => dates(fold(text)).map((d) => `${d.year ?? '?'}-${d.month}-${d.day}${d.end ? ` to ${d.end}` : ''}${d.sure ? '' : ' unsure'}`);

	it.each([
		['5 februarie 2027', '2027-2-5'],
		['Fri, 5th of February 2027', '2027-2-5'],
		['Feb 5, 2027 20:00', '2027-2-5'],
		['05\nfeb\n2027', '2027-2-5'],
		['05.02.2027', '2027-2-5'],
		['2027-02-05', '2027-2-5'],
		['25/12/2027', '2027-12-25'],
		['12/25/2027', '2027-12-25'],
		['15 mai 2027', '2027-5-15'],
		['10-13 iunie 2027', '2027-6-10 to 2027-06-13'],
		['June 10 - 13, 2027', '2027-6-10 to 2027-06-13'],
		["vineri, 5 februarie '27, ora 19:30", '2027-2-5'],
		['Feb 5 ’27', '2027-2-5'],
		["10-13 iunie '27", '2027-6-10 to 2027-06-13'],
		["5 feb '99", '1999-2-5'],
		// "Mar" is Tuesday when a whole date follows, and a month otherwise.
		['Mar 9 februarie 2027 - Cluj', '2027-2-9'],
		["Mar. 9 feb '27", '2027-2-9'],
		['Mar, 16 februarie 2027', '2027-2-16'],
		['Mar. 23.02.2027 Iasi', '2027-2-23'],
		['Mar\n09\nfeb\n2027', '2027-2-9'],
		['9 Mar 2027', '2027-3-9'],
		['Mar 9, 2027', '2027-3-9'],
		['Mar 9\nApr 2027', '?-3-9 unsure'],
		['Mar 9 - Mar 12, 2027', '2027-3-9 to 2027-03-12'],
		['28 June - 2 July 2027', '2027-6-28 to 2027-07-02'],
		['28 dec - 2 ian 2027', '2026-12-28 to 2027-01-02'],
		['10.06 - 13.06.2027', '2027-6-10 to 2027-06-13'],
		// No year, or a doubt about what is the day.
		['5 februarie', '?-2-5 unsure'],
		['Feb 5 20:00', '?-2-5 unsure'],
		['03/04/2027', '2027-4-3 unsure'],
		['05.02.27', '?-2-5 unsure'],
		['31 februarie 2027', '2027-2-31 unsure'],
		['02.13.2027', '2027-2-13 unsure'],
		// Noticed, but not understood.
		['5 février 2027', '2027-0-5 unsure'],
		['5 de febrero de 2027', '2027-0-5 unsure'],
		['5. März 2027', '2027-0-5 unsure'],
		['8 lutego 2027', '2027-0-8 unsure'],
		['5. Juni', '?-0-5 unsure'],
		['5. 2. 2027', '2027-0-5 unsure'],
		['5 helmikuuta 2027', '2027-0-5 unsure'],
		// A whole tour, not a festival.
		['5 Feb 2027 - 30 Apr 2027', '2027-2-5 to 2027-04-30 unsure'],
		// Long over, but 1930 can be the time.
		['21 decembrie 1989', '1989-12-21'],
		['5 Feb 1930', '?-2-5 unsure'],
		['5 Feb 2000', '?-2-5 unsure'],
		['Feb 5 2030', '?-2-5 unsure'],
		['2030-02-05', '2030-2-5'],
		// Not clearly a time.
		['5.02 am Markt', '?-2-5 unsure'],
		['5.02 pm', '?-2-5 unsure'],
		['ora 5.02', '?-2-5 unsure'],
		['The Doors 8.30', '?-8-30 unsure'],
		['7.30 Pmusic', '?-7-30 unsure'],
		['7.30', '?-7-30 unsure'],
		['5.02.2027 pm', '2027-2-5'],
		['8.30.2027 pm', '2027-8-30 unsure'],
		// One concert or two.
		['5/6 Feb 2027', '2027-2-5 to 2027-02-06 unsure'],
		['5 & 6 Feb 2027', '2027-2-5 to 2027-02-06 unsure'],
		['Feb 5/6, 2027', '2027-2-5 to 2027-02-06 unsure'],
		// A price above a date.
		['80\nFeb 8, 2027', '2027-2-8'],
		// The number and the month are of different things.
		['Studio 5\nFebruary 2027', '2027-2-5 unsure'],
		['5 Feb\n2027 seats', '2027-2-5 unsure'],
	])('%j is %s', (text, said) => expect(read(text)).toEqual([said]));

	it('is one of two when an empty cell or a line stands between them', () => {
		expect(read('5 Feb 2027\n-\n8 Feb 2027')).toEqual(['2027-2-5', '2027-2-8']);
		expect(read('Mar 5\nApr 10, 2027')).toEqual(['?-3-5 unsure', '2027-4-10']);
	});

	it.each(['doors 19:30', '20.30', '2027', 'may 2027', 'call 0264 123 456', 'ages 10-12', '45.13.2027', '80 lei', '5 seats left',
		'7.30pm', '8.30 pm', '9.30 p.m.', '10.30PM', '5.02pm', '11.15 am', 'ora 7.30', 'orele 8.30', 'de la ora 9.30', 'doors 7.30', 'Doors: 8.30', 'doors open at 8.30', 'h 9.30',
		'Bd. 21 Decembrie 1989 nr. 5', 'Str. 1 Decembrie 1918', 'Piața 21 decembrie 1989'])('is not in %j', (text) =>
		expect(read(text)).toEqual([]));
});

describe('a year from the day of the week', () => {
	const read = (text: string, today = '2026-12-26') =>
		dates(fold(text), today).map((d) => `${d.year ?? '?'}-${d.month}-${d.day}${d.end ? ` to ${d.end}` : ''}${d.sure ? '' : ' unsure'}`).join(', ');

	it.each([
		// 21 January 2027 is a Thursday, 5 February 2027 a Friday.
		['JAN 21 THU', '2027-1-21'],
		['Thu 21 Jan', '2027-1-21'],
		['Thursday, January 21', '2027-1-21'],
		['joi, 21 ianuarie', '2027-1-21'],
		['Sâmbătă 6 februarie', '2027-2-6'],
		['marți, 9 februarie', '2027-2-9'],
		['FEB 6  SAT', '2027-2-6'],
		['Feb 5 (Fri) Cluj', '2027-2-5'],
		['JAN 21 | THU | Cluj', '2027-1-21'],
		['JAN 21 THU 7:30 PM', '2027-1-21'],
		['Cluj, Fri 5 Feb', '2027-2-5'],
		['Cluj - Fri 5 Feb', '2027-2-5'],
		['THU\nJAN 21\nCluj', '2027-1-21'],
		['JAN\n21\nTHU\nCluj', '2027-1-21'],
		// This year, and so over.
		['Thu 1 Oct', '2026-10-1'],
		// All days that are given must fit.
		['Fri 5 - Sun 7 Feb', '2027-2-5 to 2027-02-07'],
		['Fri 5 Feb - Sun 7 Feb', '2027-2-5 to 2027-02-07'],
		['Fri 5 - 7 Feb', '2027-2-5 to 2027-02-07'],
		['Tue 28 Dec - Sun 2 Jan', '2027-12-28 to 2028-01-02'],
		['Fri 5 - Sat 7 Feb', '?-2-5 to 0-02-07 unsure'],
		['Sat 5 - Sun 7 Feb', '?-2-5 to 0-02-07 unsure'],
		['Fri 5 - Sun 7 Feb 2027', '2027-2-5 to 2027-02-07'],
		['Fri 5 Feb - Sun 28 Mar', '?-2-5 to 0-03-28 unsure'],
		// Of the first or of the last day.
		['Feb 5 - 6 Sat', '?-2-5 to 0-02-06 unsure'],
		// Fits neither year.
		['JAN 21 MON', '?-1-21 unsure'],
		['Sat 5 Feb', '?-2-5 unsure'],
	])('%j is %s', (text, said) => expect(read(text)).toBe(said));

	it.each([
		// 5 February 2028 is a Saturday. Each of these would prove 2028 if the word belonged to the date.
		'Fri & Sat, 5 Feb', 'Fri/Sat 5 Feb', '5 Feb - Sat', '5 Feb Sat - Sun', 'Fri 5 Feb, Sat', '5 Feb Cluj, Sat', '5 Feb, doors Sat', 'Doors Sat\n5 Feb', 'Doors: Sat\n5 Feb', '5 Feb\nSat 01:00',
		'Club night, Sat\n5 Feb', 'Black Sat 5 Feb', '5 Feb Sat Hall', 'Sat Hall, 5 Feb', '"Sat" 5 Feb', 'Mon\nTue\nWed\nThu\nFri\nSat\n5 Feb', 'Sam, 5 Feb', '5 Feb, Sat 6 Feb', '5 Feb\nSat\n6 Feb', '5/6 Feb Sat', '5 - 6 Feb Sat',
		// Numbers can be a time, or have the month first.
		'Sat 5.02', 'Sat 05.02', 'Sat 05/02',
		// Another year stands beside the date.
		'Sat 5 Feb (2022)', 'Sat 5 Feb 2000', "Sat 5 Feb, tour '22", 'Tour 2022\nSat 5 Feb', 'Sat 5 Feb (05.02.22)',
	])('is not in %j', (text) => expect(read(text, '2027-03-01')).not.toMatch(/2028/));

	it('is in the same place when nothing speaks against it', () => {
		for (const text of ['Sat 5 Feb', 'Tour 2028\nSat 5 Feb', '5 Feb Sat', 'Sat\n5 Feb']) expect(read(text, '2027-03-01'), text).toBe('2028-2-5');
	});

	it('is worth more than an outdated heading, unless its year fits too', () => {
		expect(read('Live dates 2026\nThu 21 Jan')).toBe('2027-1-21');
		// 21 January 2021 was a Thursday too.
		expect(read('Live dates 2021\nThu 21 Jan')).toBe('?-1-21 unsure');
		for (const text of ['Live dates 2026, Thu 21 Jan', 'Thu 21 Jan\nTour 2026']) expect(read(text), text).toBe('?-1-21 unsure');
	});

	it('counts from the day when the page was read', () => {
		expect(read('Thu 21 Jan', '2027-01-02')).toBe('2027-1-21');
		expect(read('Wed 21 Jan', '2026-12-31')).toBe('2026-1-21');
		// Left from last year.
		expect(read('Wed 21 Jan', '2027-01-02')).toBe('?-1-21 unsure');
		expect(read('Tue 29 Feb', '2027-01-02')).toBe('2028-2-29');
		// 1 March 2027 is a Monday.
		for (const day of ['Tue', 'Mon']) expect(read(`${day} 29 Feb`)).toBe('?-2-29 unsure');
		// No two years beside each other have the same day of the week, and none has the one of last year.
		for (let year = 2026; year < 2054; year++) {
			for (const [month, name] of [[2, 'Feb'], [3, 'Mar']] as const) {
				const day = (of: number) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(of, month - 1, 28)).getUTCDay()];
				expect(read(`${day(year)} 28 ${name}`, `${year}-01-01`)).toBe(`${year}-${month}-28`);
				expect(read(`${day(year + 1)} 28 ${name}`, `${year}-01-01`)).toBe(`${year + 1}-${month}-28`);
				expect(read(`${day(year - 1)} 28 ${name}`, `${year}-01-01`)).toContain('unsure');
			}
		}
	});

	it('leaves a full year as it is, but makes a doubt when the two do not fit', () => {
		expect(read('Fri 5 Feb 2027')).toBe('2027-2-5');
		expect(read('Sat 5 Feb 2027')).toBe('2027-2-5 unsure');
		// 5 February with the month first.
		expect(read('Fri 02.05.2027')).toBe('2027-5-2 unsure');
		expect(read('5 Feb 2027 Sat Hall')).toBe('2027-2-5');
	});

	const lists: [string, string][] = [
		['one line', '<p>JAN 21 THU, Cluj</p><p>FEB 6 SAT, Sibiu</p>'],
		['lines of one element', '<div><p>JAN 21 THU</p><p>Cluj</p></div><div><p>FEB 6  SAT</p><p>Sibiu</p></div>'],
		['the day of the week in an element of its own', '<ul><li><b>JAN 21</b><div>THU</div><div>Cluj</div></li><li><b>FEB 6</b><div>SAT</div><div>Sibiu</div></li></ul>'],
		['every part in an element of its own', '<ul><li><div>JAN</div><div>21</div><div>THU</div><p>Cluj</p></li><li><div>FEB</div><div>6</div><div>SAT</div><p>Sibiu</p></li></ul>'],
		['a heading with another year', '<h1>LIVE DATES 2026</h1><div>JAN 21 THU <p>Cluj</p></div>'],
		['a heading with another year over a list', '<h1>LIVE DATES 2026</h1><ul><li>JAN 21 THU <p>Cluj</p></li><li>FEB 6 SAT <p>Sibiu</p></li></ul>'],
	];
	it.each(lists)('confirms a date in %s', (_what, html) => {
		const passage = saved(html).split('\n\n').find((one) => one.includes('Cluj'))!;
		expect(doubt(html, '2027-01-21', 'Cluj', passage)).toBeNull();
		for (const date of ['2026-01-21', '2028-01-21', '2027-02-06']) expect(doubt(html, date, 'Cluj', passage), date).toEqual(expect.any(String));
	});

	it('is not taken from another concert', () => {
		// 21 January 2028 is a Friday.
		for (const html of ['<p>THU</p><p>JAN 21</p><p>FRI</p><p>JAN 22</p>', '<p>JAN 21</p><p>FRI</p><p>JAN 22</p><p>SAT</p>', '<p>JAN 21</p><p>Cluj</p><p>FRI</p><p>JAN 28</p><p>Sibiu</p>', '<ul><li>JAN 21<li>FRI JAN 22</ul>']) {
			expect(extract(html, '2027-03-01').text.flatMap((one) => one.dates).find((one) => one.day === 21), html).toMatchObject({ year: null });
		}
		// A month above other days is the month of the next list, also with a day of the week between.
		const html = '<p>Cluj</p><p>28</p><p>Fri</p><p>January</p><p>Sibiu</p><p>5</p>';
		expect(saved(html)).not.toMatch(/28\nFri\nJanuary/);
		const table = '<table><tr><td>Cluj<td>Fri<td>28</table><h2>January</h2><p>Sibiu</p><p>5</p>';
		expect(extract(table, '2027-03-01').text.flatMap((one) => one.dates)).toMatchObject([{ day: 28, year: null }]);
	});

	it('says why in words that are true', () => {
		const why = (day: string, date = '2027-02-05') => doubt(`<p>${day} Cluj</p>`, date, 'Cluj', `${day} Cluj`);
		expect(why('Fri 5 Feb')).toBeNull();
		expect(why('5 Feb')).toBe('The page gives no full year there.');
		expect(why('Sat 5 Feb')).toBe('The day of the week there does not fit this date.');
		expect(why('Sat 5 Feb 2027')).toBe('The day of the week there does not fit this date.');
		expect(why('Sat 5 Feb', '2028-02-05')).toBe('The page gives no full year there.');
		expect(why('Fri 5 Feb', '2028-02-05')).toBe('The page gives another date there.');
		expect(why('Fri 5 Feb Tour 2021')).toBe('The page names another year beside this date.');
	});

	it('leaves out what is certainly over, and only that', () => {
		expect(saved('<p>Thu 1 Oct Sibiu</p><p>Fri 5 Feb Cluj</p>')).toBe('Fri 5 Feb Cluj');
		expect(saved('<p>Fri 2 - Sun 4 Oct Sibiu</p>')).toBe('');
		for (const text of ['1 Oct Sibiu', 'Wed 1 Oct Sibiu', 'Doors Thu 1 Oct', 'Tour 2027, Thu 1 Oct']) expect(saved(`<p>${text}</p>`), text).toBe(text);
		// A concert that takes days is over after its last one.
		expect(saved('<p>Fri 25 - Sun 27 Dec Sibiu</p>')).toContain('Sibiu');
	});

	it('leaves a doubt when an older year above the date fits too', () => {
		const days = (html: string) => yearDoubts(extract(html, '2026-12-26').text).map((one) => one.from);
		// 2021 and 1999 have the same days of the week as 2027.
		const page = (year: string) => `<h2>2027</h2><ul><li>Sat 6 Feb Arad</li></ul><h2>${year}</h2><ul><li>Fri 5 Feb Cluj</li><li>Sat 5 Jun Deva</li></ul>`;
		for (const year of ['2021', 'Shows 1999']) expect(days(page(year)), year).toEqual(['2027-02-05', '2027-06-05']);
		// A full date can also be the day of the post above it.
		expect(days(page('Sat 6 Mar 2021 Sibiu'))).toEqual(['2027-02-06', '2027-02-05', '2027-06-05']);
		for (const year of ['2026', '2027', '© 2026']) {
			const { text } = extract(`<h2>${year}</h2><ul><li>Fri 5 Feb Cluj</li><li>Sat 6 Feb Arad</li></ul><p>Album 2021</p>`, '2026-12-26');
			expect(text.flatMap((one) => one.dates.map((date) => date.year)), year).toEqual([2027, 2027]);
			expect(yearDoubts(text), year).toEqual([]);
		}
	});

	const shows = '<ul><li>Fri 12 Mar, Cluj</li><li>Sat 13 Mar, Sibiu</li></ul>';
	it.each([
		// 12 March was a Friday in 2021 too.
		['a post from late in the year before', `<h2>News</h2><time>3 November 2026</time><p>Album</p><h2>Spring</h2><time>15 December 2020</time>${shows}`, []],
		['a post date below', `<article><h2>Spring tour</h2>${shows}<footer>Posted on 15 January 2021</footer></article>`, []],
		['a post date below, under a new heading', `<h1>Tour 2027</h1><article>${shows}<footer>Posted on 15 January 2021</footer></article><p>© 2026</p>`, []],
		['a heading that is one year behind', `<h2>LIVE DATES 2020</h2>${shows}`, []],
		['the same over one concert', '<h2>LIVE DATES 2020</h2><ul><li>Fri 12 Mar, Cluj</li></ul>', []],
		['a heading that is one year ahead', `<h2>LIVE DATES 2022</h2>${shows}`, []],
		...['2020/21', '2020-21', '2020–21', '2020/2021', "'21"].map((years): [string, string, number[]] => [`a heading with ${years}`, `<h2>TOUR ${years}</h2>${shows}`, []]),
		// Only the second year is near to 2021.
		['a heading with a long time', `<h2>TOUR 2017-20</h2>${shows}`, []],
		['a copyright line that nobody updated', `${shows}<footer>© 2021 Quiet Circuit</footer>`, []],
		['a line with an old year below, and nothing that says the page is new', `${shows}<p>Album 2021</p>`, []],
		['a row that names another year', '<h2>2021</h2><ul><li>Sun 7 Mar, Turda, 10 years of the album from 2016</li><li>Fri 12 Mar, Cluj</li><li>Sat 13 Mar, Sibiu</li></ul>', []],
		['a line that names another year', `<h2>2021</h2><p>We play all the songs of the album from 2016</p>${shows}`, []],
		['a row below that names another year', `${shows}<ul><li>Mon 15 Mar, Turda, 10 years of the album from 2016</li><li>Tue 16 Mar, Arad</li></ul><p>Posted on 15 January 2021</p>`, []],
		// The page is new.
		['a heading of this year', `<h2>LIVE DATES 2026</h2>${shows}`, [12, 13]],
		['the same over one concert', '<h2>LIVE DATES 2026</h2><ul><li>Fri 12 Mar, Cluj</li></ul>', [12]],
		['a season', `<h2>TOUR 2026/27</h2>${shows}`, [12, 13]],
		['a copyright line', `${shows}<footer>© 2026 Quiet Circuit</footer>`, [12, 13]],
		['a copyright line with the first year', `${shows}<footer>© 2010-2026 Quiet Circuit</footer>`, [12, 13]],
		['the day of a new post', `<time>15 December 2026</time>${shows}`, [12, 13]],
		['a heading, before old concerts and an old copyright line', `<h2>2027</h2>${shows}<h2>2021</h2><p>All over</p><footer>© 2021</footer>`, [12, 13]],
		['the time as a year, which has the same days of the week a year before', `<ul><li>Thu 11 Mar 2000, Arad</li></ul>${shows}`, [12, 13]],
		['the day of a new post in numbers', `<time>2026-10-21</time>${shows}`, [12, 13]],
		['a new post before an old one', `${shows}<footer>Posted on 15 December 2026</footer><p>Posted on 15 January 2021</p>`, [12, 13]],
		['a new heading, before a long copyright line that nobody updated', `<h2>2027</h2>${shows}<footer>© 2021 Quiet Circuit, all rights reserved by the band</footer>`, [12, 13]],
		['the year in its own lines, after old concerts', '<h2>2021</h2><ul><li>Tour 2027<br>Fri 12 Mar, Cluj</li><li>Sat 13 Mar, Sibiu</li></ul>', [12]],
		['no year at all', shows, [12, 13]],
	])('is confirmed only when no older year can be meant: %s', (_what, html, days) => {
		const { text } = extract(html, '2026-12-26');
		const doubts = yearDoubts(text);
		const sure = [12, 13].filter((day) => {
			const [date, city] = [`2027-03-${day}`, day === 12 ? 'Cluj' : 'Sibiu'];
			return doubt(html, date, city, `${day === 12 ? 'Fri' : 'Sat'} ${day} Mar, ${city}`) === null && !doubts.some((one) => one.from === date);
		});
		expect(sure).toEqual(days);
	});

	it('is not hidden by a time that looks like a year', () => {
		expect(read('JAN 21 THU 2000, Cluj')).toBe('2027-1-21');
		expect(read('Fri 5 Feb 2030')).toBe('2027-2-5');
		expect(read('JAN 21 THU 2015, Cluj')).toBe('?-1-21 unsure');
	});

	it('agrees with event data, or speaks against it', () => {
		const said = (text: string, startDate = '2027-02-05') => {
			const { events, text: all } = extract(event({ startDate }) + text, '2026-12-26');
			return fromEvents(events, all, { band: 'Quiet Circuit', own: true, now: NOW, month_first: false }).coming[0].doubt;
		};
		expect(said('<p>Fri 5 Feb Cluj</p>')).toBeNull();
		expect(said('<p>5 Feb Cluj</p>')).toBeNull();
		expect(said('<p>Sat 5 Feb Cluj</p>', '2028-02-05')).toBeNull();
		expect(said('<p>Sat 5 Feb Cluj</p>')).toContain('does not show this date');
		expect(said('<p>Fri 5 Feb Cluj</p>', '2028-02-05')).toContain('does not show this date');
		expect(said('<p>Fri 5 - Sun 7 Feb Cluj</p>')).toContain('another last day');
		// Over, but the text still does not show the date of the data.
		expect(said('<p>Thu 1 Oct Sibiu</p>')).toContain('does not show this date');
	});
});

describe('the saved text of a page', () => {
	it('is what a person can read, with each concert as one paragraph', () => {
		const html = `<title>Tour</title><style>p{}</style><SCRIPT>var d = "1 May 2027"</SCRIPT><!-- 2 May 2027 --><ul data-x="a > 3 May 2027">
			<li><b>5 februarie 2027</b> <div>T&acirc;rgu Mure&#537;</div><div>Sala&nbsp;Mare</div></li>
			<li><b>8 februarie 2027</b> <div>Sibiu</div></li></ul>`;
		expect(saved(html)).toBe('5 februarie 2027\nTârgu Mureș\nSala Mare\n\n8 februarie 2027\nSibiu');
		expect(saved('<p>5 Feb 2027 &laquo;Cluj&raquo; 9 &euro;&hellip; &copy; M&aacute;laga &Aring;rhus</p>')).toBe('5 Feb 2027 «Cluj» 9 €… © Málaga Århus');
	});

	it('leaves out concerts that are over, and is empty without any date', () => {
		expect(saved('<p>5 Feb 2020 Sibiu</p><p>5 Feb 2027 Cluj</p>')).toBe('5 Feb 2027 Cluj');
		for (const sign of ['©', '&copy;', '&copy', '&#169;']) expect(saved(`<p>5 Feb 2020 Sibiu</p><p>${sign} 2027 Quiet Circuit</p>`)).toBe('');
	});

	it.each([
		['days under a month, after the day of the post', '<main><p>Postat pe 20 decembrie 2026</p><h3>Februarie 2027</h3><p>5 – Cluj</p><p>8 – Sibiu</p></main>', '5 – Cluj'],
		['days under a month without a year', '<main><p>Last updated 20 Dec 2026</p><h3>FEBRUARY</h3><p>5 – Cluj</p></main>', '5 – Cluj'],
		['days under a heading with a month', '<main><p>Last updated 20 Dec 2026</p><h3>Shows in February</h3><p>Cluj</p></main>', 'Shows in February'],
		['days without a month', '<main><p>Last updated 20 Dec 2026</p><p>5 – Cluj</p></main>', '5 – Cluj'],
		['a list that is far from the day of the post', `<main><p>Last updated 20 Dec 2026</p>${'<p>News</p>'.repeat(9)}<h3>Winter 2027</h3><p>Cluj</p></main>`, 'Winter 2027'],
		['a list in German', '<ul><li>12. September 2026 Berlin</li><li>5. März 2027 Köln</li><li>7. Oktober 2027 Wien</li></ul>', '5. März 2027 Köln\n\n7. Oktober 2027 Wien'],
		['French', '<p>5 février 2027 Paris</p>', '5 février 2027 Paris'],
		['Spanish', '<p>5 de febrero de 2027 Madrid</p>', '5 de febrero de 2027 Madrid'],
		['Polish', '<p>8 lutego 2027 Kraków</p>', '8 lutego 2027 Kraków'],
		['Italian', '<p>9 gennaio 2027 Roma</p>', '9 gennaio 2027 Roma'],
		['a list whose heading is apart', '<section><h3>February tour</h3></section><div><p>5 – Cluj</p><p>8 – Sibiu</p></div>', '8 – Sibiu'],
		['the month before the day in the middle of a line', '<p>Teatro Grande, Febbraio 9, Roma</p>', 'Febbraio 9'],
		['the month before the day', '<p>Febbraio 9, Roma</p>', 'Febbraio 9, Roma'],
		['another alphabet', '<p>2027年2月5日 東京</p>', '2027年2月5日 東京'],
	])('keeps what can be a coming date: %s', (_what, html, kept) => expect(saved(html)).toContain(kept));

	it('is empty when a story only mentions a month', () => {
		expect(saved('<p>We spent a long winter in the studio, from December to February</p>')).toBe('');
	});

	/** Lists under headings, each row in one layout. */
	const LAYOUTS: [string, (cells: string[]) => string][] = [
		['a table', (cells) => `<table><tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr></table>`],
		['cards', ([city, ...rest]) => `<div><h3>${city}</h3>${rest.map((cell) => `<p>${cell}</p>`).join('')}</div>`],
		['a list', (cells) => `<ul><li>${cells.map((cell) => `<p>${cell}</p>`).join('')}</li></ul>`],
		['one line each', (cells) => `<ul><li>${cells.join(', ')}</li></ul>`],
		['line breaks', (cells) => `<p>${cells.join('<br>')}</p>`],
		['no boxes', (cells) => cells.map((cell) => `<p>${cell}</p>`).join('')],
	];
	it.each(LAYOUTS)('never gives the last day of a list the year or month of the next: %s', (_what, row) => {
		for (const heading of ['h2', 'p', 'div']) {
			const list = (...groups: [string, ...string[][]][]) => groups.map(([title, ...rows]) => `<${heading}>${title}</${heading}>${rows.map(row).join('')}`).join('');
			// Its year would make a coming concert look as if it is over.
			for (const [april, february, may] of [['9 aprilie', '5 februarie', '5 mai'], ['Apr 9', 'Feb 5', 'May 5'], ['9 Apr', 'Fri 5 Feb', '5 May']]) {
				expect(saved(list(['2027', ['Sibiu', april], ['Cluj', february]], ['2026', ['Arad', may]]))).toContain('Cluj');
			}
			for (const [html, date, passage] of [
				[list(['2026', ['Arad', '28 Dec'], ['Cluj', '30 Dec']], ['2027', ['Sibiu', '5 Jan'], ['Deva', '9 Jan']]), '2027-12-30', 'Cluj 30 Dec 2027'],
				[list(['January 2027', ['Cluj', '28']], ['February 2027', ['Sibiu', '5'], ['Deva', '9']]), '2027-02-28', 'Cluj 28 February 2027'],
			]) {
				const text = saved(html);
				expect(text).toContain('Cluj');
				expect(check(paragraphsOf(text), { date, city: 'Cluj', passage }, { band: '', own: true, now: NOW }).doubt).toEqual(expect.any(String));
				expect(text.split('\n\n').find((one) => one.includes('Cluj'))).not.toMatch(/2027$/);
			}
		}
	});

	it.each([
		['the city is nearer to the day', '<table><tr><td>Cluj<td>30 Dec</table><div>2027</div>', '2027-12-30'],
		['the year is a heading', '<p>Cluj</p><p>30 Dec</p><h2>2027</h2>', '2027-12-30'],
		['another day follows', '<p>Cluj</p><p>28</p><p>February 2027</p><p>Sibiu</p><p>5</p>', '2027-02-28'],
		['the month before has the day', '<div>February 2027</div><p>Cluj</p><p>2</p><div>January 2027</div><p>Sibiu</p><p>4</p>', '2027-01-02'],
		['only a later day has a date', '<p>Arad</p><p>9 Mar 2027</p><p>Cluj</p><p>28</p><h3>April 2027</h3><p>More soon</p>', '2027-03-09'],
	])('confirms no year or month from below when %s', (_what, html, date) => {
		const text = saved(html);
		for (const one of [...text.split('\n\n'), text]) expect(check(paragraphsOf(text), { date, city: 'Cluj', passage: one }, { band: '', own: true, now: NOW }).doubt).toEqual(expect.any(String));
	});

	it.each([
		['after the city on its line', '<p>Cluj, 5 Feb</p><p>2025</p>', 'Cluj, 5 Feb'],
		['beside a list of its own', '<p>Cluj</p><p>5 Feb</p><section><h2>2025</h2><p>Nothing here</p></section>', '5 Feb'],
		['over the cells of a table', '<table><tr><td>Cluj<td>5<td>Feb</table><div>2025</div>', '5\nFeb'],
		['above a line that starts with a year', '<p>Cluj</p><p>5 Feb</p><p>2025 archive</p>', '5 Feb'],
		['below another year', '<p>2027</p><p>Cluj</p><p>5</p><p>Feb</p><p>2025</p>', '5\n\nFeb'],
		['on a page with broken markup', '</div><p>Cluj</p><p>5 Feb</p><p>2025</p>', '5 Feb'],
	])('keeps a day %s, although an old year follows', (_what, html, kept) => expect(saved(html)).toContain(kept));

	it('does not take a number at the end of a row as the day of the next', () => {
		const html = '<table><tr><td>5 Mar 2027<td>Sibiu<td>25</tr><tr><td>Feb 8, 2027<td>Cluj<td>12</tr></table>';
		expect(doubt(html, '2027-02-08', 'Cluj', 'Feb 8, 2027 Cluj')).toBeNull();
		expect(doubt(html, '2027-03-05', 'Sibiu', '5 Mar 2027 Sibiu')).toBeNull();
	});

	it.each([
		'02.13.2027', '2.13.2027', '02/13/2027', '02.13.27', '11.28.26', '02. 13. 2027', 'Cluj, 02.13.2027.',
		'02.13/02.14.2027', '11.27/11.28.2026', 'Cluj/02.13.2027', 'Sat.02.13.2027', 'Sibiu.....02.13.2027', '02.13.27/03.05.27',
		'02.13-14.2027', '02.13 – 14.2027', '11/27-28/2026', '02.10-14.2027', '02.13/14.2027', '02.28 - 03.03.2027',
	])('shows the month first in %j', (text) => expect(hasMonthFirst([{ text: 'Tour' }, { text }])).toBe(true));

	it.each([
		'5.11.2026', '31.12.2026', '13.02.2027', '02.05.2027', '05.02.-13.02.2027', '05.02-13.02.2027', '05.02-13.02', '05.02/13.02.2027', '5/6.02.2027', '10-13.06.2027', '5.02.27',
		'2027-02-13', '2027.02.13', '20.30', '10.30-22.30', '9.30 - 17.30', '7.30 - 05/02/2027', '32.13.2027', '02.32.2027', '0264.123.456',
	])('does not show the month first in %j', (text) => expect(hasMonthFirst([{ text }])).toBe(false));

	it('keeps a date that can be coming when the page has the month first', () => {
		const read = (html: string) => textToRead(extract(html).text, '2027-03-01');
		expect(read('<p>04.02.2027 Cluj</p><p>10.05.2027 Sibiu</p><p>11.28.2026 Arad</p>')).toBe('04.02.2027 Cluj\n\n10.05.2027 Sibiu');
		expect(read('<p>04.02.2027 Cluj</p><p>10.05.2027 Sibiu</p><p>28.11.2026 Arad</p>')).toBe('10.05.2027 Sibiu');
	});

	it('leaves out what is over in any language', () => {
		expect(saved('<ul><li>5. März 2019 Köln</li><li>03/04/2019 Wien</li><li>5 février 2027 Paris</li></ul>')).toBe('5 février 2027 Paris');
	});

	it('keeps the part about concerts of a very long page', () => {
		const text = saved(`${'<p>News about nothing at all.</p>'.repeat(3000)}<h2>Tour</h2><p>5 Feb 2027 Cluj</p>${'<p>Old story.</p>'.repeat(3000)}`);
		expect(text).toContain('Tour\n\n5 Feb 2027 Cluj');
		expect(text.length).toBeLessThan(2000);
	});

	it('has a limit', () => {
		const text = saved('<p>5 Feb 2027 Cluj</p>'.repeat(9000));
		expect(text.length).toBeLessThanOrEqual(30_000);
		expect(text.endsWith('Cluj')).toBe(true);
	});
});

describe('a date that Claude read', () => {
	const list = '<ul><li><p>5 Feb 2027</p><p>Cluj-Napoca</p><p>Form Space</p></li><li><p>8 Feb 2027</p><p>Sibiu</p></li></ul>';

	/** Two concerts beside each other in one element, with the date and the city in these elements. */
	const headings = (date: string, city: string, cityFirst = false) =>
		[['5 Feb 2027', 'Cluj-Napoca'], ['8 Feb 2027', 'Sibiu']].map(([day, place]) => {
			const parts = [`<${date}>${day}</${date}>`, `<${city}>${place}</${city}>`];
			return (cityFirst ? parts.reverse() : parts).join('');
		}).join('');

	it.each([
		['one line', '<p>5 februarie 2027 – Cluj-Napoca, Form Space</p><p>8 februarie 2027 – Sibiu</p>', '5 februarie 2027 – Cluj-Napoca'],
		['a list', list, '5 Feb 2027\nCluj-Napoca'],
		['a list in which the spaces and accents differ', list, ' 5 FEB 2027  Cluj–Napoca '],
		['a table without end tags', '<table><tr><td>05.02.2027<td>Cluj-Napoca<tr><td>08.02.2027<td>Sibiu</table>', '05.02.2027 Cluj-Napoca'],
		['lines with bold dates', '<p><b>5 Feb 2027</b> Cluj-Napoca<br><b>8 Feb 2027</b> Sibiu</p>', '5 Feb 2027 Cluj-Napoca'],
		['lines with an empty line between concerts', '<p>5 Feb 2027<br>Cluj-Napoca<br><br>8 Feb 2027<br>Sibiu</p>', '5 Feb 2027 Cluj-Napoca'],
		['the only concert', '<div><h2>5 Feb 2027</h2><p>Cluj-Napoca</p></div><footer>Booking: Sibiu</footer>', '5 Feb 2027 Cluj-Napoca'],
		['concerts beside each other', '<span><b>5 Feb 2027</b> Cluj-Napoca</span> <span><b>8 Feb 2027</b> Sibiu</span>', '5 Feb 2027 Cluj-Napoca'],
		['a date that is there twice', '<ul><li>Fri <b>5 Feb 2027</b> (05.02.2027) Cluj-Napoca<li>8 Feb 2027 Sibiu</ul>', '5 Feb 2027 (05.02.2027) Cluj-Napoca'],
		['a date over the cells of a table', '<table><tr><td>Cluj-Napoca<td>5<td>Feb<td>2027<td>Hall</tr><tr><td>Sibiu<td>8<td>Feb<td>2027<td>Hall</tr></table>', 'Cluj-Napoca 5 Feb 2027'],
		['a date over parts of a line', '<ul><li>Cluj-Napoca, <span>5</span> <span>Feb</span> <span>2027</span></li><li>Sibiu, <span>8</span> <span>Feb</span> <span>2027</span></li></ul>', 'Cluj-Napoca, 5 Feb 2027'],
		['a date over boxes in a card', '<div><h3>Cluj-Napoca</h3><div>5</div><div>Feb</div><div>2027</div><a>20:00</a></div><div><h3>Sibiu</h3><div>8</div><div>Feb</div><div>2027</div></div>', 'Cluj-Napoca 5 Feb 2027'],
		['a heading that holds an empty tag', headings('h3', 'p').replaceAll('<h3>', '<h3><i></i>'), '5 Feb 2027 Cluj-Napoca'],
		['a heading for each date', headings('h3', 'p'), '5 Feb 2027 Cluj-Napoca'],
		['a heading for each city', headings('p', 'h3', true), 'Cluj-Napoca 5 Feb 2027'],
		['a heading for each date, under one for the month', `<h2>February 2027</h2>${headings('h3', 'p')}<h2>March 2027</h2><h3>9 Mar 2027</h3><p>Arad</p>`, '5 Feb 2027 Cluj-Napoca'],
		['a heading for each date, above one for the city', headings('h2', 'h3'), '5 Feb 2027 Cluj-Napoca'],
		['a heading for each date, before one without a date', `<h2>Tour</h2>${headings('h3', 'p')}<h2>Contact</h2><p>Arad</p>`, '5 Feb 2027 Cluj-Napoca'],
		['a heading for each date, in the opposite order', '<h3>8 Feb 2027</h3><p>Sibiu</p><h3>5 Feb 2027</h3><p>Cluj-Napoca</p>', '5 Feb 2027 Cluj-Napoca'],
		['a small heading with the date above the city, with lines between concerts', '<h3>5 Feb 2027</h3><h2>Cluj-Napoca</h2><hr><h3>8 Feb 2027</h3><h2>Sibiu</h2>', '5 Feb 2027 Cluj-Napoca'],
		['a heading for the only date, under one for the city', '<h2>Cluj-Napoca</h2><h3>5 Feb 2027</h3><p>Form Space</p>', 'Cluj-Napoca 5 Feb 2027'],
		['a line with the time', '<p>5 Feb 2027 Cluj-Napoca, 7.30pm</p><p>8 Feb 2027 Sibiu, ora 8.30</p>', '5 Feb 2027 Cluj-Napoca'],
		['a line with an old date as the street', '<p>5 Feb 2027 Cluj-Napoca, Bd. 21 Decembrie 1989</p><p>8 Feb 2027 Sibiu</p>', '5 Feb 2027 Cluj-Napoca'],
	])('is confirmed by %s', (_what, html, passage) => expect(doubt(html, '2027-02-05', 'Cluj-Napoca', passage)).toBeNull());

	it('is a festival when the page gives a range, and must be its first day', () => {
		const html = '<p>10-13 iunie 2027, Sibiu, Open Air</p>';
		expect(judge(html, '2027-06-10', 'Sibiu', '10-13 iunie 2027, Sibiu')).toMatchObject({ doubt: null, end: '2027-06-13' });
		expect(judge(html, '2027-06-13', 'Sibiu', '13 iunie 2027, Sibiu')).toMatchObject({ doubt: expect.any(String), end: null });
	});

	it('keeps a venue only when the page names it there', () => {
		const read = (venue: string) => judge(list, '2027-02-05', 'Cluj-Napoca', '5 Feb 2027 Cluj-Napoca', { venue }).venue;
		expect(read('Form Space')).toBe('Form Space');
		expect(read('Grand Hall')).toBeNull();
	});

	it.each([
		['a date that is not on the page', list, '2027-02-06', 'Cluj-Napoca', '6 Feb 2027 Cluj-Napoca'],
		['another date than its passage', list, '2027-02-06', 'Cluj-Napoca', '5 Feb 2027 Cluj-Napoca'],
		['a passage without the date', list, '2027-02-05', 'Cluj-Napoca', 'Cluj-Napoca Form Space'],
		['a passage without the city', list, '2027-02-05', 'Cluj-Napoca', '5 Feb 2027'],
		['a passage whose parts are apart', list, '2027-02-05', 'Cluj-Napoca', '5 Feb 2027 Form Space Cluj-Napoca'],
		['an empty passage', list, '2027-02-05', 'Cluj-Napoca', ' '],
		['no city', list, '2027-02-05', '-', '5 Feb 2027'],
		['the city of the concert before', list, '2027-02-08', 'Cluj-Napoca', 'Cluj-Napoca Form Space 8 Feb 2027'],
		['the city of the concert before, in a list without structure', '<p>5 Feb 2027</p><p>Cluj</p><p>8 Feb 2027</p><p>Sibiu</p>', '2027-02-08', 'Cluj', 'Cluj 8 Feb 2027'],
		['the city before, in a table without end tags', '<table><tr><td>05.02.2027<td>Cluj<tr><td>08.02.2027<td>Sibiu</table>', '2027-02-08', 'Cluj', 'Cluj 08.02.2027'],
		['the city before, on a page with broken markup', '<span>5 Feb 2027<br><span>Cluj<br><span>8 Feb 2027<br><span>Sibiu', '2027-02-08', 'Cluj', 'Cluj 8 Feb 2027'],
		['the city before, with paragraphs that do not end', '<div><h3>5 Feb 2027</h3><p>Cluj<h3>8 Feb 2027</h3><p>Sibiu</div>', '2027-02-08', 'Cluj', 'Cluj 8 Feb 2027'],
		['the same day in two years', '<p>5 Feb 2027 Cluj, 5 Feb 2028 Sibiu</p>', '2027-02-05', 'Sibiu', '5 Feb 2027 Cluj, 5 Feb 2028 Sibiu'],
		['a festival and a concert on one line', '<p>10-13 iunie 2027 Sibiu, 10 iunie 2027 Cluj</p>', '2027-06-10', 'Cluj', '10-13 iunie 2027 Sibiu, 10 iunie 2027 Cluj'],
		['one of two concerts on a line', '<p>5 Feb 2027 Cluj, 8 Feb 2027 Sibiu</p>', '2027-02-08', 'Cluj', 'Cluj, 8 Feb 2027'],
		['the city of an office', '<div><h2>5 Feb 2027</h2><p>Sibiu</p></div><footer>Booking: Cluj</footer>', '2027-02-05', 'Cluj', '5 Feb 2027 Sibiu Booking: Cluj'],
		['a part of a longer city name', '<p>5 Feb 2027 Clujana Hall</p>', '2027-02-05', 'Cluj', '5 Feb 2027 Clujana Hall'],
		['a passage that stops inside a name', '<p>5 Feb 2027 Clujana Hall</p>', '2027-02-05', 'Cluj', '5 Feb 2027 Cluj'],
		['a passage that starts inside a name', '<p>Novisad 5 Feb 2027</p>', '2027-02-05', 'Sad', 'sad 5 Feb 2027'],
		['the end of a longer number', '<p>15 Feb 2027 Cluj</p>', '2027-02-05', 'Cluj', '5 Feb 2027 Cluj'],
		['one of two days', '<p>5/6 Feb 2027 Cluj</p>', '2027-02-05', 'Cluj', '5/6 Feb 2027 Cluj'],
		['the other of two days', '<p>5 & 6 Feb 2027 Cluj</p>', '2027-02-06', 'Cluj', '5 & 6 Feb 2027 Cluj'],
		['a month as the city', '<p>5 Feb 2027 Cluj</p>', '2027-02-05', 'Feb', '5 Feb 2027 Cluj'],
		['a date without a year', '<p>5 Feb Cluj</p>', '2027-02-05', 'Cluj', '5 Feb Cluj'],
		['03/04 read one way', '<p>03/04/2027 Cluj</p>', '2027-04-03', 'Cluj', '03/04/2027 Cluj'],
		['03/04 read the other way', '<p>03/04/2027 Cluj</p>', '2027-03-04', 'Cluj', '03/04/2027 Cluj'],
		['03.04 read the wrong way', '<p>03.04.2027 Cluj</p>', '2027-03-04', 'Cluj', '03.04.2027 Cluj'],
		['the day a news post was written', '<article>26 Dec 2026 <p>We love Cluj!</p></article><p>1 Jan 2020</p>', '2026-12-26', 'Cluj', '26 Dec 2026 We love Cluj!'],
		['the start of the ticket sale', '<p>Cluj: on sale from 10 Jan 2027</p>', '2027-01-10', 'Cluj', 'Cluj: on sale from 10 Jan 2027'],
		...['reprezentație anulată', 'anulate', 'se anulează', 'amânată', 'amânate', 'se amână', 'reprogramată', 'se reprogramează', 's-a mutat la Sibiu', 'se mută la Sibiu', 'nu mai are loc', 'nu va mai avea loc', 'suspendat', 'suspendată', 'se suspendă', 'abgesagt', 'annulliert', 'afgelast', 'cancelado', 'aplazado', 'annullato', 'rinviato', 'odwołany', 'odwolany', 'annulé', 'called off', 'canceled', 'Cancellation', 'postponed', 'rescheduled', 'has been moved to Sibiu'].map((word) => [
			`a concert with "${word}" beside it`, `<p>5 Feb 2027 Cluj - ${word}</p>`, '2027-02-05', 'Cluj', '5 Feb 2027 Cluj',
		]),
		['a dotted date on a page that has the month first', '<p>03.04.2027 Cluj</p><p>02.13.2027 Sibiu</p>', '2027-04-03', 'Cluj', '03.04.2027 Cluj'],
		['the city after a date in another language', '<div><p>30. April 2027</p><p>Berlin</p><p>5. Juni 2027</p><p>Köln</p></div>', '2027-04-30', 'Köln', '30. April 2027 Berlin 5. Juni 2027 Köln'],
		['the days of two rows as one festival', '<table><tr><td>5 Feb 2027<td>-<tr><td>8 Feb 2027<td>Cluj</table>', '2027-02-05', 'Cluj', '5 Feb 2027 - 8 Feb 2027 Cluj'],
		['a cancelled concert', '<p>5 Feb 2027 Cluj <b>CANCELLED</b></p>', '2027-02-05', 'Cluj', '5 Feb 2027 Cluj'],
		['a concert that is cancelled elsewhere on the page', '<p>5 Feb 2027 Cluj</p><p>5 Feb 2027 Cluj - anulat</p>', '2027-02-05', 'Cluj', '5 Feb 2027 Cluj'],
	])('is not confirmed: %s', (_what, html, date, city, passage) => {
		expect(doubt(html, date, city, passage)).toEqual(expect.any(String));
	});

	// Each claim ties a date to the city beside it that belongs to the other concert.
	it.each([
		['the date above the heading with its city', headings('p', 'h3'), false],
		['the same under a title of the same rank', `<h3>Tour</h3>${headings('p', 'h3')}`, false],
		['the same with the day of the last change at the end', `<h3>Tour</h3>${headings('p', 'h3')}<p>1 Dec 2026</p>`, false],
		['the same with a story at the end', `<h3>Tour</h3>${headings('p', 'h3')}<p>Last changed 9 Feb 2027</p>`, false],
		['a small heading with the date above the city', headings('h3', 'h2'), false],
		['the same with venues', headings('h3', 'h2').replaceAll('</h2>', '</h2><p>Hall</p>'), false],
		['the same between other headings', `<h3>Tour</h3>${headings('h4', 'h2')}<h4>9 Mar 2027</h4><h2>Arad</h2><p>Sold out</p><h4>9 Apr 2027</h4><h2>Deva</h2>`, false],
		['the same with the date in a line', `<h3>Tour</h3>${headings('p', 'h2')}<h3>Contact</h3>`, false],
		['the city above the heading with its date', headings('h3', 'p', true), true],
		['the same with an office at the end', `<h2>Tour</h2>${headings('h3', 'p', true)}<p>Booking: Arad</p>`, true],
		['two dates and a date that is not known yet', `${headings('h4', 'h2', true)}<h2>Arad</h2><h4>TBA</h4><h2>Deva</h2><h4>9 Mar 2027</h4><h2>Contact</h2>`, true],
	])('is never tied to the city of the next or the last concert: %s', (_what, html, cityFirst) => {
		expect(doubt(html, '2027-02-08', 'Cluj-Napoca', cityFirst ? 'Cluj-Napoca 5 Feb 2027 Sibiu 8 Feb 2027' : 'Cluj-Napoca 8 Feb 2027')).toEqual(expect.any(String));
		expect(doubt(html, '2027-02-05', 'Sibiu', cityFirst ? '5 Feb 2027 Sibiu' : '5 Feb 2027 Cluj-Napoca 8 Feb 2027 Sibiu')).toEqual(expect.any(String));
	});

	it('is not tied to an office under the last heading', () => {
		const html = `${headings('h3', 'p')}<p>Booking: Arad</p>`;
		expect(doubt(html, '2027-02-08', 'Arad', '8 Feb 2027 Sibiu Booking: Arad')).toEqual(expect.any(String));
		const contact = `${headings('h3', 'p')}<h2>Contact</h2><p>Arad</p>`;
		expect(doubt(contact, '2027-02-08', 'Arad', '8 Feb 2027 Sibiu Contact Arad')).toEqual(expect.any(String));
		expect(doubt(contact, '2027-02-08', 'Sibiu', '8 Feb 2027 Sibiu')).toBeNull();
		expect(doubt(html, '2027-02-05', 'Cluj-Napoca', '5 Feb 2027 Cluj-Napoca')).toBeNull();
	});

	it('says why in words that are true', () => {
		for (const html of [headings('p', 'p'), headings('div', 'div'), headings('dt', 'dd'), headings('p', 'p').replaceAll(/<p>(?=\d)/g, '<h3></h3><p>'), '<p>5 Feb 2027<br>Cluj-Napoca<br>8 Feb 2027<br>Sibiu</p>', `</div><ul><li>${headings('p', 'p')}</ul>`]) {
			const claims = ['5 Feb 2027 Cluj-Napoca', '5 Feb 2027 Cluj-Napoca 8 Feb 2027', '5 Feb 2027 Sibiu'].map((passage) => ({ date: '2027-02-05', city: 'Cluj-Napoca', passage }));
			claims.push({ ...claims[1], city: 'Cugir' });
			const said = ['The page does not clearly tie this city to the date.', 'The page does not clearly tie this city to the date.', 'The passage is not on the page in one piece.', 'The page does not name this city beside the date.'];
			const page = { band: 'Quiet Circuit', own: true, now: NOW };
			expect(judgeAll(paragraphsOf(saved(html)), claims, page).map((one) => one.doubt)).toEqual(said);
			expect(claims.map((claim) => check(paragraphsOf(saved(html)), claim, page).doubt)).toEqual(said);
		}
		expect(doubt('<p>5. März 2027 Berlin</p>', '2027-03-05', 'Berlin', '5. März 2027 Berlin')).toBe('The app could not read a date there.');
		expect(doubt('<p>5 Feb 2027 Berlin</p>', '2027-03-05', 'Berlin', '5 Feb 2027 Berlin')).toBe('The page gives another date there.');
		expect(doubt('<p>5/6 Feb 2027 Cluj</p>', '2027-02-06', 'Cluj', '5/6 Feb 2027 Cluj')).toBe('The page gives several days there.');
		const american = '<p>02/05/2027 Cluj</p><p>02.08.2027 Sibiu</p><p>5. April 2027 Arad</p><p>02.13.2027 Deva</p>';
		expect(doubt(american, '2027-02-05', 'Cluj', '02/05/2027 Cluj')).toBe('The date can be read in more than one way.');
		expect(doubt(american, '2027-02-08', 'Sibiu', '02.08.2027 Sibiu')).toBe('The date can be read in more than one way.');
		expect(doubt(american, '2027-02-09', 'Sibiu', '02.08.2027 Sibiu')).toBe('The page gives another date there.');
		expect(doubt(american, '2027-04-05', 'Arad', '5. April 2027 Arad')).toBeNull();
		expect(doubt('<p>02.08.2027 Sibiu</p>', '2027-02-08', 'Sibiu', '02.08.2027 Sibiu')).toBe('The page gives another date there.');
		expect(doubt('<p>2 Aug 2027 Sibiu</p><p>02.13.2027 Deva</p>', '2027-02-08', 'Sibiu', '2 Aug 2027 Sibiu')).toBe('The page gives another date there.');
		for (const day of [26, 27]) {
			expect(doubt(`<p>${day} Dec 2026 Cluj</p>`, `2026-12-${day}`, 'Cluj', `${day} Dec 2026 Cluj`)).toBe('The date is so near that it can be the day the page was written.');
		}
		expect(doubt('<p>28 Dec 2026 Cluj</p>', '2026-12-28', 'Cluj', '28 Dec 2026 Cluj')).toBeNull();
	});

	it('is not confirmed when the answer has two cities for its place on the page', () => {
		const answer = (html: string, ...claims: [date: string, city: string, passage: string][]) =>
			judgeAll(paragraphsOf(saved(html)), claims.map(([date, city, passage]) => ({ date, city, passage })), { band: 'Quiet Circuit', own: true, now: NOW }).map((one) => one.doubt === null);
		const two = '5 Feb 2027 – Cluj / Sibiu';
		expect(answer(`<p>${two}</p>`, ['2027-02-05', 'Cluj', two], ['2027-02-05', 'Sibiu', two])).toEqual([false, false]);
		// Passages that each hold one city, and a city that is not there.
		expect(answer(`<p>${two}</p>`, ['2027-02-05', 'Cluj', '5 Feb 2027 – Cluj'], ['2027-02-05', 'Sibiu', two])).toEqual([false, false]);
		expect(answer('<p>5 Feb 2027 Cluj</p>', ['2027-02-05', 'Cluj', '5 Feb 2027 Cluj'], ['2027-02-05', 'Cugir', '5 Feb 2027 Cluj'])).toEqual([false, false]);
		// The other city is known from another concert.
		const office = '<p>5 Feb 2027 Cluj, office in Sibiu</p><p>8 Feb 2027 Sibiu</p>';
		expect(answer(office, ['2027-02-05', 'Cluj', '5 Feb 2027 Cluj'], ['2027-02-08', 'Sibiu', '8 Feb 2027 Sibiu'])).toEqual([false, true]);
		// Only at that place, and not at another place with the same city.
		expect(answer(`<p>${two}</p><p>9 Feb 2027 Cluj</p>`, ['2027-02-05', 'Cluj', two], ['2027-02-05', 'Sibiu', two], ['2027-02-09', 'Cluj', '9 Feb 2027 Cluj'])).toEqual([false, false, true]);
		expect(answer('<p>5 Feb 2027 Cluj, RO</p><p>9 Feb 2027 Cluj</p>', ['2027-02-05', 'Cluj, RO', '5 Feb 2027 Cluj, RO'], ['2027-02-09', 'Cluj', '9 Feb 2027 Cluj'])).toEqual([true, true]);
		expect(answer('<p>5 Feb 2027 Frankfurt am Main</p><p>9 Feb 2027 Frankfurt</p>', ['2027-02-05', 'Frankfurt am Main', '5 Feb 2027 Frankfurt am Main'], ['2027-02-09', 'Frankfurt', '9 Feb 2027 Frankfurt'])).toEqual([true, true]);
		// One city, spelled in two ways.
		expect(answer('<p>5 Feb 2027 Cluj-Napoca</p>', ['2027-02-05', 'Cluj', '5 Feb 2027 Cluj'], ['2027-02-05', 'Cluj-Napoca', '5 Feb 2027 Cluj-Napoca'])).toEqual([true, true]);
	});

	it('is not doubted because the answer also has it without a city', () => {
		const claims = [{ date: '2027-02-05', city: 'Cluj', passage: '5 Feb 2027 Cluj' }, { date: '2027-02-05', passage: '5 Feb 2027' }];
		expect(judgeAll(paragraphsOf(saved('<p>5 Feb 2027 Cluj</p>')), claims, { band: '', own: true, now: NOW }).map((one) => one.doubt)).toEqual([null, 'The page names no city beside this date.']);
	});

	it('must be beside the name of the band on a page that is not the band\'s own', () => {
		const html = '<p>5 Feb 2027 Cluj: Soft Relay</p><p>5 Feb 2027 Sibiu: Quiet Circuit</p>';
		expect(doubt(html, '2027-02-05', 'Cluj', '5 Feb 2027 Cluj: Soft Relay', { own: false })).toContain('does not name the band');
		expect(doubt(html, '2027-02-05', 'Cluj', '5 Feb 2027 Cluj', { own: false })).toContain('does not name the band');
		expect(doubt(html, '2027-02-05', 'Sibiu', '5 Feb 2027 Sibiu: Quiet Circuit', { own: false })).toBeNull();
		// "byron" and "Byro" are different artists.
		expect(doubt('<p>5 Feb 2027 Cluj: byron</p>', '2027-02-05', 'Cluj', '5 Feb 2027 Cluj: byron', { own: false, band: 'Byro' })).not.toBeNull();
	});
});

describe('event data', () => {
	const only = (fields: object) => extract(event(fields)).events[0];

	it('gives the local date as the page has it, without a time zone shift', () => {
		expect(only({ startDate: '2027-02-05T00:30:00+02:00' })).toMatchObject({ date: '2027-02-05', city: 'Cluj-Napoca', venue: 'Form Space', doubt: null });
		expect(only({ startDate: '2027-02-05' })).toMatchObject({ date: '2027-02-05', end: null, doubt: null });
		for (const time of ['T18:00:00Z', ' 18:00', 'T18:00:00.000+02:00', ' 18:00:00 UTC', ' 06:00 +0000', ' 20:00Z']) expect(only({ startDate: `2027-02-05${time}` }).doubt).toBeNull();
	});

	it('is doubtful when the time zone hides the local day', () => {
		expect(only({ startDate: '2027-02-04T22:00:00.000Z' })).toMatchObject({ date: '2027-02-04', doubt: expect.any(String) });
		for (const time of ['T02:00:00Z', ' 22:00:00 UTC', ' 22:00:00 +0000', 'T22:00-00:00', ' 22:00 GMT', ' 20:00 PM', ' 8 pm', 'T20:00 Mars']) expect(only({ startDate: `2027-02-05${time}` }).doubt, time).not.toBeNull();
	});

	it('is doubtful when the status is not clear', () => {
		const status = (eventStatus: unknown, more = {}) => {
			const { off, doubt } = only({ startDate: '2027-02-05', eventStatus, ...more });
			return off ? 'off' : doubt ? 'doubt' : 'on';
		};
		for (const name of ['EventCancelled', 'https://schema.org/EventCanceled', 'schema:EventPostponed', 'cancelled']) {
			for (const said of [name, [name], { '@id': name }, ['EventScheduled', name]]) expect(status(said), JSON.stringify(said)).toBe('off');
		}
		for (const said of ['EventMovedOnline', 'Tentative', ['EventScheduled', 'EventMovedOnline'], {}, 5, 'EventRescheduled']) expect(status(said), JSON.stringify(said)).toBe('doubt');
		for (const said of [undefined, null, '', 'https://schema.org/EventScheduled', { '@id': 'EventScheduled' }]) expect(status(said), JSON.stringify(said)).toBe('on');
		expect(status('EventRescheduled', { previousStartDate: '2026-02-05' })).toBe('on');
	});

	it('is doubtful when it takes more than two weeks', () => {
		expect(only({ startDate: '2027-06-10', endDate: '2027-06-24' }).doubt).toBeNull();
		expect(only({ startDate: '2027-06-10', endDate: '2027-06-25' }).doubt).toContain('two weeks');
	});

	it('is plain text, and a long value of odd signs costs nothing', () => {
		expect(only({ startDate: '2027-02-05', name: '<b>Quiet</b> &lt;i&gt;Circuit&lt;/i&gt;', performers: [{ name: 'Soft Relay' }] })).toMatchObject({ name: 'Quiet Circuit', artists: ['Soft Relay'] });
		const from = performance.now();
		expect(only({ startDate: '2027-02-05', name: '<'.repeat(200_000) }).name).toHaveLength(200);
		expect(performance.now() - from).toBeLessThan(50);
	});

	it('knows a festival from a concert that ends after midnight', () => {
		expect(only({ startDate: '2027-06-10', endDate: '2027-06-13' }).end).toBe('2027-06-13');
		expect(only({ startDate: '2027-06-10T21:00', endDate: '2027-06-11T03:00' }).end).toBeNull();
		expect(only({ startDate: '2027-06-10T21:00', endDate: '2027-06-11T23:00' }).end).toBe('2027-06-11');
	});

	it('is found in graphs and lists, and one broken block does not hide the next', () => {
		const inner = { '@type': 'https://schema.org/Event', startDate: '2027-02-05', location: [{ '@type': 'VirtualLocation' }, { address: { addressLocality: 'Sibiu' } }] };
		const html = `<script type=application/ld+json>{oops</script><SCRIPT type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'MusicGroup', name: 'Quiet Circuit', event: [inner] }] })}</SCRIPT>`;
		expect(extract(html).events).toMatchObject([{ date: '2027-02-05', city: 'Sibiu', artists: ['Quiet Circuit'] }]);
	});

	it('leaves out the festival that a concert is part of', () => {
		const html = event({ startDate: '2027-06-11', superEvent: { '@type': 'Festival', startDate: '2027-06-10', location: { address: { addressLocality: 'Sibiu' } } } });
		expect(extract(html).events).toHaveLength(1);
	});

	it.each([
		['no real date', { startDate: '2027-02-31' }],
		['another kind of event', { '@type': 'PublicationEvent', startDate: '2027-02-05' }],
	])('is left out with %s', (_what, fields) => expect(extract(event(fields)).events).toEqual([]));
});

describe('event data as a claim', () => {
	type Page = { own?: boolean; text?: string };
	const read = (fields: object | object[], { own = true, text = '' }: Page = {}) => {
		const html = [fields].flat().map((one) => event({ name: 'Quiet Circuit', startDate: '2027-02-05', ...one })).join('');
		const { events, text: all } = extract(html + text);
		return fromEvents(events, all, { band: 'Quiet Circuit', own, now: NOW, month_first: hasMonthFirst(all) });
	};
	const said = (fields: object | object[], page?: Page) => read(fields, page).coming.map((one) => one.doubt ?? 'confirmed');
	const by = (...names: string[]) => ({ performer: names.map((name) => ({ name })) });

	it('needs the band itself among those who play', () => {
		expect(said(by('Soft Relay', 'QUIET CIRCUIT'), { own: false })).toEqual(['confirmed']);
		expect(said({})).toEqual(['confirmed']);
		for (const name of ['Quiet Circuit', 'A tribute to Quiet Circuit', 'Listening party: Quiet Circuit, new album']) {
			expect(said({ name }, { own: false })).toEqual(['The page does not say that the band itself plays.']);
		}
		for (const own of [true, false]) {
			expect(said({ name: 'Quiet Circuit Tribute Night', ...by('Soft Relay') }, { own })).toEqual(['The page does not say that the band itself plays.']);
			expect(said(by('Quiet Circuit Tribute'), { own })).toEqual(['The page does not say that the band itself plays.']);
		}
		expect(said({ name: 'An evening', ...by('Soft Relay') })).toEqual(['The page names another artist.']);
		expect(said({ name: 'An evening', ...by('Soft Relay') }, { own: false })).toEqual([]);
	});

	it.each(['CANCELLED: Quiet Circuit', 'Quiet Circuit - ANULAT', 'Quiet Circuit (postponed)'])('is not confirmed with the title "%s"', (name) => {
		for (const own of [true, false]) expect(said({ name, eventStatus: 'https://schema.org/EventScheduled' }, { own })).toEqual(['The page says something else about this date.']);
	});

	it('follows the rules for every other claim', () => {
		expect(said({ startDate: '2026-12-27' })).toEqual([expect.stringContaining('so near')]);
		expect(said({ startDate: '2026-12-24', endDate: '2026-12-26' })).toEqual([expect.stringContaining('so near')]);
		expect(said({ startDate: '2026-12-24', endDate: '2026-12-25' })).toEqual([]);
		expect(said({ startDate: '2027-06-10', endDate: '2027-08-10' })).toEqual([expect.stringContaining('two weeks')]);
		const sibiu = { location: { address: { addressLocality: 'Sibiu' } } };
		expect(said([{}, sibiu])).toEqual(Array(2).fill('The page names several cities for this date.'));
		expect(said([{}, { ...sibiu, ...by('Soft Relay') }])[0]).toBe('confirmed');
	});

	it.each([
		['another day', '<p>6 February 2027, Cluj-Napoca</p>', 'does not show this date'],
		['another month of the same day', '<p>5 March 2027, Cluj-Napoca</p>', 'does not show this date'],
		['2 May and not 5 February', '<p>2 May, Cluj-Napoca</p>', 'does not show this date'],
		['2 May in numbers', '<p>02.05.2027, Cluj-Napoca</p>', 'does not show this date'],
		['another year', '<p>5 February 2028, Cluj-Napoca</p>', 'does not show this date'],
		['another city', '<p>5 February 2027, Sibiu</p>', 'does not name this city'],
		['a city that sounds like days of the week', '<ul><li>5 February 2027, Satu Mare</li><li>9 February 2027, Cluj-Napoca</li></ul>', 'does not name this city'],
		['another city below the date', '<p>5 February 2027</p><p>Sibiu</p>', 'does not name this city'],
		['other cities in a flat list', '<p>5 February 2027</p><p>Sibiu</p><p>8 February 2027</p><p>Arad</p>', 'does not name this city'],
		['a festival around it', '<p>3 - 6 Feb 2027 Cluj</p>', 'another last day'],
		['a longer concert', '<p>5 - 7 Feb Cluj</p>', 'another last day'],
		['day and month the other way round', '<p>02/05/2027 Cluj</p>', 'more than one way'],
		['a cancelled concert', '<ul><li>5 February 2027 <p>Cluj</p><p>CANCELLED</p></li><li>8 February 2027 <p>Sibiu</p></li></ul>', 'something else'],
	])('is not confirmed when the text has %s', (_what, text, why) => {
		expect(said({}, { text })).toEqual([expect.stringContaining(why)]);
	});

	it.each([
		['the same', '<p>5 February 2027, Cluj-Napoca</p><p>8 February 2027, Sibiu</p>'],
		['another spelling of the city', '<p>Fri 5 Feb, Cluj</p>'],
		['the city below the date', '<p>Friday 5 February 2027, 20:00</p><p>Cluj</p>'],
		['the city below the date in a flat list', '<p>Friday 5 February 2027, 20:00</p><p>Cluj</p><p>8 February 2027</p><p>Arad</p>'],
		['a date that can also be read as this one', '<p>05/02/2027 Cluj</p>'],
		['a month that the app does not know', '<p>5 février 2027 Cluj</p>'],
		['only days until now', '<p>Posted on 26 Dec 2026</p><p>1 Dec 2026 Sibiu</p>'],
		['the cancelled concert of another band', '<ul><li>5 Feb 2027 <p>Quiet Circuit</p><p>Cluj</p></li><li>5 Feb 2027 <p>Soft Relay</p><p>Cluj</p><p>cancelled</p></li></ul>'],
	])('is confirmed when the text has %s', (_what, text) => {
		expect(said({}, { text })).toEqual(['confirmed']);
	});

	it('has the same last day as the text', () => {
		const fields = { endDate: '2027-02-12' };
		expect(said(fields, { text: '<p>5 Feb 2027 Cluj</p>' })).toEqual([expect.stringContaining('another last day')]);
		for (const text of ['<p>5 - 12 Feb 2027 Cluj</p>', '<p>5 - 12 Feb Cluj</p>', '']) expect(said(fields, { text }), text).toEqual(['confirmed']);
	});

	it('leaves each day in doubt that it does not confirm, whatever the city', () => {
		const days = (fields: object | object[], own = true) => read(fields, { own }).doubts.map(({ from, to }) => (from === to ? from : `${from} to ${to}`));
		const off = { eventStatus: 'EventCancelled' };
		const noCity = { location: { name: 'Hall', address: 'Somewhere 5' } };
		for (const fields of [off, { ...off, performer: 'Organization' }, { ...off, ...noCity }]) {
			expect(days(fields)).toEqual(['2027-02-05']);
			expect(days(fields, false)).toEqual(['2027-02-05']);
		}
		expect(days({ ...off, name: 'Soft Relay' }, false)).toEqual([]);
		expect(days({ name: 'CANCELLED: Quiet Circuit' })).toContain('2027-02-05');
		expect(days({ ...off, endDate: '2027-04-05' })).toEqual(['2027-02-05 to 2027-04-05']);
		expect(days({ startDate: '2027-03-05', eventStatus: 'EventRescheduled', previousStartDate: '2027-02-05T20:00' })).toEqual(['2027-02-05']);
		expect(days({ eventStatus: 'EventRescheduled', previousStartDate: '2027-02-05T18:00' })).toEqual([]);
		// Doubts of any other kind, but of a whole tour only the first day.
		expect(days(by('Quiet Circuit Trio'))).toEqual(['2027-02-05']);
		expect(days({ ...by('Quiet Circuit Trio'), endDate: '2027-02-07' })).toEqual(['2027-02-05 to 2027-02-07']);
		expect(days({ endDate: '2027-04-05' })).toEqual(['2027-02-05']);
		expect(days({})).toEqual([]);
		expect(days(noCity)).toEqual([]);
		expect(read(noCity, { text: '<p>5 Feb 2027 Cluj</p>' }).doubts).toEqual([]);
	});

	it('is unconfirmed without a city, whatever the text has', () => {
		const noCity = { location: { name: 'Hall', address: 'Somewhere 5' } };
		const why = 'The page names no city beside this date.';
		expect(read(noCity).coming).toMatchObject([{ date: '2027-02-05', city: '', venue: 'Hall', doubt: why }]);
		expect(said([{}, noCity])).toEqual(['confirmed', why]);
		expect(said(noCity, { text: '<p>8 Feb 2027 Cluj</p>' })).toEqual([expect.stringContaining('does not show this date')]);
		expect(said(noCity, { text: '<p>5 Feb 2027 Cluj</p>' })).toEqual([why]);
		// A cancelled one hides no concert of the text.
		expect(read({ ...noCity, eventStatus: 'EventCancelled' }, { text: '<p>5 Feb 2027 Cluj</p>' }).rest).toHaveLength(1);
	});

	it('is not confirmed by a date with dots when the page has the month first', () => {
		const why = 'The date can be read in more than one way.';
		const text = (day: string, proof = '11.28.2026') => ({ text: `<ul><li>${day} Cluj</li><li>${proof} Arad</li></ul>` });
		for (const day of ['05.02.2027', '02.05.2027', '05/02/2027', '05.02']) expect(said({}, text(day)), day).toEqual([why]);
		expect(said({}, text('05.02.2027', '28.11.2026'))).toEqual(['confirmed']);
		expect(said({}, text('5 Feb 2027'))).toEqual(['confirmed']);
		expect(said({ startDate: '2027-02-15' }, text('15.02.2027'))).toEqual(['confirmed']);
		// 1 December, or 12 January: the text can have a coming date that the data lacks.
		expect(said({}, text('01.12.2027'))).toEqual([expect.stringContaining('does not show this date')]);
		const july = { band: 'Quiet Circuit', own: true, now: Date.UTC(2027, 6, 1), month_first: true };
		const { events, text: all } = extract(`${event({ startDate: '2027-08-06' })}<p>08.05.2027 Cluj</p>`);
		expect(fromEvents(events, all, july).coming[0].doubt).toContain('does not show this date');
		expect(fromEvents(events, all, { ...july, month_first: false }).coming[0].doubt).toBeNull();
	});

	it('gives a true reason', () => {
		expect(said({ performer: 'Organization', name: 'Live at Form Space' })).toEqual(['The page does not say that the band itself plays.']);
		expect(said({ ...by('Organization', 'Soft Relay'), name: 'Live' })).toEqual(['The page names another artist.']);
		const nights = [{}, { startDate: '2027-02-06' }];
		expect(said(nights, { text: '<p>5 & 6 februarie, Cluj</p>' })).toEqual([expect.stringContaining('another last day'), 'The page gives several days there.']);
		for (const day of ['5 & 7 martie', '1 & 2 februarie', '8 - 9 februarie']) expect(said(nights[1], { text: `<p>${day}, Cluj</p>` }), day).toEqual([expect.stringContaining('does not show this date')]);
	});

	it('is not confirmed when other data calls a concert on that day cancelled', () => {
		const sibiu = { location: { address: { addressLocality: 'Sibiu' } } };
		expect(said([{}, { ...sibiu, eventStatus: 'EventCancelled' }])).toEqual([expect.stringContaining('cancelled or moved')]);
		expect(said([{}, { name: 'CANCELLED: Quiet Circuit' }])[0]).toContain('cancelled or moved');
		expect(said([{ endDate: '2027-02-07' }, { startDate: '2027-02-07', eventStatus: 'EventCancelled' }])).toEqual([expect.stringContaining('cancelled or moved')]);
		expect(said([{}, { startDate: '2027-02-06', eventStatus: 'EventCancelled' }])).toEqual(['confirmed']);
	});

	it('hides from Claude only what it says is cancelled', () => {
		const text = '<p>5 Feb 2027 Cluj</p><p>5 Feb 2027 Sibiu</p><p>5 mars 2027 Cluj</p><p>5 - 7 Feb 2027 Cluj</p>';
		const rest = (fields: object, own = true) => read({ eventStatus: 'EventCancelled', ...fields }, { own, text }).rest.map((one) => one.text);
		expect(rest({})).toEqual(['5 Feb 2027 Sibiu', '5 mars 2027 Cluj', '5 - 7 Feb 2027 Cluj']);
		expect(rest(by('Soft Relay'))).toHaveLength(4);
		expect(rest({}, false)).toHaveLength(4);
	});

	it('leaves to Claude what the text has besides', () => {
		const more = (text: string, day = '2026-12-26', monthFirst = false) => namesMore(extract(text).text, ['2027-02-05'], day, monthFirst);
		for (const text of ['<ul><li>5 Feb 2027 Cluj</li><li>1 Dec 2026 Sibiu</li></ul><h2>Tour 2027</h2>', '<p>5 Feb Cluj</p>']) expect(more(text), text).toBe(false);
		for (const text of ['<p>8 Feb 2027 Sibiu</p>', '<p>5 février 2027 Cluj</p>', '<div><h3>February 2027</h3></div><p>8 – Sibiu</p>', '<p>2027年2月8日</p>']) expect(more(text), text).toBe(true);
		// 2 April, or 4 February.
		expect(more('<p>04.02.2027 Sibiu</p>', '2027-03-01')).toBe(false);
		expect(more('<p>04.02.2027 Sibiu</p>', '2027-03-01', true)).toBe(true);
	});
});
