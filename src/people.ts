// The two people the app is for. Each is known by the Spotify account that they log in with.

export type Name = 'Rareș' | 'Paula';
/** `other.id` is null until the other person has logged in for the first time. */
export type Person = { name: Name; other: { name: Name; id: string | null } };

/** Which of the two this account is, and who the other one is. Null for any other account. */
export async function personOf(env: Env, userId: string): Promise<Person | null> {
	const row = await env.DB.prepare(
		`SELECT name, (SELECT spotify_id FROM people WHERE name <> own.name) AS other_id FROM people AS own WHERE spotify_id = ?`,
	)
		.bind(userId)
		.first<{ name: Name; other_id: string | null }>();
	return row && { name: row.name, other: { name: row.name === 'Rareș' ? 'Paula' : 'Rareș', id: row.other_id } };
}

/**
 * Gives an account that logs in the first free place, Rareș before Paula. False when it has none and
 * none is free. One statement, so that two new accounts cannot both take the same place.
 */
export async function admit(env: Env, userId: string): Promise<boolean> {
	await env.DB.prepare(
		`INSERT INTO people (name, spotify_id)
		SELECT name, ?1 FROM (SELECT 'Rareș' AS name, 1 AS turn UNION ALL SELECT 'Paula', 2)
		WHERE name NOT IN (SELECT name FROM people)
		ORDER BY turn LIMIT 1
		ON CONFLICT (spotify_id) DO NOTHING`,
	)
		.bind(userId)
		.run();
	return (await personOf(env, userId)) !== null;
}

/** Also true when all of them were removed since. `watch` notes it. */
export async function hasWatched(env: Env, userId: string): Promise<boolean> {
	return (await env.DB.prepare('SELECT 1 FROM has_watched WHERE user_id = ?').bind(userId).first()) !== null;
}
