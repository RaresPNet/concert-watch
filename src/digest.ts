// The daily email about new concerts and dates to check: when it is due, what is in it, and that it is sent once.

import { watched } from './bands';
import { LOGO } from './brand';
import { byDay, concerts } from './concerts';
import { fold } from './dates';
import { MAX_ATTEMPTS } from './jobs';
import type { Name } from './people';
import { escape } from './screens';
import { emailPhotos } from './versions';

const HOUR = 60 * 60 * 1000;
/** The hour in Romania from which the email goes out. */
const FROM_HOUR = 8;
/** How long it waits at most for pages that are still being read. */
const WAIT_MS = 3 * HOUR;
const MAX_TRIES = 5;
/** More dates of one band are only counted. */
const SHOWN = 5;
const APP = 'https://raresp.net/concerts/bands';
/** The only place from which a band's photo is loaded. */
const PHOTOS = 'https://i.scdn.co/';
/** A stored wide photo, which the app serves itself. */
const WIDE = /^\/concerts\/photos\/[0-9a-f]{32}\.jpg$/;
/** A phone shows the wide photo over its full width. Where this is ignored, it stays 200 pixels wide. */
const NARROW = '@media (max-width:480px){.wide{max-width:100%!important;margin-right:0!important}}';

const ROMANIA = /\b(romania|bucuresti|bucharest|cluj|timisoara|iasi|constanta|brasov|sibiu|craiova|galati|oradea|ploiesti|arad|pitesti|targu mures|baia mare|suceava|bacau|alba iulia|deva|hunedoara|satu mare|buzau|sighisoara|bontida)\b/;

const clock = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
/** The day and the hour that it is in Romania. */
export function romanianTime(time: number): { day: string; hour: number } {
	const part = Object.fromEntries(clock.formatToParts(time).map(({ type, value }) => [type, value]));
	return { day: `${part.year}-${part.month}-${part.day}`, hour: Number(part.hour) };
}

export type Place = { city: string; venue: string | null; url: string; seen: number };
export type Day = { date: string; end: string | null; announced: boolean; places: Place[] };
export type News = { name: string; photo?: string | null; wide?: string; shared?: boolean; dates: Day[] };
/** A band with dates that nobody has confirmed, and how many days they are. */
export type Check = { id: number; name: string; count: number; shared?: boolean };

/** After the name of a band that both watch. A character, which shows with images off, and not as an emoji. */
const HEART = '&#9829;&#65038;';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayMonth = (date: string) => `${Number(date.slice(8))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const dayText = (date: string) => `${DAYS[new Date(date).getUTCDay()]} ${dayMonth(date)} ${date.slice(0, 4)}`;
/** Text from a page on one line. */
const line = (text: string) => text.replace(/\s+/g, ' ').trim();
const inRomania = ({ places }: Day) => places.some(({ city, venue }) => ROMANIA.test(fold(`${city} ${venue ?? ''}`)));

/** The site of a source. Without a web link there is no email: no date leaves without its source. */
function siteOf(url: string): string {
	const link = URL.canParse(url) ? new URL(url) : null;
	if (link?.protocol !== 'https:' && link?.protocol !== 'http:') throw new Error('A date without a source link cannot be sent.');
	return link.hostname;
}

const counted = (count: number) => `${count} ${count === 1 ? 'date' : 'dates'}`;
const andOthers = (others: number) => (others ? ` and ${others} more ${others === 1 ? 'band' : 'bands'}` : '');

/** The subject, the HTML and the plain text for `to`. `news` and `check` have the loudest band first. */
export function compose(to: Name, news: News[], check: Check[] = []): { subject: string; html: string; text: string } {
	// Only what was not announced before the app looked counts as news.
	const fresh = news.map(({ name, dates }) => ({ name, count: dates.filter((day) => !day.announced).length })).find(({ count }) => count > 0);
	const subject = line(
		fresh
			? `${fresh.name} announced ${counted(fresh.count)}`
			: news.length
				? `Coming concerts of ${news[0].name}${andOthers(news.length - 1)}`
				: check.length === 1
					? `Dates to check: ${check[0].name}`
					: `Dates to check for ${check[0].name}${andOthers(check.length - 1)}`,
	);
	const html: string[] = [`<p style="margin:16px 0 0">Hello, ${to}</p>`];
	const text: string[] = [`Hello, ${to}`];
	const muted = 'color:#B7ABA8;font-size:13px';
	const anchor = (url: string, words: string) => `<a href="${escape(url)}" style="color:#F2A5B6">${escape(words)}</a>`;

	for (const band of news) {
		const name = `${escape(line(band.name))}${band.shared ? ` <span style="color:#F2A5B6">${HEART}</span>` : ''}`;
		const both = band.shared ? `<div style="${muted}">You both follow them</div>` : '';
		if (band.wide && WIDE.test(band.wide)) {
			// Two blocks that stand side by side where there is room, without a media query.
			const photo = `<div class="wide" style="display:inline-block;vertical-align:middle;width:100%;max-width:200px;margin:0 12px 8px 0"><img src="${new URL(band.wide, APP).href}" width="200" height="112" alt="" style="display:block;width:100%;height:auto;background-color:#221E21"></div>`;
			html.push(`<div style="margin-top:28px">${photo}<div style="display:inline-block;vertical-align:middle;width:100%;max-width:300px"><h2 style="margin:0;font-size:22px">${name}</h2>${both}</div></div>`);
		} else if (band.photo?.startsWith(PHOTOS)) {
			html.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:28px"><tr><td width="64" style="padding-right:12px"><img src="${escape(band.photo)}" width="64" height="64" alt="" style="display:block;object-fit:cover"></td><td><h2 style="margin:0;font-size:22px">${name}</h2>${both}</td></tr></table>`);
		} else html.push(`<h2 style="margin:28px 0 0;font-size:22px">${name}</h2>${both}`);
		text.push('', line(band.name).toUpperCase());
		if (band.shared) text.push('You both follow them');
		// Also of the dates that are only counted: all of them count as sent.
		for (const { places } of band.dates) {
			if (!places.length) throw new Error('A date without a source link cannot be sent.');
			places.forEach(({ url }) => siteOf(url));
		}
		const sorted = [...band.dates].sort((a, b) => Number(inRomania(b)) - Number(inRomania(a)) || a.date.localeCompare(b.date));
		for (const day of sorted.slice(0, SHOWN)) {
			const when = day.end ? `${dayText(day.date)} – ${dayText(day.end)}` : dayText(day.date);
			const old = day.announced ? 'Already announced' : '';
			html.push(`<div style="border-top:1px solid #514749;margin-top:12px;padding-top:12px"><div style="font-family:monospace">${when}${old && ` <span style="${muted}">· ${old}</span>`}</div>`);
			text.push('', old ? `${when} (${old})` : when);
			for (const { city, venue, url, seen } of day.places) {
				const where = [city, venue ?? ''].map(line).filter(Boolean).join(', ') || 'No city named';
				const source = `Listed on ${siteOf(url)}, seen ${dayMonth(romanianTime(seen).day)}`;
				html.push(`<div style="margin-top:4px">${escape(where)}</div><div style="${muted}">${anchor(url, source)}</div>`);
				text.push(where, `${source}: ${url}`);
			}
			html.push('</div>');
		}
		const more = sorted.length - SHOWN;
		if (more > 0) {
			html.push(`<p>${anchor(APP, `and ${more} more in the app`)}</p>`);
			text.push('', `and ${more} more in the app: ${APP}`);
		}
	}

	// Nobody has confirmed these dates: only the band and the number, never a date or a place.
	if (check.length) {
		html.push('<h2 style="margin:32px 0 8px;font-size:18px">Dates to check</h2>');
		text.push('', 'DATES TO CHECK');
		for (const { id, name, count, shared } of check) {
			const url = `${APP}?open=${id}#band-${id}`;
			const words = `${escape(line(name))}${shared ? ` ${HEART}` : ''}: ${counted(count)}`;
			html.push(`<p style="margin:6px 0"><a href="${escape(url)}" style="color:#F2A5B6">${words}</a></p>`);
			text.push(`${line(name)}: ${counted(count)}`, url);
		}
	}

	return {
		subject,
		html: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${NARROW}</style></head><body style="margin:0;background-color:#161517"><div style="background-color:#161517;color:#F1E9DD;font-family:Arial,sans-serif;font-size:15px;line-height:1.5;padding:16px"><div style="max-width:560px;margin:0 auto;overflow-wrap:anywhere"><img src="${new URL(LOGO, APP).href}" width="72" height="48" alt="" style="display:block">
${html.join('\n')}
<p style="margin-top:32px;${muted}">${anchor(APP, 'Your bands in the app')}, where a band can be muted.</p></div></div></body></html>`,
		text: [...text, '', `Your bands in the app, where a band can be muted: ${APP}`].join('\n').trim(),
	};
}

/**
 * What was already sent to the person `?1`: `event:<id>` for each entry of a concert that was emailed,
 * `check:artist:date` for a day that was only counted as a date to check.
 */
const SENT = "SELECT value FROM emails, json_each(emails.dates) WHERE user_id = ?1 AND state = 'sent'";
/** The same for everybody, each with `user:` in front. */
const SENT_BY_ANYONE = "SELECT user_id || ':' || value FROM emails, json_each(emails.dates) WHERE state = 'sent'";

/** Whose email goes to which secret. An address comes from nowhere else. */
const ADDRESS = { Rareș: 'OWNER_EMAIL', Paula: 'PAULA_EMAIL' } as const;

type Due = { name: Name; user_id: string; since: number | null; state: string | null; tries: number; at: number; again_at: number | null };

/**
 * Sends at most one person's email of today, when it is due: a run has only the computing time for one.
 * Run every minute, so it stops as early as it can.
 */
export async function sendDigest(env: Env): Promise<void> {
	const now = Date.now();
	const { day, hour } = romanianTime(now);
	if (hour < FROM_HOUR || !env.DIGEST_FROM_ADDRESS) return;

	// Rareș first.
	const { results: people } = await env.DB.prepare(
		`SELECT name, spotify_id AS user_id, since, state, tries, at, again_at FROM people
		LEFT JOIN waiting ON waiting.user_id = spotify_id
		LEFT JOIN looked ON looked.user_id = spotify_id
		LEFT JOIN emails ON emails.user_id = spotify_id AND day = ?
		ORDER BY name DESC`,
	)
		.bind(day)
		.all<Due>();
	// One a day. An email that may have left is not sent again, and one that failed waits an hour.
	const due = people.filter(
		({ name, state, tries, at, again_at }) =>
			env[ADDRESS[name]] && now >= (again_at ?? 0) && (state === null || (state === 'failed' && tries < MAX_TRIES && now >= at + HOUR)),
	);
	if (!due.length) return;

	// A cheap look first: who has a date, still listed, that was neither sent nor, if it is unconfirmed, counted?
	const { results: some } = await env.DB.prepare(
		`SELECT DISTINCT watches.user_id AS user_id FROM watches JOIN events USING (artist_id) JOIN evidence ON event_id = events.id
			JOIN readings USING (source_id) JOIN sources ON sources.id = source_id
		WHERE watches.user_id IN (SELECT value FROM json_each(?1)) AND muted = 0 AND approved = 1 AND coalesce(end_date, date) >= ?2
			AND evidence.read_at >= coalesce(readings.read_at, 0) AND decided IS NOT 0
			AND watches.user_id || ':event:' || events.id NOT IN (${SENT_BY_ANYONE})
			AND (coalesce(decided, doubt IS NULL) OR watches.user_id || ':check:' || events.artist_id || ':' || date NOT IN (${SENT_BY_ANYONE}))`,
	)
		.bind(JSON.stringify(due.map(({ user_id }) => user_id)), new Date(now).toISOString().slice(0, 10))
		.all<{ user_id: string }>();

	for (const person of due) {
		if (!some.some(({ user_id }) => user_id === person.user_id)) continue;
		let made: Made | null | 'nothing';
		try {
			const other = people.find(({ name }) => name !== person.name);
			made = await prepareFor(env, person, other?.user_id ?? null, now);
		} catch (error) {
			// One email that cannot be made never holds up the other.
			console.log(`Making the email of ${person.name} failed: ${(error as Error).message}`);
			continue;
		}
		// The cheap look cannot tell another spelling, or the twin of a dismissed date. So that one does not have
		// the concerts loaded every minute, this person's are left alone for an hour.
		if (made === 'nothing') {
			await env.DB.prepare('INSERT INTO looked VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET again_at = ?2')
				.bind(person.user_id, now + HOUR)
				.run();
		} else if (made) return send(env, person, made, day, now);
	}
}

/** An email, and what counts as sent with it. */
type Made = { email: ReturnType<typeof compose>; dates: string[] };

/** The email of one person. Null while it waits. */
async function prepareFor(env: Env, { name: to, user_id: userId, since }: Due, otherId: string | null, now: number): Promise<Made | null | 'nothing'> {
	// Before the concerts are loaded, so that the minutes of waiting stay cheap.
	if (await waits(env, userId, since, now)) return null;

	const sent = new Set((await env.DB.prepare(SENT).bind(userId).all<{ value: string }>()).results.map(({ value }) => value));
	const announced = new Set((await env.DB.prepare('SELECT id FROM events WHERE announced = 1').all<{ id: number }>()).results.map(({ id }) => id));
	const all = await concerts(env);
	// Muted or not by the other person.
	const theirs = new Set(otherId ? (await watched(env, otherId)).map(({ id }) => id) : []);
	const dates: string[] = [];
	const check: Check[] = [];
	const news = (await watched(env, userId)).flatMap((band) => {
		if (band.muted) return [];
		// A concert is sent when any of its entries was, so another spelling of it is not brought up again.
		const unsent = (all.get(band.id) ?? []).filter((one) => !one.ids.some((id) => sent.has(`event:${id}`)));
		const open = byDay(unsent.filter((one) => one.status === 'unconfirmed' && !sent.has(`check:${band.id}:${one.date}`)));
		dates.push(...open.map(([{ date }]) => `check:${band.id}:${date}`));
		if (open.length) check.push({ id: band.id, name: band.name, count: open.length, shared: theirs.has(band.id) });
		const fresh = unsent.filter((one) => one.status === 'confirmed');
		const days = byDay(fresh).map((same): Day => ({
			date: same[0].date,
			end: same[0].end,
			announced: same.every((one) => one.ids.some((id) => announced.has(id))),
			places: same.map((one) => ({ city: one.city, venue: one.venue, url: one.sources[0].url, seen: one.seen })),
		}));
		dates.push(...fresh.flatMap((one) => one.ids.map((id) => `event:${id}`)));
		return days.length ? [{ id: band.id, name: band.name, photo: band.photo, wide: undefined as string | undefined, shared: theirs.has(band.id), dates: days }] : [];
	});
	if (news.length) {
		try {
			const wide = await emailPhotos(env, news);
			for (const band of news) band.wide = wide.get(band.id);
		} catch (error) {
			// The email goes out with the small photos.
			console.log(`Reading the photos failed: ${(error as Error).name}`);
		}
	}
	return news.length || check.length ? { email: compose(to, news, check), dates } : 'nothing';
}

async function send(env: Env, { name, user_id: userId }: Due, { email, dates }: Made, day: string, now: number): Promise<void> {
	// Noted before it is sent, in one statement, so that two runs never both send it.
	const claimed = await env.DB.prepare(
		`INSERT INTO emails (user_id, day, state, tries, at, dates) VALUES (?1, ?2, 'sending', 1, ?3, ?4)
		ON CONFLICT (user_id, day) DO UPDATE SET state = 'sending', tries = tries + 1, at = ?3, dates = ?4
			WHERE state = 'failed' AND tries < ${MAX_TRIES} AND at <= ?3 - ${HOUR}
		RETURNING tries`,
	)
		.bind(userId, day, now, JSON.stringify(dates))
		.first();
	if (!claimed) return;

	let state = 'sent';
	try {
		await env.EMAIL.send({ from: env.DIGEST_FROM_ADDRESS, to: env[ADDRESS[name]]!, ...email });
	} catch (error) {
		const { code } = error as { code?: string };
		// Without a code nobody knows whether the email left. Left as `sending`, it is not sent again today.
		state = code ? 'failed' : 'sending';
		// The message can name the address. The code says enough.
		console.log(`Sending the email failed with ${code ?? 'no code'}`);
	}
	await env.DB.prepare('UPDATE emails SET state = ?3 WHERE user_id = ?1 AND day = ?2').bind(userId, day, state).run();
}

/**
 * Whether the email waits, so that the concerts of one band arrive together: a page of a watched band has
 * not been read completely yet, or Claude has a reading of one to do. At most 3 hours in one day.
 */
async function waits(env: Env, userId: string, since: number | null, now: number): Promise<boolean> {
	const busy = await env.DB.prepare(
		`SELECT 1 WHERE EXISTS (SELECT 1 FROM watches JOIN sources USING (artist_id) LEFT JOIN readings ON source_id = sources.id
				WHERE user_id = ?1 AND muted = 0 AND approved = 1 AND read_at IS NULL AND (source_id IS NULL OR tries BETWEEN 1 AND 2 OR state IN ('trying', 'browser')))
			OR EXISTS (SELECT 1 FROM jobs WHERE type = 'read_page' AND finished_at IS NULL AND (attempts < ${MAX_ATTEMPTS} OR expires_at > ?2)
					AND CAST(input ->> 'artist_id' AS INTEGER) IN (SELECT artist_id FROM watches WHERE user_id = ?1 AND muted = 0))`,
	)
		.bind(userId, now)
		.first();
	if (!busy) return false;
	if (since !== null && romanianTime(since).day === romanianTime(now).day) return now < since + WAIT_MS;
	await env.DB.prepare('INSERT INTO waiting VALUES (?1, ?2) ON CONFLICT (user_id) DO UPDATE SET since = ?2').bind(userId, now).run();
	return true;
}
