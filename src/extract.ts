// What a page says about concerts: its event data, and its text in paragraphs. Each date is in a paragraph
// with only what the page's structure ties to it, so that a city can never slip to the next concert.

import { publicUrl } from './web';
import { APART, dates, fold, isDay, isMonth, iso, isWeekday, LINE_END, LINE_START, MAX_DAYS, mayBeOlder, withoutLastWeekday, withWeekdays, yearsIn, type Found } from './dates';

/** One concert in a page's event data (JSON-LD), of any artist. */
export type EventData = {
	date: string;
	end: string | null;
	/** The day that it was moved from. */
	previous: string | null;
	/** Empty when the data names none. */
	city: string;
	venue: string | null;
	/** The title of the event. */
	name: string;
	/** Who plays, as far as the page says. */
	artists: string[];
	/** Cancelled, or postponed without a new date. */
	off: boolean;
	/** Why the date is uncertain. */
	doubt: string | null;
	passage: string;
};

/** The paragraphs of a page, with their dates and the places of these in the paragraph. */
export type Paragraph = { text: string; dates: Found[] };

const ENTITIES: Record<string, string> = {
	amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', middot: '·', bull: '•',
	copy: '©', reg: '®', trade: '™', hellip: '…', euro: '€', pound: '£', laquo: '«', raquo: '»',
	acirc: 'â', icirc: 'î', abreve: 'ă', Acirc: 'Â', Icirc: 'Î', eacute: 'é', egrave: 'è', ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß', Ouml: 'Ö', Uuml: 'Ü', Auml: 'Ä',
	aacute: 'á', oacute: 'ó', uacute: 'ú', iacute: 'í', atilde: 'ã', ntilde: 'ñ', ccedil: 'ç', otilde: 'õ', ecirc: 'ê', ocirc: 'ô', agrave: 'à', aring: 'å', oslash: 'ø', aelig: 'æ',
	Aacute: 'Á', Oacute: 'Ó', Uacute: 'Ú', Iacute: 'Í', Atilde: 'Ã', Ntilde: 'Ñ', Ccedil: 'Ç', Otilde: 'Õ', Ecirc: 'Ê', Ocirc: 'Ô', Agrave: 'À', Aring: 'Å', Oslash: 'Ø', AElig: 'Æ', Eacute: 'É', Egrave: 'È',
};
const decode = (text: string) =>
	text.includes('&')
		? text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (whole, decimal, hex, name) => {
				const code = decimal ? Number(decimal) : parseInt(hex, 16);
				return name ? (ENTITIES[name] ?? whole) : code <= 0x10ffff ? String.fromCodePoint(code) : whole;
			})
		: text;

/** What each element means for the text. Looked up once for each tag, because a page can have tens of thousands. */
type Tag = {
	name: string;
	/** Does not start a line. */
	inline?: boolean;
	/** Has no content and no end tag. */
	empty?: boolean;
	/** Nobody reads its content on the page. */
	unread?: boolean;
	/** Its end tag may be missing. */
	optional?: boolean;
	/** Open elements that end where this one starts, up to the list or table around it. */
	ends?: string[];
	list?: boolean;
};
const TAGS = new Map<string, Tag>();
for (const [key, names] of [
	['inline', 'a abbr b bdi bdo big cite code data del em font i img ins label mark q s small span strike strong sub sup time tt u var wbr'],
	['empty', 'area base br col embed hr img input link meta param source track wbr'],
	['unread', 'script style noscript template svg title iframe textarea select'],
	['optional', 'p li dt dd td th tr thead tbody tfoot html body head colgroup'],
	['list', 'ul ol dl table menu'],
] as const) {
	for (const name of names.split(' ')) TAGS.set(name, { ...TAGS.get(name), name, [key]: true });
}
for (const [names, ends] of [['li', 'li'], ['dt dd', 'dt dd'], ['td th', 'td th'], ['tr', 'td th tr'], ['tbody tfoot', 'td th tr thead tbody']]) {
	for (const name of names.split(' ')) TAGS.get(name)!.ends = ends.split(' ');
}

/**
 * A piece of text. `gap` says how strongly the page separates it from the piece before: the depth of the
 * smallest element that holds both, and a little less after line breaks. `line` is whether it starts one.
 * One that starts a heading has its `rank`, from 1 for h1, and the `depth` of the element around the heading.
 */
type Piece = { text: string; gap: number; line: boolean; rank?: number; depth?: number };

/** Whether a character can be part of a tag's name. Numbers, because a page can have a hundred thousand tags. */
const isNamed = (code: number) => (code > 96 && code < 123) || (code > 47 && code < 58) || (code > 64 && code < 91) || code === 45;

/** A link with what its tag says, the first piece of its text and the first piece after it. `alt` is that of its first image with one. */
type Link = { href: string; attributes: string; from: number; to: number; alt?: string };
/** What only Claude gets of a page: its title, its links, and the address that they start from when the page names one. */
type Extras = { title?: string; links: Link[]; base?: string };
/** One attribute of a tag. All of them are read in order, because the value of one can look like another. */
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*)))?/g;
function attribute(name: string, attributes: string): string | undefined {
	for (const [, found, double, single, bare] of attributes.matchAll(ATTRIBUTE)) {
		if (found.toLowerCase() !== name) continue;
		const value = double ?? single ?? bare;
		return value === undefined ? undefined : decode(value);
	}
}

/** Splits a page into its pieces of text and its event data. `broken` is when tags do not match. With `extras`, they are added to it. */
function scan(html: string, extras?: Extras): { pieces: Piece[]; data: string[]; broken: boolean } {
	let link: Link | undefined;
	const pieces: Piece[] = [];
	const data: string[] = [];
	const open: Tag[] = [];
	let broken = false;
	let lower: string | undefined;
	let gap = 0;
	let line = true;
	let breaks = 0;
	let heading: { rank: number; depth: number } | undefined;
	let at = 0;
	const cut = (length: number) => {
		open.length = length;
		if (length < gap) gap = length;
	};
	while (at < html.length) {
		let next = html.indexOf('<', at);
		if (next < 0) next = html.length;
		// Most of a page's markup has only space between two tags.
		while (at < next && html.charCodeAt(at) <= 32) at++;
		const text = at < next && decode(html.slice(at, next)).replace(/\s+/g, ' ').trim();
		if (text) {
			pieces.push({ text, gap, line, ...heading });
			heading = undefined;
			gap = open.length;
			line = false;
			breaks = 0;
		}
		if (html.startsWith('<!--', next)) {
			const end = html.indexOf('-->', next + 4);
			at = end < 0 ? html.length : end + 3;
			continue;
		}
		const closing = html[next + 1] === '/';
		let end = next + (closing ? 2 : 1);
		const start = end;
		while (isNamed(html.charCodeAt(end))) end++;
		const written = html.slice(start, end);
		const tag = TAGS.get(written) ?? TAGS.get(written.toLowerCase()) ?? { name: written.toLowerCase() };
		const { name } = tag;
		// A sign in the text, not a tag.
		if (!name && !closing && html[start] !== '!' && html[start] !== '?') {
			at = next + 1;
			continue;
		}
		const attributes = end;
		for (; end < html.length; end++) {
			const sign = html.charCodeAt(end);
			if (sign === 62) break;
			// A ">" inside quotes does not end the tag.
			if ((sign === 34 || sign === 39) && html.charCodeAt(end - 1) === 61) {
				const quoted = html.indexOf(html[end], end + 1);
				end = quoted < 0 ? html.length : quoted;
			}
		}
		at = end + 1;
		if (!name) continue;
		if (!tag.inline) line = true;
		if (extras && !closing && name === 'base') extras.base ??= attribute('href', html.slice(attributes, end));
		if (link && !closing && name === 'img') link.alt ||= attribute('alt', html.slice(attributes, end));
		// A link also ends where the next one starts.
		if (link && name === 'a') {
			link.to = pieces.length;
			link = undefined;
		}
		if (name === 'br' || name === 'hr') {
			breaks = name === 'hr' ? 2 : Math.min(breaks + 1, 2);
			gap = Math.min(gap, open.length - breaks / 4);
		} else if (closing) {
			if (/^h[1-6]$/.test(name)) heading = undefined;
			let index = open.length - 1;
			while (index >= 0 && open[index].name !== name) index--;
			if (index < 0) broken ||= !tag.optional;
			else {
				for (let inner = index + 1; inner < open.length; inner++) broken ||= !open[inner].optional;
				cut(index);
			}
		} else if (tag.unread) {
			if (html[end - 1] === '/' && name === 'svg') continue;
			let stop = html.indexOf(`</${name}`, at);
			if (stop < 0) stop = (lower ??= html.toLowerCase()).indexOf(`</${name}`, at);
			if (stop < 0) stop = html.length;
			if (name === 'script' && /application\/ld\+json/i.test(html.slice(attributes, end))) data.push(html.slice(at, stop));
			// Not that of an icon, which is inside its svg and so was skipped with it.
			if (extras && name === 'title') extras.title ??= decode(html.slice(at, stop));
			at = html.indexOf('>', stop) + 1 || html.length;
		} else if (!tag.empty) {
			if (extras && name === 'a') {
				const said = html.slice(attributes, end);
				const href = attribute('href', said);
				if (href !== undefined) extras.links.push((link = { href, attributes: said, from: pieces.length, to: pieces.length }));
			}
			if (tag.ends) {
				let first = open.length;
				for (let index = open.length - 1; index >= 0 && !open[index].list; index--) if (tag.ends.includes(open[index].name)) first = index;
				cut(first);
			} else if (!tag.inline && open.at(-1)?.name === 'p') cut(open.length - 1);
			if (/^h[1-6]$/.test(name)) heading = { rank: Number(name[1]), depth: open.length };
			open.push(tag);
		}
	}
	if (link) link.to = pieces.length;
	return { pieces, data, broken: broken || open.some((left) => !left.optional) };
}

/** A page with less text than this, in characters, may not have loaded all of it: a script may fill it. */
export const MIN_TEXT = 200;
const MAX_READABLE = 50_000;
const MAX_LINKS = 200;
const MAX_NAME = 200;
/** A title or the name of a link, on one line. */
const oneLine = (text: string) => {
	const line = text.replace(/\s+/g, ' ').trim();
	return line.length > MAX_NAME ? `${line.slice(0, MAX_NAME - 1)}…` : line;
};

/**
 * The title, the text and the public links of a page at `address`, as Claude gets them. `note` says what was cut,
 * also when the HTML already was: then `cut` is true.
 */
export function readable(html: string, address: string, cut: boolean): { title: string; text: string; links: { text: string; url: string }[]; note?: string } {
	const extras: Extras = { links: [] };
	const { pieces } = scan(html, extras);
	const joined = (from: number, to: number) => pieces.slice(from, to).map((piece, index) => (index ? (piece.line ? '\n' : ' ') : '') + piece.text).join('');
	const base = extras.base !== undefined && URL.canParse(extras.base, address) ? new URL(extras.base, address).href : address;
	const page = publicUrl(address);
	const links = new Map<string, string>();
	const notes = cut ? ['The page is longer than the app reads: text and links from its end may be missing.'] : [];
	const text = joined(0, pieces.length);
	if (text.length > MAX_READABLE) notes.push('The text is cut: the page has more.');
	for (const { href, attributes, from, to, alt } of extras.links) {
		const url = URL.canParse(href, base) ? publicUrl(new URL(href, base).href) : null;
		// A link to a place on the same page is no other page.
		// A later link to the same page only counts when the first had no name, such as one around an image.
		if (!url || url === page || links.get(url)) continue;
		if (links.size === MAX_LINKS && !links.has(url)) {
			notes.push('The links are cut: the page has more.');
			break;
		}
		links.set(url, oneLine(joined(from, to) || alt || attribute('aria-label', attributes) || attribute('title', attributes) || ''));
	}
	return {
		title: oneLine(extras.title ?? ''),
		text: text.slice(0, MAX_READABLE),
		links: [...links].map(([url, text]) => ({ text, url })),
		...(notes.length && { note: notes.join(' ') }),
	};
}

/** The most pieces of text beside a date, and beside the only date of a page. */
const MAX_PIECES = 15;
const MAX_PIECES_ALONE = 6;

/**
 * The pieces of a date, its day, and how many words stand before it in the first of them. `apart` is the
 * gap of the heading that divides it from the date before.
 */
type Span = { from: number; to: number; end: number; day: string; words: number; apart?: number };

/**
 * Lets headings divide what stands beside each other in one element. Gives the gap before each piece, which
 * is lower at those headings, and marks the dates that they divide. A date can also stand above the heading of
 * its concert, and then each heading would get the date of the next concert. So headings divide only when
 * nothing stands before the first one with a date, when none after it lacks a date, and when the dates have the
 * same place under each and are in order. That last rule is for a page that ends with the day of its last change.
 */
function divide(pieces: Piece[], spans: Span[]): number[] {
	const gaps = pieces.map((piece) => piece.gap);
	const ranks = new Set(pieces.map((piece) => piece.rank));
	const dated: Span[][] = [];
	for (const span of spans) (dated[span.from] ??= []).push(span);
	for (let rank = 1; rank <= 6; rank++) {
		for (let first = 0, end; ranks.has(rank) && first < pieces.length; first = end) {
			end = first + 1;
			const { depth } = pieces[first];
			if (pieces[first].rank !== rank || depth === undefined) continue;
			const inside = (index: number) => index < pieces.length && Math.ceil(pieces[index].gap) >= depth;
			const rankAt = (index: number) => (pieces[index].depth === depth ? pieces[index].rank! : Infinity);
			const heads = [first];
			for (; inside(end) && rankAt(end) >= rank; end++) if (rankAt(end) === rank) heads.push(end);

			const parts = heads.map((head, index) => {
				const stop = heads[index + 1] ?? end;
				const found = dated.slice(head, stop).flat();
				const place = found[0]?.to < stop && `${found[0].from - head} ${found[0].words}`;
				return { head, stop, first: found[0], dates: found.length, place };
			});
			parts.splice(0, parts.findIndex((part) => part.dates));
			if (!parts[0].dates || parts.some(({ place }) => !place || place !== parts[0].place)) continue;
			const days = parts.map((part) => part.first.day);
			const sorted = days.toSorted();
			if (`${sorted}` !== `${days}` && `${sorted.reverse()}` !== `${days}`) continue;
			// Only a heading may stand before the first one.
			const start = parts[0].head;
			if (start > 0 && inside(start) && rankAt(start - 1) > rank) continue;

			const gap = depth - 0.9 + rank / 20;
			const lower = (index: number) => (gaps[index] = Math.min(gaps[index], gap));
			for (const { head } of parts) lower(head);
			// A higher heading ends the last one, unless it directly follows the date and can be its title.
			if (inside(end) && parts.at(-1)!.first.to + 1 < end) lower(end);
			for (const { first: date } of parts.slice(1)) date.apart = Math.min(date.apart ?? gap, gap);
			// More lines under the last heading than under any other can be about something else, such as an office.
			const last = parts.pop()!;
			const lines = ({ head, stop }: { head: number; stop: number }) => pieces.slice(head, stop).filter((piece) => piece.line).length;
			if (parts.length && last.dates === 1 && parts.every((part) => part.dates === 1 && lines(part) < lines(last))) {
				for (let index = last.head + 1; index < last.stop; index++) if (pieces[index].line) lower(index);
			}
		}
	}
	return gaps;
}

/** Pieces looked at on each side of a date that is spread over lines. */
const MAX_BESIDE = 12;
const WEEKDAY = /^(?:mon|tue|wed|thu|fri|sat|sun|lun|mar|mie|joi|vin|sam|dum)/;

/**
 * Whether a folded piece is only a day, a month or a year, and so part of a date or a heading over days.
 * A day of the week alone is no part that a date could lack.
 */
function isPartOfDate(text: string): boolean {
	const parts = text.match(/[a-z]+|\d+/g) ?? [];
	if (!parts.length || parts.length > 6 || (parts.length === 1 && isWeekday(parts[0])) || /^\W*\d{1,2}[:.]\d\d\W*$/.test(text)) return false;
	return parts.every((part) => /^(?:\d\d?|20\d\d)$/.test(part) || isMonth(part) || WEEKDAY.test(part));
}

/** A date with its first and last piece. */
type Placed = Found & { from: number; last: number };

/**
 * Finds the dates of a page. A date can be spread over lines, but a year or a month below a list is the heading
 * of the next one, and no part of the last date above it. So the page may not separate the parts of a date more
 * strongly than it separates them from anything else, and nothing as near may be a part of another date.
 * Otherwise the day stays without a year, and `apart` has the piece where the other part starts.
 */
function findDates(pieces: Piece[], broken: boolean): { found: Placed[]; text: string; starts: number[]; apart: Set<number> } {
	const folded = pieces.map((piece) => fold(piece.text));
	const apart = new Set<number>();
	const lost: { day: Placed; end: number }[] = [];
	// A heading is further from what stands before it than a paragraph is.
	const gapAt = (index: number) => {
		const one = pieces[index];
		return !one ? -1 : one.rank ? Math.min(one.gap, one.depth! - 0.9 + one.rank / 20) : one.gap;
	};
	const starts: number[] = [];
	let length = 0;
	for (const one of folded) {
		starts.push(length);
		length += one.length + 1;
	}
	const splitOf = ({ at, to }: Found, text: string, from: number, last: number): number => {
		let split = 0;
		for (let index = from + 1; index <= last; index++) if (pieces[index].line && (!split || gapAt(index) < gapAt(split))) split = index;
		if (!split || broken || !LINE_START.test(text.slice(Math.max(0, at - 20), at)) || !LINE_END.test(text.slice(to, to + 5))) return split;
		const gap = gapAt(split);
		if ((from && gapAt(from) > gap) || gapAt(last + 1) > gap) return split;
		for (let step = 1, index = from; index > 0 && gapAt(index) >= gap; step++) if (isPartOfDate(folded[--index]) || step > MAX_BESIDE) return split;
		for (let step = 1, index = last + 1; gapAt(index) >= gap; step++, index++) if (isPartOfDate(folded[index]) || step > MAX_BESIDE) return split;
		return 0;
	};
	for (let round = 0; ; round++) {
		let text = '';
		for (let index = 0; index < folded.length; index++) {
			if (index) text += apart.has(index) ? APART : pieces[index].line ? '\n' : ' ';
			text += folded[index];
		}
		let piece = 0;
		const pieceAt = (offset: number) => {
			while (piece + 1 < starts.length && starts[piece + 1] <= offset) piece++;
			return piece;
		};
		const size = apart.size;
		const found = dates(text).map((date) => {
			const from = pieceAt(date.at);
			const last = pieceAt(date.to - 1);
			const split = from < last && splitOf(date, text, from, last);
			if (!split) return { ...date, from, last };
			apart.add(split);
			const day = { ...date, year: null, end: null, sure: false, clear: false, to: starts[split] - 1, from, last: split - 1 };
			lost.push({ day, end: date.to });
			return day;
		});
		if (apart.size > size && round < 4) continue;
		// A day whose month was apart is no date any more, but it still stands for one, unless a date begins with that month.
		const days = lost.filter(({ day, end }) => !found.some((date) => date.to > day.at && date.at < end)).map(({ day }) => day);
		return { found: [...found, ...days].sort((a, b) => a.at - b.at), text, starts, apart };
	}
}

/** Joins the pieces to paragraphs: one for each date, and one for each line without a date. */
function paragraphs(pieces: Piece[], broken: boolean): Paragraph[] {
	const { found, text, starts, apart } = findDates(pieces, broken);
	// The pieces of each date. One that is there twice in a row, with no word between, is one date.
	const spans: Span[] = [];
	let before: Found | undefined;
	const byPiece: Found[][] = [];
	for (const date of found) {
		const { from, last: to } = date;
		(byPiece[from] ??= []).push(date);
		const last = spans.at(-1);
		if (last && before && same(before, date) && !/[a-z]/.test(text.slice(last.end, date.at))) Object.assign(last, { to, end: date.to });
		else spans.push({ from, to, end: date.to, day: iso(date.year ?? 0, date.month, date.day), words: text.slice(starts[from], date.at).match(/[a-z]+/g)?.length ?? 0 });
		before = date;
	}

	const gaps = spans.length > 1 ? divide(pieces, spans) : pieces.map((one) => one.gap);

	const cuts = pieces.map((one) => one.line);
	const edges = [...apart];
	const weakest = (from: number, to: number) => {
		let gap = Infinity;
		for (let index = from; index <= to; index++) gap = Math.min(gap, pieces[index].gap);
		return gap;
	};
	for (const [index, { from, to }] of spans.entries()) {
		const previous = spans[index - 1];
		const next = spans[index + 1];
		// What belongs to a date is closer to it than the dates beside it are. Of the only date of a
		// page, just the smallest element that holds more than the date.
		const limit = Math.max(
			previous ? Math.min(weakest(previous.to + 1, from), spans[index].apart ?? Infinity) : -Infinity,
			next ? Math.min(weakest(to + 1, next.from), next.apart ?? Infinity) : -Infinity,
			spans.length > 1 ? -Infinity : Math.max(from ? pieces[from].gap : 0, pieces[to + 1]?.gap ?? 0) - 0.1,
		);
		// Where tags do not match, the structure says nothing, and only one line belongs together.
		const near = (at: number) => gaps[at] > limit && !(broken && pieces[at].line);
		let first = from;
		let last = to;
		while (first > 0 && near(first)) first--;
		while (last + 1 < pieces.length && near(last + 1)) last++;
		// An article around a date is not a concert. Then only the line of the date belongs to it.
		if (last - first > (spans.length > 1 ? MAX_PIECES : MAX_PIECES_ALONE)) {
			[first, last] = [from, to];
			while (first > 0 && !pieces[first].line) first--;
			while (last + 1 < pieces.length && !pieces[last + 1].line) last++;
			if (previous && first <= previous.to) first = from;
			if (next && last >= next.from) last = to;
		}
		for (let inside = first + 1; inside <= last; inside++) cuts[inside] = false;
		edges.push(first, last + 1);
	}
	for (const edge of edges) cuts[edge] = true;

	const all: Paragraph[] = [];
	let start = 0;
	for (const [index, { text: part, line }] of pieces.entries()) {
		if (!index || cuts[index]) {
			all.push({ text: part, dates: [] });
			start = starts[index];
		}
		else all[all.length - 1].text += (line ? '\n' : ' ') + part;
		if (byPiece[index]) all[all.length - 1].dates.push(...byPiece[index].map((date) => ({ ...date, at: date.at - start, to: date.to - start })));
	}
	return all;
}

const same = (a: Found, b: Found) => a.month === b.month && a.day === b.day && (a.year === b.year || !a.year || !b.year);

/** Gives the dates of a paragraph the year that their day of the week proves. */
function withYears(one: Paragraph, today: string): Paragraph {
	if (one.dates.every((date) => date.year)) return one;
	const text = fold(one.text);
	// "Fri 5 - Sun 7 Feb" is one date only without the second day of the week.
	return { ...one, dates: withoutLastWeekday(text) === text ? withWeekdays(one.dates, text, today) : dates(text, today) };
}

/** With the day on which the page is read, dates without a year get the one that their day of the week proves. */
export function extract(html: string, today?: string): { events: EventData[]; text: Paragraph[] } {
	const { pieces, data, broken } = scan(html);
	const events: EventData[] = [];
	for (const block of data) {
		try {
			walk(JSON.parse(block), null, events);
		} catch {
			// Not JSON, or nested without end. The text of the page is still there.
		}
	}
	const text = paragraphs(pieces, broken);
	return { events, text: today ? text.map((one) => withYears(one, today)) : text };
}

/** Days that the text cannot clear, and why. */
export type Doubt = { from: string; to: string; why: string };

/**
 * Doubts about years that only the day of the week gives. After 5, 6 or 11 years a date has the same one again.
 * So in a list of old concerts under "2021", or in an old post, the dates can look like coming ones.
 */
export function yearDoubts(all: Paragraph[]): Doubt[] {
	if (!all.some((one) => one.dates.some((date) => date.proven))) return [];
	const named = all.map(({ text, dates: found }) => {
		// Most paragraphs have no year.
		if (!/(?:19|20)\d\d|[^\w\s:]\d\d/.test(text)) return { years: [], bare: false };
		const folded = fold(text);
		// Beside a date, 2000 is the time.
		const years = yearsIn(folded).flatMap(({ year }) => (year === 2000 && found.length ? [] : year));
		// "© 2010-2026" is about now.
		if (COPYRIGHT.test(folded)) return { years: years.length ? [Math.max(...years)] : [], bare: true };
		return { years, bare: (folded.match(/[a-z]+/g) ?? []).length <= 3 };
	});
	const above = yearsBeside(all, named, 1);
	const below = yearsBeside(all, named, -1);
	return all.flatMap(({ dates: found }, index) =>
		found.flatMap((date) => {
			const own = named[index].years;
			if (!date.proven || own.includes(date.year!)) return [];
			// Below a list that is known to be new, a heading or a copyright line is about something else.
			const before = [...own, ...above[index].near, ...above[index].bare];
			const isNew = before.some((year) => year === date.year || year + 1 === date.year);
			const others = [...above[index].near, ...above[index].bare, ...below[index].near, ...(isNew ? [] : below[index].bare)];
			if (!others.some((year) => mayBeOlder(year, date))) return [];
			const from = iso(date.year!, date.month, date.day);
			return [{ from, to: date.end ?? from, why: 'An older year on the page can be the year of this date.' }];
		}),
	);
}

/**
 * The years on one side of each paragraph: `bare` from the nearest heading or copyright line, and `near` from
 * all that stands between. Below, a paragraph with a full date is the last that counts, such as the day of a post.
 */
function yearsBeside(all: Paragraph[], named: { years: number[]; bare: boolean }[], step: 1 | -1): { near: number[]; bare: number[] }[] {
	const beside: { near: number[]; bare: number[] }[] = [];
	let near: number[] = [];
	let bare: number[] = [];
	for (let index = step > 0 ? 0 : all.length - 1; index in all; index += step) {
		beside[index] = { near, bare };
		const { years, bare: isBare } = named[index];
		const { dates: found } = all[index];
		if (!years.length) continue;
		if (!found.length && isBare) [near, bare] = [[], years];
		else if (step < 0 && found.some((date) => date.year && !date.proven)) [near, bare] = [years, []];
		else near = [...new Set([...near, ...years])];
	}
	return beside;
}

/** A day that cannot be a month, after a number that can: 02.13.2027, 02.13-14.2027, 02.13-03.05.2027 and 02.13.27. */
const MONTH_FIRST = new RegExp(
	'(?<!\\d)(?:0?[1-9]|1[0-2])(?: ?[./] ?(?:\\d\\d?\\s*[-/&+]\\s*)?DAY ?[./] ?20\\d\\d(?!\\d)|([./])DAY(?:\\s*[-/]\\s*\\d\\d?\\1\\d\\d?\\1(?:20)\\d\\d(?!\\d)|\\1(?:1[3-9]|[2-9]\\d)(?!\\d|\\1\\d)))'.replaceAll(
		'DAY',
		'(?:1[3-9]|2\\d|3[01])',
	),
);
/**
 * Whether a page writes the month before the day: 02.13.2027 shows it, and then 03.04.2027 can be 4 March too.
 * Asks for all paragraphs of the page, because often only a date that is over shows it.
 */
export const hasMonthFirst = (all: Pick<Paragraph, 'text'>[]) => all.some(({ text }) => /\d/.test(text) && MONTH_FIRST.test(fold(text)));

/** Paragraphs kept before the first date and after the last. */
const BEFORE = 10;
const AFTER = 20;
/** Paragraphs kept around each date when that is still too long. */
const AROUND = 3;
const MAX_TEXT = 30_000;
/** A year, and what makes it the year of a copyright line. */
const YEARS = /(?<!\d)20\d\d(?!\d)/g;
const COPYRIGHT = /©|&copy|\(c\)|copyright|rights reserved|drepturi/;
const DAY_ALONE = /(?:^|\n)\W*\d{1,2}(?![\d:.])/;

/** Whether a line can be the heading of a list with only days, such as "February" or "Shows in February". */
function hasMonth(line: string): boolean {
	const names = line.match(/[a-z]+/g) ?? [];
	return isMonth(names[0]) || isMonth(names.at(-1));
}

/** Whether a folded text, without the dates that the app can read, may still hold a coming one. */
const mayHold = (text: string, today: string) =>
	text.split('\n').some((line) => {
		if (!COPYRIGHT.test(line) && line.match(YEARS)?.some((year) => year >= today.slice(0, 4))) return true;
		return hasMonth(line) || [...line.matchAll(/([a-z]+)[ .,]{1,3}\d/g)].some(([, name]) => isMonth(name));
	});

/** Whether a date is certainly over. Of one that can be read in two ways, only the year is certain. */
function over({ year, month, day, end, sure }: Found, today: string, monthFirst: boolean): boolean {
	if (!year) return false;
	if (sure && !(monthFirst && day <= 12)) return (end ?? iso(year, month, day)) < today;
	return Math.max(year, Number(end?.slice(0, 4) ?? 0)) < Number(today.slice(0, 4));
}

/** What a paragraph is worth: `keep` when not all of it is over, `date` when it can hold a coming date. */
function worth({ text, dates: found }: Paragraph, today: string, monthFirst: boolean): { keep: boolean; date: boolean } {
	if (found.some((date) => !over(date, today, monthFirst))) return { keep: true, date: true };
	// Most lines of a page have no number, and only a short one can be a heading with a month.
	if (!found.length && !/\d/.test(text)) return { keep: true, date: text.length <= 40 && fold(text).split('\n').some(hasMonth) };
	let rest = fold(text);
	// From the last to the first, so that the places stay right.
	if (found.length) for (const date of dates(rest).reverse()) rest = `${rest.slice(0, date.at)}x${rest.slice(date.to)}`;
	const date = mayHold(rest, today) || (found.length > 0 && DAY_ALONE.test(rest));
	return { keep: date || !found.length, date };
}

/** The part of a page about concerts from today on. Empty when it shows no date. */
export function textToRead(all: Paragraph[], today: string, monthFirst = hasMonthFirst(all)): string {
	const left: Paragraph[] = [];
	const dated: number[] = [];
	for (const one of all) {
		const { keep, date } = worth(one, today, monthFirst);
		if (date) dated.push(left.length);
		if (keep) left.push(one);
	}
	if (!dated.length) return '';
	let kept = left.slice(Math.max(0, dated[0] - BEFORE), dated.at(-1)! + AFTER + 1);
	const length = kept.reduce((sum, one) => sum + one.text.length + 2, 0);
	if (length > MAX_TEXT) {
		const near = new Set(dated.flatMap((index) => Array.from({ length: 2 * AROUND + 1 }, (_, step) => index - AROUND + step)));
		kept = left.filter((_, index) => near.has(index));
	}
	let text = '';
	for (const one of kept) {
		if (text.length + one.text.length + 2 > MAX_TEXT) break;
		text += (text && '\n\n') + one.text;
	}
	return text;
}

/**
 * Whether the text shows a day that can be a coming one. A year or a month alone, as in "Live dates 2027", is
 * none, but "5 Cluj" below the heading "February 2027" is.
 */
export function showsDay(all: Paragraph[], today: string, monthFirst: boolean): boolean {
	let month = false;
	return all.some(({ text, dates: found }) => {
		if (found.length) return found.some((date) => !over(date, today, monthFirst));
		if (month && DAY_ALONE.test(text)) return true;
		if (text.length > 40) return false;
		const old = text.match(YEARS)?.every((year) => year < today.slice(0, 4));
		month ||= !old && fold(text).split('\n').some(hasMonth);
		return false;
	});
}

/** Whether a date on a page is this day, as far as the page says. */
export const isOn = ({ year, month, day }: Found, date: string) => iso(year ?? Number(date.slice(0, 4)), month, day) === date;

/** Whether the text can hold a coming date that is not among these days. */
export const namesMore = (all: Paragraph[], days: string[], today: string, monthFirst: boolean) =>
	all.some((one) => {
		const coming = one.dates.filter((date) => !over(date, today, monthFirst));
		if (coming.length) return coming.some((date) => !days.some((day) => isOn(date, day)));
		// A year alone, as in "Tour 2027", is no date.
		return worth(one, today, monthFirst).date && (/\d/.test(one.text.replace(YEARS, '')) || fold(one.text).split('\n').some(hasMonth));
	});

/** Words of a notice that takes concerts back, also when no date stands beside it. */
const CALLED_OFF = /\b(?:cancel|postpon|reschedul|abgesagt|verschoben|anulat|amanat)/;

/** Whether a folded paragraph has no word beside its dates, so that its city or venue stands elsewhere. */
function isBare(text: string, found: Found[]): boolean {
	let rest = text;
	for (const { at, to } of [...found].reverse()) rest = `${rest.slice(0, at)} ${rest.slice(to)}`;
	return (rest.match(/[a-z]+/g) ?? []).every(isWeekday);
}

/**
 * The paragraphs of a saved text that are about concerts still to come, to compare two readings of a page.
 * `dated` is whether one has a date itself. A date without a year is taken as the next one after `since`,
 * so that it too can be over. Beside a date that stands alone, all up to the dates around it counts.
 */
export function concertPart(text: string, since: string, today: string, monthFirst: boolean): { text: string; dated: boolean }[] {
	let month = false;
	const parts = text.split('\n\n').map((one) => {
		const folded = fold(one);
		const found = dates(folded, since).map((date) => {
			if (date.year || !date.month) return date;
			const year = Number(since.slice(0, 4));
			return { ...date, year: iso(year, date.month, date.day) < since ? year + 1 : year, end: null };
		});
		const day = !found.length && month && DAY_ALONE.test(one);
		if (!found.length && one.length <= 40) month ||= folded.split('\n').some(hasMonth);
		const about = day || CALLED_OFF.test(folded) || worth({ text: one, dates: found }, today, monthFirst).date;
		return { text: one.replace(/\s+/g, ' ').trim(), folded, found, about };
	});
	const dated = parts.flatMap(({ found }, index) => (found.length ? [index] : []));
	for (const [order, index] of dated.entries()) {
		const { folded, found, about } = parts[index];
		if (!about || !isBare(folded, found)) continue;
		for (let near = (dated[order - 1] ?? -1) + 1; near < (dated[order + 1] ?? parts.length); near++) {
			if (!parts[near].found.length) parts[near].about = true;
		}
	}
	return parts.flatMap(({ text, found, about }) => (about ? [{ text, dated: found.length > 0 }] : []));
}

const EVENTS = new Set(['Event', 'MusicEvent', 'Festival', 'TheaterEvent', 'SocialEvent']);
const ARTISTS = new Set(['MusicGroup', 'Person', 'PerformingGroup', 'Organization']);
type Data = Record<string, unknown>;
const plain = (value: unknown) => (typeof value === 'string' ? decode(value.slice(0, 1000)).replace(/(?:<[^<>]*>|\s)+/g, ' ').trim().slice(0, 200) : '');
const list = (value: unknown): Data[] => [value].flat().filter((one): one is Data => typeof one === 'object' && one !== null);

/** Looks for events at any depth. `artist` is whose page or list this part is. */
function walk(node: unknown, artist: string | null, events: EventData[]): void {
	if (Array.isArray(node)) return node.forEach((one) => walk(one, artist, events));
	if (typeof node !== 'object' || node === null) return;
	const data = node as Data;
	const types = [data['@type']].flat().map((type) => String(type).replace(/^.*[/:]/, ''));
	if (types.some((type) => EVENTS.has(type))) events.push(...eventOf(data, artist));
	const inside = types.some((type) => ARTISTS.has(type)) ? plain(data.name) : artist;
	// The festival that a concert is part of is not a concert of its own.
	for (const [key, value] of Object.entries(data)) if (key !== 'superEvent') walk(value, inside, events);
}

/** The time after a day. Whatever follows it is not understood. */
const TIME = /^[T ](\d\d):?\d\d(?::?\d\d(?:[.,]\d+)?)?(?: ?(?:(Z|UTC|GMT|[+-]00(?::?00)?)|[+-]\d\d(?::?\d\d)?))?$/i;

/** What the event data says about whether the concert takes place. */
function statusOf(data: Data): { off: boolean; clear: boolean } {
	const all = [data.eventStatus].flat().filter((one) => one !== undefined && one !== null && one !== '');
	const names = all.map((one) => plain(typeof one === 'string' ? one : ((one as Data)['@id'] ?? (one as Data).name)).replace(/^.*[/:]/, ''));
	return {
		off: names.some((name) => /^(event)?(cancell?ed|postponed)$/i.test(name)),
		// One that was moved says from when, or the date can be the old one.
		clear: names.every((name) => /^eventscheduled$/i.test(name) || (/^eventrescheduled$/i.test(name) && plain(data.previousStartDate) !== '')),
	};
}

function eventOf(data: Data, artist: string | null): EventData[] {
	const start = plain(data.startDate);
	const date = start.slice(0, 10);
	const places = list(data.location);
	const place = places.find((one) => list(one.address).length) ?? places[0];
	const city = plain(list(place?.address)[0]?.addressLocality);
	if (!/^20\d\d-\d\d-\d\d$/.test(date) || !isDay(date)) return [];
	const [time, hour, utc] = TIME.exec(start.slice(10)) ?? [];
	const [, last, until] = /^(20\d\d-\d\d-\d\d)(?:[T ](\d\d))?/.exec(plain(data.endDate)) ?? [];
	const days = last && isDay(last) ? (Date.parse(last) - Date.parse(date)) / 86_400_000 : 0;
	const overnight = days === 1 && until !== undefined && Number(until) < 12;
	const venue = plain(place?.name) || null;
	const name = plain(data.name);
	const { off, clear } = statusOf(data);
	let doubt: string | null = null;
	if (!clear) doubt = 'The page does not say clearly that this concert takes place.';
	else if (start.length > 10 && !time) doubt = 'The app could not read the time that the page gives, so the day can be another one.';
	else if (utc && (Number(hour) < 6 || Number(hour) > 20)) doubt = 'The page gives the time in another time zone, so the day can be the one before or after.';
	else if (days > MAX_DAYS) doubt = 'The page gives more than two weeks for it, so it is not one concert.';
	return [
		{
			date,
			end: days > 0 && !overnight ? last : null,
			previous: plain(data.previousStartDate).slice(0, 10) || null,
			city,
			venue,
			name,
			artists: [...[data.performer, data.performers].flat().map((one) => plain(typeof one === 'string' ? one : list(one)[0]?.name)), artist ?? ''].filter(Boolean),
			off,
			doubt,
			passage: [name, start, venue, city].filter(Boolean).join(', '),
		},
	];
}
