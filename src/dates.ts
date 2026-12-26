// Dates as pages write them, in English and Romanian. Whatever is not certain is found all the same and
// marked as not sure: a date that is overlooked could make two concerts look like one. So are dates in
// other languages, without saying which month it is.

/** Text without accents, capitals and fancy signs, so that two spellings of the same thing are equal. */
export const fold = (text: string) =>
	(/[\u0080-\uffff]/.test(text)
		? text
				.normalize('NFD')
				.replace(/[\u0300-\u036f\u00ad\u200b-\u200d\ufeff]/g, '')
				.replace(/[\u2010-\u2015\u2212]/g, '-')
				.replace(/[\u2018\u2019\u02bc\u00b4]/g, "'")
		: text
	).toLowerCase();

export type Found = {
	/** Null when the page gives none. */
	year: number | null;
	/** 0 when it is in a language that the app does not know. */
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
const DAY = '(0?[1-9]|[12]\\d|3[01])(?:\\s?(?:st|nd|rd|th)\\b)?';
// Not over the end of a line: a dash can be an empty cell between two rows.
const TO = ' *(?:-|\\bto\\b|\\buntil\\b|\\bpana (?:la|pe)\\b) *';
/** Also "5/6 Feb" and "5 & 6 Feb". These can be one concert or two. */
const DAYS = TO.replace('-', '[-/&+]|\\band\\b|\\bsi\\b');
const TWO_DAYS = /\d(?:st|nd|rd|th)? *(?:[/&+]|and|si) *\d/;
/** 2027 or '27. Not 1930, which can be the time. */
const YEAR = "(?:[\\s.,'/-]{0,4}(20\\d\\d|19[6-9]\\d|(?<=')\\d\\d)(?!\\d))?";
// "Mar" is also Tuesday in Romanian. Then a whole date follows, with a month of its own.
// In "Mar 9" above "Apr 2027" it is the month.
const TUESDAY = `mar(?![ .,]{0,3}\\d+[ .,]*\\n)[\\s.,]{0,3}\\d{1,2}(?:[\\s.]{0,3}${MONTH.replace('(', '(?:')}[\\s.,]{0,3}(?:20|')\\d\\d|([./-])\\d{1,2}\\9\\d\\d)`;
/** Names of months in many languages. A list and not a pattern, because a long pattern takes milliseconds to prepare. */
const MONTH_NAMES = new Set(
	(
		'jan january ian ianuarie januar januari janner janvier janv enero ene gennaio janeiro stycznia ledna feb february februarie februar februari fevrier fev fevr febrero febbraio fevereiro lutego unora ' +
		'mar march martie mart marz maerz mrz mars marzo marco maart mrt marca brezna apr april aprilie avril avr abril abr aprile kwietnia dubna may mai mayo maggio maio mei maja kvetna ' +
		'jun june iun iunie juni juin junio giugno giu junho czerwca cervna jul july iul iulie juli juillet juil julio luglio lug julho lipca cervence aug august augustus aout agosto sierpnia srpna ' +
		'sep sept september septembrie septembre septiembre settembre setembro wrzesnia zari oct october octombrie oktober okt octobre octubre ottobre ott outubro pazdziernika rijna ' +
		'nov november noiembrie novembre noviembre novembro listopad listopadu dec december decembrie dezember dez decembre diciembre dicembre dic dezembro grudnia prosince'
	).split(' '),
);
export const isMonth = (word = '') => MONTH_NAMES.has(word);
const FULL_YEAR = '(20\\d\\d)(?!\\d)';
const DATE = new RegExp(
	[
		'(?<![\\d:])(20\\d\\d)([-/.])(\\d\\d?)\\2(\\d\\d?)(?!\\d)',
		`(?<![\\d:])(?:${DAY}${DAYS})?${DAY}(?: of)?[\\s.,/-]{0,4}${MONTH}${YEAR}`,
		`(?<![a-z])(?!${TUESDAY})${MONTH}[\\s.,-]{0,3}(?!\\d+:)${DAY}(?!\\d)(?:${DAYS}(?!\\d+[:.])${DAY}(?!\\d))?${YEAR}`,
		'(?<![\\d:])(?:(\\d{1,2})\\s*-\\s*)?(\\d{1,2})([./-])(\\d{1,2})(?:\\16(20\\d\\d|\\d\\d))?(?!\\d)',
		// Not understood, only noticed: "5 fevrier", "5 de febrero de 2027", "5. 2. 2027", and any other word before a year.
		`(?<![\\d:])(0?[1-9]|[12]\\d|3[01])(?:[\\s.]{0,3}(?:de |d')?([a-z]{3,12})(?![a-z])(?:[\\s.,'/-]{0,4}(?:del? )?${FULL_YEAR})?| ?[./] ?\\d{1,2} ?[./] ?${FULL_YEAR}|[ .]{1,2}[^\\s\\d.,:;|/()-]{1,12}[ .,'-]{1,3}${FULL_YEAR})`,
	].join('|'),
	'g',
);
/** "7.30pm" is a time. With a space, "5.02 am Markt" is a date, but 7.30 has no month. So has "ora 7.30", and "The Doors" are a band. */
const CLOCK = /^[ap]\.?m(?![a-z])/;
const CLOCK_APART = /^ [ap]\.?m(?![a-z])/;
const CLOCK_WORD = /(?<![a-z])(?:ora|orele|(?<!the )doors(?: open)?(?: at)?|h)[ .:]{0,2}$/;
/** "Str. 1 Decembrie 1918" is an address. */
const STREET = /(?<![a-z])(?:bd|b-dul|blvd|bulevardul|str|strada|piata|calea|aleea|sos|soseaua)[ .]{0,2}$/;
const OLD_DAY = /^\d{1,2} [a-z]+ 19\d\d(?!\d)/;
/** Stands in a text where a line break may not be inside a date. */
export const APART = '\ue000';
/** What may stand before a date that is spread over lines. */
export const LINE_START = /(?:^|[\n\ue000])\s*(?:(?:mon|tue|wed|thu|fri|sat|sun|lun|mar|mie|joi|vin|sam|dum)[a-z]*[.,]?\s*)?$/;
export const LINE_END = /^[\s.,]*?(?:\n|\ue000|$)/;
const JOINT = new RegExp(`^${TO}$`);
/** Longer ranges are whole tours or seasons, not a festival. */
export const MAX_DAYS = 14;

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
		const [whole, y1, , m1, d1, from2, d2, m2, y2, , m3, d3, to3, y3, from4, a4, sign4, b4, y4, d5, word5, ...y5] = match;
		if (word5 && !isMonth(word5) && !y5[0]) continue;
		const at = match.index;
		const to = at + whole.length;
		const before = text.slice(Math.max(0, at - 20), at);
		if (OLD_DAY.test(text.slice(at, at + 20)) && STREET.test(before)) continue;
		if (sign4 === '.' && !y4 && Number(a4) < 25 && b4.length === 2) {
			const after = text.slice(to, to + 5);
			if (CLOCK.test(after) || (Number(b4) > 12 && (CLOCK_APART.test(after) || CLOCK_WORD.test(before)))) continue;
		}
		// "5 Feb 2000" and "5 Feb 2030" can be the time.
		const written = y1 ?? [y2, y3].find((one) => one && !/^20[03]0$/.test(one)) ?? y5.find(Boolean);
		// '27 is 2027, and '99 is over.
		let year = written ? Number(written) + (written.length === 4 ? 0 : Number(written) < 70 ? 2000 : 1900) : null;
		let month = Number(m1) || MONTHS[(m2 ?? m3)?.slice(0, 3)];
		let day = Number(d1 ?? from2 ?? d2 ?? d3);
		const last = Number((from2 && d2) ?? to3 ?? (from4 && a4) ?? 0);
		let clear = true;
		if (a4) {
			// Two numbers with a dash are a range of anything.
			if (sign4 === '-' && !y4) continue;
			const [a, b] = [Number(a4), Number(b4)];
			year = y4?.length === 4 ? Number(y4) : null;
			// With dots the day comes first. With other signs that depends on the country.
			const swapped = !possible(a, b);
			clear = sign4 === '.' ? !swapped : swapped || a === b || !possible(b, a);
			[day, month] = swapped ? [b, a] : [a, b];
			if (from4) day = Number(from4);
		}
		if (d5) [day, month] = [Number(d5), 0];
		else if (!possible(day, month)) continue;
		// On several lines, those lines hold nothing else. Or a hall's number and the next month look like a date.
		const alone = !whole.includes('\n') || (LINE_START.test(before) && LINE_END.test(text.slice(to, to + 5)));
		if (last && TWO_DAYS.test(whole)) clear = false;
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
