// The wide photos: asking for a band's header image, and the tinted versions that a browser makes, stored in R2.
// The app stores no original photo, only Spotify's addresses and the finished versions.

import { imageAddress } from './photos';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** The focus point of design/photo-treatment.js, which a new source starts with. */
const FOCUS_X = 0.5;
const FOCUS_Y = 0.35;

export const HEADERS_PER_RUN = 2;
/** Far below the 5,000 a month of the service's free plan. */
export const HEADER_CALLS_A_DAY = 100;
const HEADER_HOSTS = ['i.scdn.co', 'image-cdn-fa.spotifycdn.com'];
const SERVICE = 'spotify-cover-api.p.rapidapi.com';
const TIMEOUT_MS = 5000;
const MAX_ANSWER = 2000;

/**
 * Asks the service for the header images of a few watched bands. Each asking and each call is written
 * down before the call, so that two runs at once, or a crash, never ask twice.
 */
export async function fetchHeaders(env: Env): Promise<void> {
	if (!env.RAPIDAPI_KEY) return;
	const now = Date.now();
	const { results } = await env.DB.prepare(
		`SELECT id, spotify_id FROM artists
		WHERE coalesce(header, '') = '' AND header_after <= ?1 AND spotify_id IS NOT NULL
			AND EXISTS (SELECT 1 FROM watches WHERE artist_id = artists.id)
			AND (SELECT stopped_until FROM header_asking) <= ?1
		ORDER BY header IS NOT NULL, header_after, id LIMIT ${HEADERS_PER_RUN}`,
	)
		.bind(now)
		.all<{ id: number; spotify_id: string }>();
	for (const { id, spotify_id } of results) {
		const counted = await env.DB.prepare(
			`UPDATE header_asking SET calls = CASE WHEN day = ?1 THEN calls + 1 ELSE 1 END, day = ?1
			WHERE stopped_until <= ?2 AND (day <> ?1 OR calls < ?3) RETURNING calls`,
		)
			.bind(new Date(now).toISOString().slice(0, 10), now, HEADER_CALLS_A_DAY)
			.first();
		if (!counted) return;
		// A failure stays like this: the band is asked about again a day later.
		const mine = await env.DB.prepare(
			`UPDATE artists SET header_after = ?1 WHERE id = ?2 AND header_after <= ?3 AND coalesce(header, '') = '' RETURNING id`,
		)
			.bind(now + DAY, id, now)
			.first();
		if (!mine) continue;
		const header = await askHeader(env.RAPIDAPI_KEY, spotify_id);
		if (header === 'refused') {
			await env.DB.prepare('UPDATE header_asking SET stopped_until = ?').bind(now + DAY).run();
			return;
		}
		if (header === null) continue;
		await env.DB.prepare(
			`UPDATE artists SET header = ?1, header_after = ?2,
				focus_x = CASE WHEN ?1 <> '' AND use_square = 0 THEN ${FOCUS_X} ELSE focus_x END,
				focus_y = CASE WHEN ?1 <> '' AND use_square = 0 THEN ${FOCUS_Y} ELSE focus_y END
			WHERE id = ?3`,
		)
			.bind(header, header ? 0 : now + 30 * DAY, id)
			.run();
	}
}

/** The address, empty when the band has no header, 'refused' when no more may be asked, or null. */
async function askHeader(key: string, spotifyId: string): Promise<string | null> {
	try {
		const response = await fetch(`https://${SERVICE}/artist/${encodeURIComponent(spotifyId)}/header`, {
			headers: { 'x-rapidapi-host': SERVICE, 'x-rapidapi-key': key },
			redirect: 'manual',
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (response.status === 200) {
			const { url } = JSON.parse(await start(response)) as { url?: unknown };
			if (url === null || url === '') return '';
			return typeof url === 'string' ? imageAddress(url, HEADER_HOSTS) : null;
		}
		await response.body?.cancel();
		if (response.status === 404) return '';
		console.log(`Asking for a header failed with status ${response.status}`);
		return [401, 403, 429].includes(response.status) ? 'refused' : null;
	} catch (error) {
		console.log(`Asking for a header failed: ${error instanceof Error ? error.name : 'unknown'}`);
		return null;
	}
}

/** The body, if it is small. Else it is not read further. */
async function start(response: Response): Promise<string> {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let text = '';
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		if ((size += value.byteLength) > MAX_ANSWER) {
			await reader.cancel();
			throw new RangeError('too long');
		}
		text += decoder.decode(value, { stream: true });
	}
}

/** Each version: its size and tone. The thumbnails are made from the square of today, the others from the wide photo. */
export const VERSIONS = {
	'player-pink': { width: 1120, height: 440, tone: 'pink', thumb: false },
	'email-pink': { width: 600, height: 336, tone: 'pink', thumb: false },
	'email-sepia': { width: 600, height: 336, tone: 'sepia', thumb: false },
	'thumb-pink': { width: 144, height: 144, tone: 'pink', thumb: true },
	'thumb-sepia': { width: 144, height: 144, tone: 'sepia', thumb: true },
} as const;

type Kind = keyof typeof VERSIONS;
type Source = {
	id: number;
	photo: string | null;
	square: string | null;
	header: string | null;
	use_square: number;
	focus_x: number;
	focus_y: number;
};

/** What should exist for a band: each version with the source it is made from. Nothing wide before the header is answered. */
function wanted({ photo, square, header, use_square, focus_x, focus_y }: Source) {
	const wide = header === null ? null : (!use_square && header) || square;
	return (Object.keys(VERSIONS) as Kind[]).flatMap((kind) => {
		const { thumb, ...size } = VERSIONS[kind];
		const source = thumb ? photo : wide;
		if (!source) return [];
		return [{ kind, ...size, source, from: thumb ? source : `${source} ${focus_x} ${focus_y}` }];
	});
}

export const BANDS_AT_ONCE = 5;

/** The bands that this person watches, or one of them, with the versions that are wanted and not stored. */
async function missing(env: Env, userId: string, only: number | null = null) {
	const own = `SELECT artist_id FROM watches WHERE user_id = ?1 AND (?2 IS NULL OR artist_id = ?2)`;
	const [bands, stored] = await env.DB.batch<Record<string, unknown>>([
		env.DB.prepare(
			`SELECT id, photo, square, header, use_square, focus_x, focus_y, make_after FROM artists WHERE id IN (${own})`,
		).bind(userId, only),
		env.DB.prepare(`SELECT artist_id, kind, made_from FROM photos WHERE stored = 1 AND gone = 0 AND artist_id IN (${own})`).bind(
			userId,
			only,
		),
	]);
	const have = new Set(stored.results.map((row) => `${row.artist_id} ${row.kind} ${row.made_from}`));
	return (bands.results as unknown as (Source & { make_after: number })[]).map((band) => {
		const all = wanted(band);
		return { band, all, versions: all.filter(({ kind, from }) => !have.has(`${band.id} ${kind} ${from}`)) };
	});
}

/** The short list that a page works through, or one band of it. A band that failed is left out for a while. */
export async function toMake(env: Env, userId: string, only: number | null = null) {
	const now = Date.now();
	return (await missing(env, userId, only))
		.filter(({ band, versions }) => band.make_after <= now && versions.length)
		.slice(0, BANDS_AT_ONCE)
		.map(({ band, versions }) => ({
			id: band.id,
			focus: { x: band.focus_x, y: band.focus_y },
			// For a header that cannot be loaded.
			header: band.header || null,
			square: band.square || null,
			versions,
		}));
}

/**
 * A browser could not make a band's versions, and waits a day. With `upload`, only an upload failed, and it
 * waits an hour. With `header`, the square loaded and that header did not: the band then counts as one without
 * a header for a month.
 */
export async function failed(env: Env, userId: string, id: number, header: string | null, upload = false): Promise<void> {
	const own = 'id = ?1 AND EXISTS (SELECT 1 FROM watches WHERE user_id = ?2 AND artist_id = ?1)';
	const now = Date.now();
	await (header
		? env.DB.prepare(`UPDATE artists SET header = '', header_after = ?3,
				focus_x = CASE WHEN use_square = 0 THEN ${FOCUS_X} ELSE focus_x END,
				focus_y = CASE WHEN use_square = 0 THEN ${FOCUS_Y} ELSE focus_y END
			WHERE ${own} AND header = ?4`).bind(id, userId, now + 30 * DAY, header)
		: env.DB.prepare(`UPDATE artists SET make_after = ?3 WHERE ${own}`).bind(id, userId, now + (upload ? HOUR : DAY))
	).run();
}

export const MAX_UPLOAD = 400_000;

/** The width and height in a JPEG's own frame header, or null when it is not a JPEG that has one. */
export function jpegSize(data: Uint8Array): { width: number; height: number } | null {
	if (data[0] !== 0xff || data[1] !== 0xd8) return null;
	for (let at = 2; at + 9 <= data.length && data[at] === 0xff; ) {
		const marker = data[at + 1];
		// The frame headers. The others in this range are tables.
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
			return { height: (data[at + 5] << 8) | data[at + 6], width: (data[at + 7] << 8) | data[at + 8] };
		}
		at += 2 + ((data[at + 2] << 8) | data[at + 3]);
	}
	return null;
}

const refuse = (status: number) => new Response(null, { status });

/**
 * Takes one version from a logged-in browser. The name in storage is random, and nothing that is stored
 * is ever written over.
 */
export async function upload(env: Env, userId: string, request: Request, query: URLSearchParams): Promise<Response> {
	const length = Number(request.headers.get('content-length') ?? NaN);
	if (!(length <= MAX_UPLOAD)) return refuse(413);
	const id = Number(query.get('id'));
	const [band] = Number.isSafeInteger(id) ? await missing(env, userId, id) : [];
	if (!band) return refuse(404);
	const same = (version: { kind: string; from: string }) => version.kind === query.get('kind') && version.from === query.get('from');
	const version = band.versions.find(same);
	// Stored already, by another tab or the other person, or made from a photo that is no longer used.
	if (!version) return refuse(band.all.some(same) ? 204 : 409);
	const data = new Uint8Array(await request.arrayBuffer());
	if (data.length > MAX_UPLOAD) return refuse(413);
	const size = jpegSize(data);
	if (size?.width !== version.width || size.height !== version.height) return refuse(400);

	const name = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
	// Written down first, so that the image can be deleted whatever happens next.
	await env.DB.prepare('INSERT INTO photos (name, artist_id, kind, made_from) VALUES (?, ?, ?, ?)')
		.bind(name, id, version.kind, version.from)
		.run();
	await env.IMAGES.put(`${name}.jpg`, data);
	// Only the first of two counts, and none when the band was removed meanwhile.
	const { meta } = await env.DB.prepare(
		`UPDATE photos SET stored = 1 WHERE name = ?1 AND gone = 0
			AND EXISTS (SELECT 1 FROM watches WHERE artist_id = ?2)
			AND NOT EXISTS (SELECT 1 FROM photos WHERE artist_id = ?2 AND kind = ?3 AND made_from = ?4 AND stored = 1 AND gone = 0)`,
	)
		.bind(name, id, version.kind, version.from)
		.run();
	// A row is there when the clock has not removed it yet. Without one the image would stay for ever.
	if (!meta.changes) {
		await env.IMAGES.delete(`${name}.jpg`);
		await env.DB.prepare('DELETE FROM photos WHERE name = ?').bind(name).run();
	}
	return refuse(204);
}

/** The stored image, without a login, because emails need it. Null for every other path. */
export async function servePhoto(env: Env, request: Request, path: string): Promise<Response | null> {
	const key = /^\/concerts\/photos\/([0-9a-f]{32}\.jpg)$/.exec(path)?.[1];
	if (!key || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
	const file = request.method === 'HEAD' ? await env.IMAGES.head(key) : await env.IMAGES.get(key);
	if (!file) return null;
	return new Response('body' in file ? (file.body as ReadableStream) : null, {
		headers: {
			'content-type': 'image/jpeg',
			'x-content-type-options': 'nosniff',
			'cache-control': 'public, max-age=31536000, immutable',
		},
	});
}

/** The addresses of each band's stored thumbnails, for the bands that have both. It reads only the database. */
export async function thumbnails(env: Env, ids: number[]): Promise<Map<number, { pink: string; sepia: string }>> {
	const { results } = await env.DB.prepare(
		`SELECT artist_id, kind, photos.name FROM photos JOIN artists ON id = artist_id
		WHERE artist_id IN (SELECT value FROM json_each(?)) AND kind IN ('thumb-pink', 'thumb-sepia')
			AND stored = 1 AND gone = 0 AND made_from = photo`,
	)
		.bind(JSON.stringify(ids))
		.all<{ artist_id: number; kind: Kind; name: string }>();
	const found = new Map<number, { pink?: string; sepia?: string }>();
	for (const { artist_id, kind, name } of results) {
		found.set(artist_id, { ...found.get(artist_id), [VERSIONS[kind].tone]: `/concerts/photos/${name}.jpg` });
	}
	return new Map([...found].filter((entry): entry is [number, { pink: string; sepia: string }] => !!entry[1].pink && !!entry[1].sepia));
}

/** For each band and kind: the wanted version, or while that is made, the last finished one. */
async function finished(env: Env, ids: number[], kinds: Kind[]) {
	const { results } = await env.DB.prepare(
		`SELECT id, photo, square, header, use_square, focus_x, focus_y, kind, photos.name, made_from
		FROM photos JOIN artists ON id = artist_id
		WHERE artist_id IN (SELECT value FROM json_each(?1)) AND kind IN (SELECT value FROM json_each(?2)) AND stored = 1 AND gone = 0
		ORDER BY photos.rowid`,
	)
		.bind(JSON.stringify(ids), JSON.stringify(kinds))
		.all<Source & { kind: Kind; name: string; made_from: string }>();
	const found = new Map<string, (typeof results)[number]>();
	const current = new Set<string>();
	for (const row of results) {
		const key = `${row.id} ${row.kind}`;
		if (current.has(key)) continue;
		found.set(key, row);
		if (wanted(row).some(({ kind, from }) => kind === row.kind && from === row.made_from)) current.add(key);
	}
	return found;
}

/**
 * The player photo of each band that has one. With it the point across, from 0 to 100, that a narrower
 * player keeps in view.
 */
export async function playerPhotos(env: Env, ids: number[]): Promise<Map<number, { address: string; across: number }>> {
	const found = await finished(env, ids, ['player-pink']);
	return new Map(
		[...found.values()].map(({ id, name, made_from }) => {
			// The source, then the point that it was made with.
			const across = Math.round(Number(made_from.split(' ')[1]) * 100);
			return [id, { address: `/concerts/photos/${name}.jpg`, across }];
		}),
	);
}

/** The email photo of each band that has one in its tone: pink when both watch it, else sepia. */
export async function emailPhotos(env: Env, bands: { id: number; shared: boolean }[]): Promise<Map<number, string>> {
	const found = await finished(env, bands.map(({ id }) => id), ['email-pink', 'email-sepia']);
	return new Map(
		bands.flatMap(({ id, shared }): [number, string][] => {
			const row = found.get(`${id} email-${shared ? 'pink' : 'sepia'}`);
			return row ? [[id, `/concerts/photos/${row.name}.jpg`]] : [];
		}),
	);
}

export type Crop = { square: string; header: string; use_square: number; focus_x: number; focus_y: number };

/** For each band that has a wide source: its sources, which one is used, and the focus point. */
export async function crops(env: Env, ids: number[]): Promise<Map<number, Crop>> {
	const { results } = await env.DB.prepare(
		`SELECT id, coalesce(square, '') AS square, header, use_square, focus_x, focus_y FROM artists
		WHERE id IN (SELECT value FROM json_each(?)) AND header IS NOT NULL AND (header <> '' OR square <> '')`,
	)
		.bind(JSON.stringify(ids))
		.all<Crop & { id: number }>();
	return new Map(results.map((row) => [row.id, row]));
}

/**
 * Saves the focus point, or which source is used, for a band that this person watches. It ends a pause
 * after a failure. Answers with a status.
 */
export async function recrop(env: Env, userId: string, form: FormData): Promise<number> {
	const id = Number(form.get('id'));
	const own = 'id = ?1 AND EXISTS (SELECT 1 FROM watches WHERE user_id = ?2 AND artist_id = ?1)';
	const square = form.get('square');
	if (square !== null) {
		if (square !== '0' && square !== '1') return 400;
		// The focus point belongs to the other picture.
		const { meta } = await env.DB.prepare(
			`UPDATE artists SET use_square = ?3, make_after = 0,
				focus_x = CASE WHEN use_square = ?3 THEN focus_x ELSE ${FOCUS_X} END,
				focus_y = CASE WHEN use_square = ?3 THEN focus_y ELSE ${FOCUS_Y} END
			WHERE ${own} AND header <> '' AND square <> ''`,
		)
			.bind(id, userId, Number(square))
			.run();
		return meta.changes ? 204 : 404;
	}
	// Rounded, so that tiny differences make no new versions.
	const [x, y] = ['x', 'y'].map((name) => {
		const value = String(form.get(name) ?? '').trim();
		const number = value ? Number(value) : NaN;
		return number >= 0 && number <= 1 ? Math.round(number * 100) / 100 : null;
	});
	if (x === null || y === null) return 400;
	const { meta } = await env.DB.prepare(`UPDATE artists SET focus_x = ?3, focus_y = ?4, make_after = 0 WHERE ${own}`)
		.bind(id, userId, x, y)
		.run();
	return meta.changes ? 204 : 404;
}

/**
 * Deletes the images of bands that nobody watches. The rows go only after the images, so a failure is
 * tried again by the next run.
 */
export async function removePhotos(env: Env): Promise<void> {
	const { results } = await env.DB.prepare(
		'SELECT name FROM photos WHERE gone = 1 OR artist_id NOT IN (SELECT artist_id FROM watches) LIMIT 100',
	).all<{ name: string }>();
	if (!results.length) return;
	try {
		await env.IMAGES.delete(results.map(({ name }) => `${name}.jpg`));
	} catch (error) {
		console.log(`Deleting photos failed: ${error instanceof Error ? error.name : 'unknown'}`);
		return;
	}
	await env.DB.prepare('DELETE FROM photos WHERE name IN (SELECT value FROM json_each(?))')
		.bind(JSON.stringify(results.map(({ name }) => name)))
		.run();
}
