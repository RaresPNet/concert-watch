// Dates as pages write them, in English and Romanian. Whatever is not certain is found all the same and
// marked as not sure: a date that is overlooked could make two concerts look like one.

/** Text without accents, capitals and fancy signs, so that two spellings of the same thing are equal. */
export const fold = (text: string) =>
	(/[\u0080-\uffff]/.test(text)
		? text
				.normalize('NFD')
				.replace(/[\u0300-\u036f\u00ad\u200b-\u200d\ufeff]/g, '')
				.replace(/[\u2010-\u2015\u2212]/g, '-')
				.replace(/[\u2018\u2019]/g, "'")
		: text
	).toLowerCase();

export type Found = {
	/** Null when the page gives none. */
	year: number | null;
	month: number;
	day: number;
	/** The last day of a range, as YYYY-MM-DD. */
	end: string | null;
	/** It has a year, and can be read in one way only. */
	sure: boolean;
	/** Where it stands in the text. */
	at: number;
	to: number;
};

const MONTHS: Record<string, number> = { jan: 1, ian: 1, feb: 2, mar: 3, apr: 4, may: 5, mai: 5, jun: 6, iun: 6, jul: 7, iul: 7, aug: 8, sep: 9, oct: 10, nov: 11, noi: 11, dec: 12 };
const MONTH =
	'(jan(?:uary)?|ian(?:uarie)?|feb(?:ruary|ruarie)?|mar(?:ch|tie|t)?|apr(?:il|ilie)?|may|mai|june?|iun(?:ie)?|july?|iul(?:ie)?|aug(?:ust)?|sept?(?:ember|embrie)?|oct(?:ober|ombrie)?|nov(?:ember)?|noiembrie|dec(?:ember|embrie)?)(?![a-z])';
const DAY = '(\\d{1,2})(?:\\s?(?:st|nd|rd|th)\\b)?';
const TO = '\\s*(?:-|\\bto\\b|\\buntil\\b|\\bpana (?:la|pe)\\b)\\s*';
const YEAR = "(?:[\\s.,'/-]{0,4}(20\\d\\d)(?!\\d))?";
const DATE = new RegExp(
	[
		'(?<![\\d:])(20\\d\\d)([-/.])(\\d\\d?)\\2(\\d\\d?)(?!\\d)',
		`(?<![\\d:])(?:${DAY}${TO})?${DAY}(?: of)?[\\s.,/-]{0,4}${MONTH}${YEAR}`,
		`(?<![a-z])${MONTH}[\\s.,-]{0,3}(?!\\d+:)${DAY}(?!\\d)(?:${TO}(?!\\d+[:.])${DAY}(?!\\d))?${YEAR}`,
		'(?<![\\d:])(?:(\\d{1,2})\\s*-\\s*)?(\\d{1,2})([./-])(\\d{1,2})(?:\\15(20\\d\\d|\\d\\d))?(?!\\d)',
	].join('|'),
	'g',
);
/** What may stand before a date that is spread over lines. */
const LINE_START = /(?:^|\n)\s*(?:(?:mon|tue|wed|thu|fri|sat|sun|lun|mar|mie|joi|vin|sam|dum)[a-z]*[.,]?\s*)?$/;
const JOINT = new RegExp(`^${TO}$`);
/** Longer ranges are whole tours or seasons, not a festival. */
const MAX_DAYS = 14;

export const iso = (year: number, month: number, day: number) =>
	`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** Whether YYYY-MM-DD is a day of the calendar. */
export function isDay(date: string): boolean {
	const [year, month, day] = date.split('-').map(Number);
	return possible(day, month) && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const possible = (day: number, month: number) => month >= 1 && month <= 12 && day >= 1 && day <= 31;

/** Every date in a folded text, in order. A range is one date. */
export function dates(text: string): Found[] {
	const found: Found[] = [];
	for (const match of text.matchAll(DATE)) {
		const [whole, y1, , m1, d1, from2, d2, m2, y2, m3, d3, to3, y3, from4, a4, sign4, b4, y4] = match;
		let year: number | null = Number(y1 ?? y2 ?? y3 ?? 0) || null;
		let month = Number(m1) || MONTHS[(m2 ?? m3)?.slice(0, 3)];
		let day = Number(d1 ?? from2 ?? d2 ?? d3);
		const last = Number((from2 && d2) ?? to3 ?? (from4 && a4) ?? 0);
		let clear = true;
		if (a4) {
			// Two numbers with a dash are a range of anything.
			if (sign4 === '-' && !y4) continue;
			const [a, b] = [Number(a4), Number(b4)];
			year = y4?.length === 4 ? Number(y4) : null;
			// With dots the day always comes first. With other signs that depends on the country.
			const swapped = sign4 !== '.' && !possible(a, b);
			clear = sign4 === '.' || swapped || a === b || !possible(b, a);
			[day, month] = swapped ? [b, a] : [a, b];
			if (from4) day = Number(from4);
		}
		if (!possible(day, month)) continue;
		const at = match.index;
		const to = at + whole.length;
		// On several lines, those lines hold nothing else. Or a hall's number and the next month look like a date.
		const alone = !whole.includes('\n') || (LINE_START.test(text.slice(Math.max(0, at - 20), at)) && /^[\s.,]*?(?:\n|$)/.test(text.slice(to, to + 5)));
		const range = last ? iso(year ?? 0, month, last) : null;
		found.push({ year, month, day, end: range, sure: clear && alone && year !== null && isDay(iso(year, month, day)), at, to });
	}
	return joined(found, text).map((date) => {
		if (!date.end) return date;
		const days = (Date.parse(date.end) - Date.parse(iso(date.year ?? 0, date.month, date.day))) / 86_400_000;
		return { ...date, sure: date.sure && isDay(date.end) && days > 0 && days <= MAX_DAYS };
	});
}

/** Two dates with only a dash between them are one range. The first may leave the year to the second. */
function joined(found: Found[], text: string): Found[] {
	const all: Found[] = [];
	for (const date of found) {
		const first = all.at(-1);
		if (!first || first.end || date.end || !JOINT.test(text.slice(first.to, date.at))) {
			all.push(date);
			continue;
		}
		const year = first.year ?? (date.year && date.year - Number(first.month > date.month));
		all[all.length - 1] = {
			...first,
			year,
			end: iso(date.year ?? 0, date.month, date.day),
			sure: date.sure && (first.sure || first.year === null) && isDay(iso(year ?? 0, first.month, first.day)),
			to: date.to,
		};
	}
	return all;
}
