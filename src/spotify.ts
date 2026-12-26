// The calls to Spotify. https://developer.spotify.com/documentation/web-api

const SCOPES = 'user-follow-read user-top-read user-library-read';

export type Tokens = { access_token: string; refresh_token?: string; expires_in: number };

export class SpotifyError extends Error {
	constructor(
		readonly status: number,
		/** Seconds to wait before asking again, when Spotify is only rate limiting. */
		readonly wait?: number,
	) {
		super(`Spotify answered ${status}`);
	}
}

export function authorizeUrl(env: Env, redirectUri: string, state: string): string {
	const query = new URLSearchParams({
		client_id: env.SPOTIFY_CLIENT_ID,
		response_type: 'code',
		redirect_uri: redirectUri,
		scope: SCOPES,
		state,
	});
	return `https://accounts.spotify.com/authorize?${query}`;
}

/** A call that gets no answer counts as refused, with the status 0. */
const call = (address: string, init: RequestInit) =>
	fetch(address, init).catch(() => {
		throw new SpotifyError(0);
	});

export async function requestTokens(env: Env, form: Record<string, string>): Promise<Tokens> {
	const response = await call('https://accounts.spotify.com/api/token', {
		method: 'POST',
		headers: { authorization: `Basic ${btoa(`${env.SPOTIFY_CLIENT_ID}:${env.SPOTIFY_CLIENT_SECRET}`)}` },
		body: new URLSearchParams(form),
	});
	if (!response.ok) throw new SpotifyError(response.status);
	return response.json();
}

export async function read<T>(accessToken: string, path: string): Promise<T> {
	const response = await call(`https://api.spotify.com/v1${path}`, {
		headers: { authorization: `Bearer ${accessToken}` },
	});
	if (response.ok) return response.json();
	// An exhausted quota also answers 429, but waiting a few seconds does not help there.
	const quota = response.status === 429 && (await response.text()).includes('QUOTA_EXCEEDED');
	const wait = response.status === 429 && !quota ? Number(response.headers.get('retry-after')) || 5 : undefined;
	throw new SpotifyError(response.status, wait);
}
