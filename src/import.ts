// Reads one library in small steps. A free Worker may make 50 outgoing calls and use 10 ms of
// processing per request, so the page asks for one step after another until the phase is "done".

import { photoOf, type Image } from './photos';
import { read, requestTokens, SpotifyError } from './spotify';

export const PAGES_PER_STEP = 4;

export type Import = {
	step: number;
	phase: 'followed' | 'top' | 'saved' | 'done';
	cursor: string;
	saved_read: number;
	saved_total: number;
	year_ranks: number | null;
	year_total: number | null;
	half_ranks: number | null;
	half_total: number | null;
};

type Artist = { id: string | null; name: string };
type Listed = Artist & { id: string; images?: Image[] };
type Found = { id: string; name: string; followed?: 1; year?: number; half?: number; saved?: 1; photo?: string | null };
type Followed = { artists: { items: Listed[]; cursors: { after: string | null } | null } };
type Top = { items: Listed[]; total: number };
type Saved = { items: { track: { artists: Artist[] } | null }[]; total: number; next: string | null };

export function importOf(env: Env, userId: string): Promise<Import | null> {
	return env.DB.prepare('SELECT * FROM imports WHERE user_id = ?').bind(userId).first<Import>();
}

// The artists that are suggested to choose from.
export const SUGGESTED = '(followed = 1 OR year_rank IS NOT NULL OR half_rank IS NOT NULL)';

/**
 * Starts over: what an earlier reading found is thrown away. What a complete one suggested is noted
 * first. After one that stopped half way, the earlier note stays.
 */
export async function restartImport(env: Env, userId: string): Promise<void> {
	const complete = "EXISTS (SELECT 1 FROM imports WHERE user_id = ?1 AND phase = 'done')";
	await env.DB.batch([
		env.DB.prepare(`DELETE FROM offered WHERE user_id = ?1 AND ${complete}`).bind(userId),
		env.DB.prepare(
			`INSERT INTO offered SELECT user_id, artist_id FROM spotify_artists WHERE user_id = ?1 AND ${SUGGESTED} AND ${complete}`,
		).bind(userId),
		env.DB.prepare('DELETE FROM spotify_artists WHERE user_id = ?').bind(userId),
		env.DB.prepare('INSERT OR REPLACE INTO imports (user_id) VALUES (?)').bind(userId),
	]);
}

export async function importStep(env: Env, userId: string): Promise<Import> {
	const state = (await importOf(env, userId))!;
	if (state.phase === 'done') return state;
	const token = await accessToken(env, userId);
	const next = { ...state, step: state.step + 1 };
	const found: Found[] = [];

	if (state.phase === 'followed') {
		for (let page = 0; page < PAGES_PER_STEP && next.phase === 'followed'; page++) {
			const after = next.cursor ? `&after=${encodeURIComponent(next.cursor)}` : '';
			const { artists } = await read<Followed>(token, `/me/following?type=artist&limit=50${after}`);
			for (const { id, name, images } of artists.items) found.push({ id, name, followed: 1, photo: photoOf(images) });
			next.cursor = artists.cursors?.after ?? '';
			if (!next.cursor) next.phase = 'top';
		}
	} else if (state.phase === 'top') {
		for (const [range, key] of [['long_term', 'year'], ['medium_term', 'half']] as const) {
			// Counted by artist, so that a repeated second page cannot pass for ranks 51 to 100.
			const seen = new Set<string>();
			for (const offset of [0, 50]) {
				const path = `/me/top/artists?time_range=${range}&limit=50&offset=${offset}`;
				const top = await read<Top>(token, path).catch((error) => {
					// A refused second page means that Spotify stops at 50.
					if (offset && error instanceof SpotifyError && error.status === 400) return null;
					throw error;
				});
				if (!top) continue;
				if (!offset) next[`${key}_total`] = top.total;
				for (const { id, name, images } of top.items) {
					if (seen.has(id)) continue;
					seen.add(id);
					found.push({ id, name, [key]: seen.size, photo: photoOf(images) });
				}
			}
			next[`${key}_ranks`] = seen.size;
		}
		next.phase = 'saved';
	} else {
		for (let page = 0; page < PAGES_PER_STEP && next.phase === 'saved'; page++) {
			// With a market, Spotify leaves out long country lists, which keeps the pages small.
			const saved = await read<Saved>(token, `/me/tracks?limit=50&offset=${next.saved_read}&market=RO`);
			for (const { track } of saved.items) {
				// Every credited artist counts. Local files have artists without an ID.
				for (const { id, name } of track?.artists ?? []) if (id) found.push({ id, name, saved: 1 });
			}
			next.saved_read += saved.items.length;
			next.saved_total = saved.total;
			if (!saved.next) next.phase = 'done';
		}
	}

	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO spotify_artists (user_id, artist_id, name, followed, year_rank, half_rank, saved_songs, photo)
			SELECT ?1, value ->> 'id', value ->> 'name', coalesce(value ->> 'followed', 0),
				value ->> 'year', value ->> 'half', coalesce(value ->> 'saved', 0), value ->> 'photo'
			FROM json_each(?2)
			WHERE EXISTS (SELECT 1 FROM imports WHERE user_id = ?1 AND step = ?3)
			ON CONFLICT (user_id, artist_id) DO UPDATE SET
				followed = max(followed, excluded.followed),
				year_rank = coalesce(year_rank, excluded.year_rank),
				half_rank = coalesce(half_rank, excluded.half_rank),
				saved_songs = saved_songs + excluded.saved_songs,
				photo = coalesce(photo, excluded.photo)`,
		).bind(userId, JSON.stringify(found), state.step),
		env.DB.prepare(
			`UPDATE imports SET step = ?, phase = ?, cursor = ?, saved_read = ?, saved_total = ?,
				year_ranks = ?, year_total = ?, half_ranks = ?, half_total = ?
			WHERE user_id = ? AND step = ?`,
		).bind(
			next.step, next.phase, next.cursor, next.saved_read, next.saved_total,
			next.year_ranks, next.year_total, next.half_ranks, next.half_total, userId, state.step,
		),
	]);
	return next;
}

export async function accessToken(env: Env, userId: string): Promise<string> {
	const user = (await env.DB.prepare('SELECT * FROM users WHERE id = ?')
		.bind(userId)
		.first<{ access_token: string; refresh_token: string; expires_at: number }>())!;
	if (user.expires_at > Date.now() + 60_000) return user.access_token;
	const tokens = await requestTokens(env, { grant_type: 'refresh_token', refresh_token: user.refresh_token }).catch(
		(error) => {
			// Spotify refuses a refresh token after six months, or once access is withdrawn.
			if (error instanceof SpotifyError && error.status === 400) throw new SpotifyError(401);
			throw error;
		},
	);
	await env.DB.prepare('UPDATE users SET access_token = ?, refresh_token = ?, expires_at = ? WHERE id = ?')
		.bind(tokens.access_token, tokens.refresh_token ?? user.refresh_token, Date.now() + tokens.expires_in * 1000, userId)
		.run();
	return tokens.access_token;
}
