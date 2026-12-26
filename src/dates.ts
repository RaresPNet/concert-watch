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
	/** Nothing but the year can be missing: the month is a word, and no other reading is possible. */
	clear: boolean;
	/** The day of the week beside it, from 0 for Sunday, when it certainly belongs to it. */
	week?: number;
	/** The page does not write the year. The day of the week gives it. */
	proven?: boolean;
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

/** The days of the week. Left out are "mar" and "sam", which can also be March and a name. */
const WEEK = new Map(
	['sun sunday dum duminica', 'mon monday lun luni', 'tue tues tuesday marti', 'wed weds wednesday mie miercuri', 'thu thur thurs thursday joi', 'fri friday vin vineri', 'sat saturday sambata'].flatMap(
		(names, day) => names.split(' ').map((name) => [name, day] as const),
	),
);
export const isWeekday = (word: string) => WEEK.has(word);
/** The day of the week of a day, from 0 for Sunday. */
export const weekdayOf = (date: string) => new Date(date).getUTCDay();
/** "Fri 5 - Sun 7 Feb" and "Fri 5 Feb - Sun 7 Feb". Short, because a long pattern takes milliseconds to prepare. */
const TWO_WEEKDAYS = /(?<![a-z])([a-z]+)([ .,]{1,2}(?:([a-z]+)[ .]{1,2})?\d\d?(?:st|nd|rd|th)?(?: ([a-z]+)[ .]?)? ?(?:-|\bto\b|\buntil\b|\bpana (?:la|pe)\b) ?)([a-z]+)([.,]?)(?= (?:[a-z]+[ .]{1,2})?\d)/g;
// The word must stand apart from other words, because it can also be in a name: "Black Sun, 7 Feb" and "7 Feb Sun Hall".
// On another line than the date it must be alone, because there it can be about the doors or the ticket sale.
const WEEKDAY_BEFORE = /(?:(?:^|[\n,;|()•·]| - ) ?([a-z]+)[ .,|•·]{1,4}|(?:^|\n) ?([a-z]+)[.,]?\n)$/;
const WEEKDAY_AFTER = /^(?:[ .,(|•·]{1,4}([a-z]+)\.?(?=$|[\n,;|()•·]| [-|(•·@\d])|[.,]?\n ?([a-z]+)[.,]?(?=$|\n))/;
/** Every number in a text that can be a year, also '27 and the ends of 2026/27 and 05.02.27. */
const ANY_YEAR = /(?<![\d:])(?:19[6-9]|20\d)\d(?!\d)|(?<=')\d\d(?!\d)|(?<=(?:19[6-9]|20\d)\d ?[/-] ?)\d\d(?!\d|:|[./-]\d)|(?<=(?<!\d)\d\d?[./-]\d\d?[./-])\d\d(?!\d)/g;
/** The years in a folded text, and where they stand. */
export const yearsIn = (text: string) =>
	[...text.matchAll(ANY_YEAR)].map(({ 0: written, index }) => ({ year: Number(written) + (written.length === 4 ? 0 : Number(written) < 60 ? 2000 : 1900), index }));
/**
 * Whether a written year can be about an older concert on the same day of the week. A page from late in a year
 * announces the next one, and one from early in a year can still list the one before.
 */
export const mayBeOlder = (written: number, { year, month, day, week }: Found) =>
	[written - 1, written, written + 1].some((other) => other < year! && new Date(Date.UTC(other, month - 1, day)).getUTCDay() === week);

const possible = (day: number, month: number) => month >= 1 && month <= 12 && day >= 1 && day <= 31;

/**
 * Every date in a folded text, in order. A range is one date. With the day on which the page was read, for the
 * text of one concert, the day of the week gives the year that is missing, or a doubt about one that is there.
 */
export const dates = (text: string, today?: string): Found[] => (today ? withWeekdays(datesIn(withoutLastWeekday(text)), text, today) : datesIn(text));

/** The text without the second day of the week in a range, in the same length, so that the places stay right. */
export const withoutLastWeekday = (text: string) =>
	text.replace(TWO_WEEKDAYS, (whole, first: string, day: string, month1: string | undefined, month2: string | undefined, last: string, sign: string) =>
		isWeekday(first) && isWeekday(last) && [month1, month2].every((month) => !month || isMonth(month)) ? first + day + ' '.repeat(last.length + sign.length) : whole,
	);

/** Days from the first to the last of a range. */
const daysOf = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

/** Compares the only date of a folded text with its day of the week. Whatever is not certain changes nothing. */
export function withWeekdays(found: Found[], text: string, today: string): Found[] {
	const thisYear = Number(today.slice(0, 4));
	const named = found.length ? (text.match(/[a-z]+/g) ?? []).filter(isWeekday).map((word) => WEEK.get(word)!) : [];
	if (!named.length || found.some(({ month, day }) => month !== found[0].month || day !== found[0].day)) return found;
	return found.map((date) => {
		const { at, to, month, day, end } = date;
		const before = WEEKDAY_BEFORE.exec(text.slice(Math.max(0, at - 24), at));
		// After a range it can be that of the first or of the last day.
		const after = end ? null : WEEKDAY_AFTER.exec(text.slice(to, to + 24));
		const week = [before, after].map((match) => WEEK.get(match?.[1] ?? match?.[2] ?? '')).find((one) => one !== undefined);
		const last = end ? (text.slice(at, to).match(/[a-z]+/g) ?? []).filter(isWeekday).map((word) => WEEK.get(word)!)[0] : undefined;
		// Any other day of the week in the text can be the right one.
		if (week === undefined || named.some((one) => one !== week && one !== last)) return date;
		const endIn = (year: number) => end && iso(year + Number(Number(end.slice(-5, -3)) < month), Number(end.slice(-5, -3)), Number(end.slice(-2)));
		const fits = (year: number) => {
			// 29 February becomes 1 March in most years.
			const first = new Date(Date.UTC(year, month - 1, day));
			if (first.getUTCDay() !== week || first.getUTCDate() !== day) return false;
			const until = endIn(year);
			const days = until ? daysOf(iso(year, month, day), until) : 1;
			return days > 0 && days <= MAX_DAYS && (!until || (isDay(until) && (last === undefined || weekdayOf(until) === last)));
		};
		if (date.year) return { ...date, week, sure: date.sure && fits(date.year) };
		// From one year to the next the day of the week moves by one or two, so never both fit.
		const year = date.clear && [thisYear, thisYear + 1].find(fits);
		if (!year) return { ...date, week };
		const whole = { ...date, week, year, end: endIn(year), sure: true, proven: true };
		// A heading above can be out of date, and 2000 and 2030 can be the time, but not when that year fits too.
		const isTime = (other: number) => (other === 2000 || other === 2030) && weekdayOf(iso(other, month, day)) !== week;
		const isHarmless = (other: number, place: number) => isTime(other) || (place < text.lastIndexOf('\n', at) && !mayBeOlder(other, whole));
		return yearsIn(text).every((other) => other.year === year || isHarmless(other.year, other.index)) ? whole : { ...date, week };
	});
}

function datesIn(text: string): Found[] {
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
		found.push({ year, month, day, end: range, sure: clear && alone && year !== null && isDay(iso(year, month, day)), clear: clear && alone && !a4 && !d5, at, to });
	}
	return joined(found, text).map((date) => {
		if (!date.end) return date;
		const days = daysOf(iso(date.year ?? 0, date.month, date.day), date.end);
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
			clear: first.clear && date.clear,
			to: date.to,
		};
	}
	return all;
}
