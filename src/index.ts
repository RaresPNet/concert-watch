import { startClaude } from './jobs';
import { connector } from './mcp';
import { importOf, importStep, restartImport, type Import } from './import';
import { connectPage, homeContent, page, progressText, type View } from './page';
import { cookie, endSessions, readCookie, sessionUser, startSession } from './session';
import { authorizeUrl, read, requestTokens, SpotifyError } from './spotify';

// The app answers here. The workers.dev address answers only the connector, every other host nothing.
const APP_HOST = 'raresp.net';
// A developer's computer: `npm run dev` presents requests under this address.
const LOCAL_HOST = '127.0.0.1';

const VIEWS = new Map<string, View>([
	['/concerts', 'Home'],
	['/concerts/bands', 'Bands'],
]);

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		// The login, its cookies and the connector's key never travel over plain http on the internet.
		const safe = url.protocol === 'https:' || url.hostname === LOCAL_HOST;
		const connectorHost = url.hostname.endsWith('.workers.dev') || url.hostname === LOCAL_HOST;
		if (connectorHost && url.pathname.startsWith('/mcp/')) {
			return (safe && (await connector(env, request, url.pathname.slice('/mcp/'.length)))) || notFound();
		}
		if (url.hostname !== APP_HOST && url.hostname !== LOCAL_HOST) return notFound();

		if (url.pathname === '/concerts/') {
			url.pathname = '/concerts';
			return Response.redirect(url.toString(), 301);
		}
		if (url.pathname === '/concerts/spotify/login') {
			if (safe) return login(env, url);
			url.protocol = 'https:';
			return Response.redirect(url.toString(), 301);
		}
		if (url.pathname === '/concerts/spotify/callback') {
			return safe && request.method === 'GET' ? callback(env, request, url) : notFound();
		}
		if (url.pathname === '/concerts/spotify/import') {
			if (!safe || request.method !== 'POST') return notFound();
			const userId = await sessionUser(env, request);
			return userId ? step(env, userId) : Response.json({ goto: '/concerts' }, { status: 401 });
		}

		const view = VIEWS.get(url.pathname);
		if (!view) return notFound();
		const userId = safe ? await sessionUser(env, request) : null;
		if (!userId) {
			const origin = safe ? '' : `https://${APP_HOST}`;
			return html(connectPage(`${origin}/concerts/spotify/login`, url.searchParams.get('problem')));
		}
		return html(page(view, view === 'Home' ? await homeContent(env, userId, await importOf(env, userId)) : ''));
	},

	// Every minute: see `crons` in wrangler.jsonc.
	async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
		await startClaude(env);
	},
} satisfies ExportedHandler<Env>;

const redirectUri = (url: URL) => `${url.origin}/concerts/spotify/callback`;

function login(env: Env, url: URL): Response {
	const state = crypto.randomUUID();
	return redirect(authorizeUrl(env, redirectUri(url), state), cookie(url, 'spotify_state', state, 600));
}

async function callback(env: Env, request: Request, url: URL): Promise<Response> {
	const state = url.searchParams.get('state');
	if (!state || state !== readCookie(request, 'spotify_state')) return redirect('/concerts?problem=failed');
	const code = url.searchParams.get('code');
	if (!code) return redirect('/concerts?problem=cancelled');

	let userId: string;
	try {
		const tokens = await requestTokens(env, { grant_type: 'authorization_code', code, redirect_uri: redirectUri(url) });
		// The first data request: here Spotify refuses an account it does not allow.
		({ id: userId } = await read<{ id: string }>(tokens.access_token, '/me'));
		await env.DB.prepare('INSERT OR REPLACE INTO users (id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)')
			.bind(userId, tokens.access_token, tokens.refresh_token, Date.now() + tokens.expires_in * 1000)
			.run();
	} catch (error) {
		if (!(error instanceof SpotifyError)) throw error;
		console.log(`Connecting Spotify failed with status ${error.status}`);
		return redirect(`/concerts?problem=${error.status === 403 ? 'refused' : 'failed'}`);
	}
	await restartImport(env, userId);
	return redirect('/concerts', await startSession(env, url, userId), cookie(url, 'spotify_state', '', 0));
}

/** Reads the next part of the library and tells the page what to do now. */
async function step(env: Env, userId: string): Promise<Response> {
	let state: Import;
	try {
		state = await importStep(env, userId);
	} catch (error) {
		if (!(error instanceof SpotifyError)) throw error;
		console.log(`Reading Spotify stopped with status ${error.status}`);
		if (error.wait) return Response.json({ wait: error.wait });
		if (error.status === 401 || error.status === 403) {
			await endSessions(env, userId);
			return Response.json({ goto: `/concerts?problem=${error.status === 403 ? 'refused' : 'expired'}` });
		}
		return Response.json({ message: 'Spotify cannot be read right now. Reload this page later to carry on.' });
	}
	return Response.json(state.phase === 'done' ? { goto: '/concerts' } : { text: progressText(state) });
}

function html(body: string): Response {
	return new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

function redirect(location: string, ...cookies: string[]): Response {
	const headers = new Headers({ location, 'cache-control': 'no-store' });
	for (const value of cookies) headers.append('set-cookie', value);
	return new Response(null, { status: 303, headers });
}

function notFound(): Response {
	return new Response('Not found', { status: 404 });
}
