// The photos of the bands: which of Spotify's addresses is kept, and asking for the missing ones.
// Only the address is stored here, never the image. See `versions.ts` for the stored versions.

import { accessToken } from './import';
import { read, SpotifyError } from './spotify';

/** A thumbnail is 48 CSS pixels, and the densest screens have 3 pixels for each. */
const SHARP = 144;
const IMAGE_HOST = 'i.scdn.co';

export type Image = { url?: string; width?: number | null; height?: number | null };

/** The address, if it is one on Spotify's image server. It is text from outside. */
export function imageAddress(url: string | undefined, hosts = [IMAGE_HOST]): string | null {
	if (!url || !URL.canParse(url)) return null;
	const { protocol, hostname, port, username, password, href } = new URL(url);
	return protocol === 'https:' && hosts.includes(hostname) && !port && !username && !password ? href : null;
}

/**
 * The smallest photo that is sharp enough, or else the largest. Without sizes, the first one,
 * because Spotify lists the widest first.
 */
export function photoOf(images: Image[] | undefined): string | null {
	const usable = (images ?? []).flatMap((image) => {
		const url = imageAddress(image.url);
		return url ? [{ url, side: Math.min(image.width ?? 0, image.height ?? 0) }] : [];
	});
	usable.sort((a, b) => b.side - a.side);
	return (usable.findLast((image) => image.side >= SHARP) ?? usable[0])?.url ?? null;
}

/** The largest, for the wide versions of a band without a header. Empty when there is none. */
function squareOf(images: Image[] | undefined): string {
	const side = (image: Image) => Math.min(image.width ?? 0, image.height ?? 0);
	const [largest] = (images ?? []).filter((image) => imageAddress(image.url)).sort((a, b) => side(b) - side(a));
	return imageAddress(largest?.url) ?? '';
}

export const PHOTOS_PER_RUN = 5;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** The clock runs every minute, so a shorter wait needs nothing written down. */
const RUN_MS = 60 * 1000;

/**
 * Asks Spotify for a few watched bands that lack a photo, one call each: the free plan limits the
 * calls of one run, and Spotify those of one app. A band is asked about again only after a while.
 */
export async function fetchPhotos(env: Env): Promise<void> {
	const now = Date.now();
	const { results: bands } = await env.DB.prepare(
		`SELECT id, spotify_id FROM artists
		WHERE (photo IS NULL OR square IS NULL) AND spotify_id IS NOT NULL AND photo_after <= ?
			AND EXISTS (SELECT 1 FROM watches WHERE artist_id = artists.id)
		ORDER BY photo IS NOT NULL, photo_after, id LIMIT ${PHOTOS_PER_RUN}`,
	)
		.bind(now)
		.all<{ id: number; spotify_id: string }>();
	if (!bands.length) return;
	const token = await anyToken(env);
	if (token === null) return;

	const asked: { id: number; photo: string | null; square: string | null; after: number }[] = [];
	let pause = token ? 0 : HOUR;
	for (const { id, spotify_id } of token ? bands : []) {
		try {
			const artist = await read<{ images?: Image[] }>(token, `/artists/${encodeURIComponent(spotify_id)}`);
			const photo = photoOf(artist.images);
			asked.push({ id, photo, square: squareOf(artist.images), after: photo ? 0 : now + 30 * DAY });
		} catch (error) {
			const status = error instanceof SpotifyError ? error.status : 0;
			if (error instanceof SpotifyError && [401, 403, 429].includes(status)) {
				// A rate limit says how long to wait. An exhausted quota does not, and lasts longer.
				pause = status !== 429 ? HOUR : error.wait === undefined ? DAY : error.wait * 1000;
				console.log(`Reading photos stopped with status ${status}`);
				break;
			}
			// An unknown ID will stay unknown. Anything else may pass.
			asked.push({ id, photo: null, square: null, after: now + (status === 400 || status === 404 ? 30 : 1) * DAY });
		}
	}

	await env.DB.prepare(
		`UPDATE artists SET photo = coalesce(photo, value ->> 'photo'), square = value ->> 'square', photo_after = value ->> 'after'
		FROM json_each(?) WHERE artists.id = value ->> 'id'`,
	)
		.bind(JSON.stringify(asked))
		.run();
	if (pause > RUN_MS) {
		await env.DB.prepare('UPDATE artists SET photo_after = ?1 WHERE (photo IS NULL OR square IS NULL) AND spotify_id IS NOT NULL AND photo_after < ?1')
			.bind(now + pause)
			.run();
	}
}

/**
 * Whether the address of a band without one may still come. A band for which Spotify has no photo waits
 * a month to be asked about again, and every other wait is a day at most.
 */
export const photoMayCome = (spotifyId: string | null, after: number) => spotifyId !== null && after <= Date.now() + DAY;

/**
 * For the page that waits: of each of these bands that the person watches, the address, empty when there
 * will be none, or null while it may still come. It only reads the database.
 */
export async function photoStates(env: Env, userId: string, ids: number[]): Promise<Record<number, string | null>> {
	const { results } = await env.DB.prepare(
		`SELECT id, spotify_id, photo, photo_after FROM watches JOIN artists ON id = artist_id
		WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`,
	)
		.bind(userId, JSON.stringify(ids))
		.all<{ id: number; spotify_id: string | null; photo: string | null; photo_after: number }>();
	return Object.fromEntries(
		results.map(({ id, spotify_id, photo, photo_after }) => [id, photo ?? (photoMayCome(spotify_id, photo_after) ? null : '')]),
	);
}

/** A token of whoever is connected. Null when nobody is, and empty when no login can be renewed. */
async function anyToken(env: Env): Promise<string | null> {
	const { results } = await env.DB.prepare('SELECT id FROM users').all<{ id: string }>();
	for (const { id } of results) {
		try {
			return await accessToken(env, id);
		} catch (error) {
			if (!(error instanceof SpotifyError)) throw error;
			console.log(`Renewing a login for photos failed with status ${error.status}`);
		}
	}
	return results.length ? '' : null;
}
