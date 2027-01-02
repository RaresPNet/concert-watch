// The bands people watch, and the artists they can choose from.

import { accessToken, SUGGESTED } from './import';
import { queueResearch } from './jobs';
import { personOf } from './people';
import { photoOf, type Image } from './photos';
import { read } from './spotify';
import { ADDED_VOLUME, startingVolume } from './volume';

export type Suggestion = {
	spotify_id: string;
	name: string;
	followed: number;
	year_rank: number | null;
	half_rank: number | null;
	saved_songs: number;
	volume: number;
	photo: string | null;
};
export type Band = { id: number; spotify_id: string | null; name: string; volume: number; muted: number; photo: string | null; photo_after: number };
/** `shared`: the other person watches it. `release`: its newest, which tells artists of one name apart. */
export type Candidate = { id: string; name: string; volume: number; photo?: string; shared?: true; release?: string };

const byLoudness = (a: { volume: number; name: string }, b: { volume: number; name: string }) =>
	b.volume - a.volume || a.name.localeCompare(b.name);

/**
 * Followed and most played artists that are not watched yet, loudest first. With `onlyNew`, only
 * those that the reading before the last one did not suggest.
 */
export async function suggestions(env: Env, userId: string, onlyNew = false): Promise<Suggestion[]> {
	const { results } = await env.DB.prepare(
		`SELECT artist_id AS spotify_id, name, followed, year_rank, half_rank, saved_songs, photo FROM spotify_artists
		WHERE user_id = ?1 AND ${SUGGESTED}
			AND NOT (?2 AND artist_id IN (SELECT artist_id FROM offered WHERE user_id = ?1))
			AND artist_id NOT IN (
				SELECT spotify_id FROM artists JOIN watches ON watches.artist_id = artists.id
				WHERE watches.user_id = ?1 AND spotify_id IS NOT NULL
			)`,
	)
		.bind(userId, Number(onlyNew))
		.all<Omit<Suggestion, 'volume'>>();
	return results
		.map((row) => ({ ...row, volume: startingVolume(row.saved_songs, row.year_rank, row.half_rank) }))
		.sort(byLoudness);
}

export async function watched(env: Env, userId: string): Promise<Band[]> {
	const { results } = await env.DB.prepare(
		'SELECT id, spotify_id, name, volume, muted, photo, photo_after FROM watches JOIN artists ON id = artist_id WHERE user_id = ?',
	)
		.bind(userId)
		.all<Band>();
	return results.sort(byLoudness);
}

/** A volume from a form, or null when it is not a whole number from 0 to 100. */
export function volumeOf(value: unknown): number | null {
	return typeof value === 'string' && /^\d{1,3}$/.test(value) && Number(value) <= 100 ? Number(value) : null;
}

/**
 * Starts watching the ticked bands. Each comes with the volume it was offered at (`was`), so that a
 * moved slider is known. A band that is already watched stays as it is. Each new band gets a
 * research job.
 */
export async function watch(env: Env, userId: string, form: FormData): Promise<void> {
	const picked = form.getAll('pick').flatMap((id) => {
		const name = String(form.get(`name:${id}`) ?? '').trim().slice(0, 200);
		const volume = volumeOf(form.get(`volume:${id}`));
		if (!name || volume === null) return [];
		return [{ id: String(id), name, volume, hand: Number(volume !== volumeOf(form.get(`was:${id}`))) }];
	});
	const json = JSON.stringify(picked);
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO artists (spotify_id, name, photo)
			SELECT value ->> 'id', value ->> 'name',
				(SELECT photo FROM spotify_artists WHERE user_id = ?1 AND artist_id = value ->> 'id')
			FROM json_each(?2)
			WHERE true ON CONFLICT (spotify_id) DO NOTHING`,
		).bind(userId, json),
		env.DB.prepare(
			`INSERT INTO watches (user_id, artist_id, volume, set_by_hand)
			SELECT ?1, artists.id, value ->> 'volume', value ->> 'hand'
			FROM json_each(?2) JOIN artists ON artists.spotify_id = value ->> 'id'
			WHERE true ON CONFLICT DO NOTHING`,
		).bind(userId, json),
		env.DB.prepare(
			'INSERT INTO has_watched SELECT ?1 WHERE EXISTS (SELECT 1 FROM watches WHERE user_id = ?1) ON CONFLICT DO NOTHING',
		).bind(userId),
		queueResearch(env),
	]);
}

/**
 * Starts watching a band of the other person, at the volume that the own listening gives. False when
 * they do not watch it, so nothing was saved.
 */
export async function addTheirs(env: Env, userId: string, otherId: string, id: string): Promise<boolean> {
	const own = await env.DB.prepare(
		`SELECT saved_songs, year_rank, half_rank FROM spotify_artists
		WHERE user_id = ? AND artist_id = (SELECT spotify_id FROM artists WHERE id = ?)`,
	)
		.bind(userId, id)
		.first<{ saved_songs: number; year_rank: number | null; half_rank: number | null }>();
	const volume = own ? startingVolume(own.saved_songs, own.year_rank, own.half_rank) : ADDED_VOLUME;
	const [{ meta }] = await env.DB.batch([
		// One statement, so that a band that they have just removed cannot be taken.
		env.DB.prepare(
			`INSERT INTO watches (user_id, artist_id, volume, set_by_hand)
			SELECT ?1, artist_id, ?2, 0 FROM watches WHERE user_id = ?3 AND artist_id = ?4
			ON CONFLICT DO NOTHING`,
		).bind(userId, volume, otherId, id),
		env.DB.prepare(
			'INSERT INTO has_watched SELECT ?1 WHERE EXISTS (SELECT 1 FROM watches WHERE user_id = ?1) ON CONFLICT DO NOTHING',
		).bind(userId),
		queueResearch(env),
	]);
	return meta.changes > 0;
}

/** False when the band is not watched, so nothing was saved. */
export async function setVolume(env: Env, userId: string, id: string, volume: number): Promise<boolean> {
	const { meta } = await env.DB.prepare('UPDATE watches SET volume = ?, set_by_hand = 1 WHERE user_id = ? AND artist_id = ?')
		.bind(volume, userId, id)
		.run();
	return meta.changes > 0;
}

/** Mutes a band for one person, or ends that. The volume stays. False when the band is not watched. */
export async function setMuted(env: Env, userId: string, id: string, muted: boolean): Promise<boolean> {
	const { meta } = await env.DB.prepare('UPDATE watches SET muted = ? WHERE user_id = ? AND artist_id = ?')
		.bind(Number(muted), userId, id)
		.run();
	return meta.changes > 0;
}

/** The volume that decides how often each band is checked. A band that everyone muted is not in it. */
export async function loudness(env: Env): Promise<Map<number, number>> {
	const { results } = await env.DB.prepare('SELECT artist_id, max(volume) AS volume FROM watches WHERE muted = 0 GROUP BY artist_id').all<{
		artist_id: number;
		volume: number;
	}>();
	return new Map(results.map((row) => [row.artist_id, row.volume]));
}

export async function unwatch(env: Env, userId: string, id: string): Promise<void> {
	// When nobody watches the band any more, its stored photos are marked here and deleted by the clock.
	// Added again, it starts anew.
	const unwatched = 'NOT EXISTS (SELECT 1 FROM watches WHERE artist_id = ?1)';
	await env.DB.batch([
		env.DB.prepare('DELETE FROM watches WHERE user_id = ? AND artist_id = ?').bind(userId, id),
		env.DB.prepare(`UPDATE photos SET gone = 1 WHERE artist_id = ?1 AND ${unwatched}`).bind(id),
		env.DB.prepare(`UPDATE artists SET use_square = 0, focus_x = 0.5, focus_y = 0.35, make_after = 0 WHERE id = ?1 AND ${unwatched}`).bind(id),
	]);
}

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** Each artist with its newest release, as "Title (year)". One that Spotify does not give is left out. */
function withReleases(token: string, artists: Candidate[]): Promise<Candidate[]> {
	return Promise.all(
		artists.map(async (artist) => {
			try {
				// Spotify gives at most 10. Albums and singles only: the others are mostly other people's.
				const { items } = await read<{ items: { name: string; release_date: string }[] }>(
					token,
					`/artists/${artist.id}/albums?include_groups=album,single&limit=10`,
				);
				const [newest] = items.sort((a, b) => b.release_date.localeCompare(a.release_date));
				return newest ? { ...artist, release: `${newest.name} (${newest.release_date.slice(0, 4)})` } : artist;
			} catch {
				// The choice is still offered, with its photo and its link.
				return artist;
			}
		}),
	);
}

/**
 * What to do about a typed name: add one artist, choose among several, or say why not. Names that
 * differ in an accent are different names.
 */
export async function findArtist(
	env: Env,
	userId: string,
	typed: string,
): Promise<{ add: Candidate } | { choices: Candidate[]; message?: string } | { message: string }> {
	const name = typed.trim().slice(0, 100);
	if (!name) return { message: 'Type the name of a band.' };
	const bands = await watched(env, userId);
	const token = await accessToken(env, userId);
	// Spotify gives at most 10 results for a search.
	const query = new URLSearchParams({ q: name, type: 'artist', limit: '10' });
	const { artists } = await read<{ artists: { items: { id: string; name: string; images?: Image[] }[] } }>(token, `/search?${query}`);
	const watchedAs = new Map(bands.map((band) => [band.spotify_id, band.name]));
	const otherId = (await personOf(env, userId))?.other.id;
	const theirs = new Set(otherId ? (await watched(env, otherId)).map((band) => band.spotify_id) : []);
	const candidates = artists.items
		.filter((artist) => !watchedAs.has(artist.id))
		.map((artist): Candidate => {
			const photo = photoOf(artist.images);
			return { id: artist.id, name: artist.name, volume: ADDED_VOLUME, ...(photo && { photo }), ...(theirs.has(artist.id) && { shared: true }) };
		});
	const known = bands.find((band) => same(band.name, name));
	const exact = candidates.filter((candidate) => same(candidate.name, name));
	if (exact.length === 1 && !known) return { add: exact[0] };
	if (exact.length) {
		const message = known
			? `You already watch one ${known.name}. Spotify has another artist of that name.`
			: `Spotify has ${exact.length} artists called ${exact[0].name}. Which one?`;
		return { message, choices: await withReleases(token, exact) };
	}
	if (known) return { message: `You already watch ${known.name}.` };
	if (candidates.length) return { choices: candidates.slice(0, 5) };
	const [first] = artists.items;
	return { message: first ? `You already watch ${watchedAs.get(first.id)}.` : 'Spotify knows no artist by that name.' };
}
