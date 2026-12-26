// The cookies, and the one thing that says who is looking: a login made through Spotify.

const SESSION_SECONDS = 180 * 24 * 60 * 60;

export function readCookie(request: Request, name: string): string | undefined {
	const match = request.headers.get('cookie')?.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
	return match?.[1];
}

/** `Secure` everywhere except on a developer's computer, which has no https. */
export function cookie(url: URL, name: string, value: string, seconds: number): string {
	const secure = url.protocol === 'https:' ? '; Secure' : '';
	return `${name}=${value}; Path=/concerts; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`;
}

export async function startSession(env: Env, url: URL, userId: string): Promise<string> {
	const token = crypto.randomUUID() + crypto.randomUUID();
	await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
		.bind(await hash(token), userId, Date.now() + SESSION_SECONDS * 1000)
		.run();
	return cookie(url, 'session', token, SESSION_SECONDS);
}

/** The Spotify ID of who is logged in. Only the two people can be. */
export async function sessionUser(env: Env, request: Request): Promise<string | null> {
	const token = readCookie(request, 'session');
	if (!token) return null;
	return env.DB.prepare('SELECT user_id FROM sessions JOIN people ON spotify_id = user_id WHERE token_hash = ? AND expires_at > ?')
		.bind(await hash(token), Date.now())
		.first<string>('user_id');
}

export async function endSessions(env: Env, userId: string): Promise<void> {
	await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
}

export async function hash(token: string): Promise<string> {
	const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
	return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
