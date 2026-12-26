import { approveAll, changeSources } from './sources';
import { brandFile } from './brand';
import { addTheirs, findArtist, setMuted, setVolume, unwatch, volumeOf, watch, watched } from './bands';
import { sendDigest } from './digest';
import { queueResearch, startClaude } from './jobs';
import { connector } from './mcp';
import { decideConcert, readPages } from './concerts';
import { importOf, importStep, restartImport, type Import } from './import';
import { admit, hasWatched, personOf, type Person } from './people';
import { fetchPhotos, photoStates } from './photos';
import { failed, fetchHeaders, recrop, removePhotos, servePhoto, toMake, upload } from './versions';
import { connectPage, page, progressText, waitText } from './page';
import { bandsPage, choosePage, homeContent, theirsPage, welcomePage } from './screens';
import { cookie, endSessions, readCookie, sessionUser, startSession } from './session';
import { authorizeUrl, read, requestTokens, SpotifyError } from './spotify';

// The app answers here. The workers.dev address answers only the connector, every other host nothing.
const APP_HOST = 'raresp.net';
// A developer's computer: `npm run dev` presents requests under this address.
const LOCAL_HOST = '127.0.0.1';

// A view answers with its page, or with null for one that this person does not have.
type View = (env: Env, userId: string, person: Person, query: URLSearchParams) => Promise<string | null>;

const VIEWS = new Map<string, View>([
	[
		'/concerts',
		async (env, userId, person) => {
			// Paula is welcomed until she watches her first band.
			if (person.name === 'Paula' && !(await hasWatched(env, userId))) return welcomePage(env, await importOf(env, userId));
			return page('Home', person, await homeContent(env, userId, person.other));
		},
	],
	['/concerts/bands', bandsPage],
	['/concerts/choose', choosePage],
	['/concerts/theirs', theirsPage],
	// Reads nothing from Spotify, for anyone.
	[
		'/concerts/paula',
		async (env, _userId, person, query) =>
			person.name === 'Rareș' ? welcomePage(env, query.has('done') ? null : PREVIEWED, true) : null,
	],
]);

// The reading as the preview shows it: at its start, with no numbers to make up.
const PREVIEWED = { phase: 'followed', saved_read: 0, saved_total: 0 } as Import;

// What a connected browser may change. Each takes a form and answers it.
const ACTIONS = new Map<string, (env: Env, userId: string, form: FormData) => Promise<Response>>([
	[
		'/concerts/choose',
		async (env, userId, form) => {
			await watch(env, userId, form);
			return redirect('/concerts/bands');
		},
	],
	['/concerts/choose/add', add],
	[
		'/concerts/theirs',
		async (env, userId, form) => {
			const otherId = (await personOf(env, userId))?.other.id;
			if (!otherId) return notFound();
			const id = Number(form.get('id'));
			const added = await addTheirs(env, userId, otherId, String(id));
			return redirect(added ? `/concerts/theirs?added=${id}#band-${id}` : '/concerts/theirs');
		},
	],
	[
		'/concerts/sync',
		async (env, userId) => {
			// A reading that is under way carries on.
			const state = await importOf(env, userId);
			if (!state || state.phase === 'done') await restartImport(env, userId);
			return redirect('/concerts/choose');
		},
	],
	[
		'/concerts/bands/volume',
		async (env, userId, form) => {
			const volume = volumeOf(form.get('volume'));
			if (volume === null) return new Response('Bad request', { status: 400 });
			const saved = await setVolume(env, userId, String(form.get('id')), volume);
			return saved ? new Response(null, { status: 204 }) : notFound();
		},
	],
	[
		'/concerts/bands/mute',
		async (env, userId, form) => {
			const muted = String(form.get('muted'));
			if (muted !== '0' && muted !== '1') return new Response('Bad request', { status: 400 });
			return (await setMuted(env, userId, String(form.get('id')), muted === '1')) ? new Response(null, { status: 204 }) : notFound();
		},
	],
	['/concerts/bands/photos/crop', async (env, userId, form) => new Response(null, { status: await recrop(env, userId, form) })],
	[
		'/concerts/bands/photos/failed',
		async (env, userId, form) => {
			const header = form.get('header');
			await failed(env, userId, Number(form.get('id')), header === null ? null : String(header), form.has('upload'));
			return new Response(null, { status: 204 });
		},
	],
	[
		'/concerts/bands/remove',
		async (env, userId, form) => {
			await unwatch(env, userId, String(form.get('id')));
			return new Response(null, { status: 204 });
		},
	],
	[
		'/concerts/bands/sources',
		async (env, userId, form) => {
			const said = await changeSources(env, userId, form);
			if (!said) return notFound();
			const id = Number(form.get('id'));
			// After "Add source" the field takes the focus. A browser does not do that for an address with an anchor.
			if (form.get('do') === 'add') return backToBands(form, { said, open: String(id), add: '1' });
			return backToBands(form, { said, open: String(id) }, `#band-${id}`);
		},
	],
	[
		'/concerts/bands/dates',
		async (env, userId, form) => {
			const said = !(await decideConcert(env, userId, form)) ? 'changed' : form.get('do') === 'check-now' ? 'checking' : 'decided';
			const id = Number(form.get('id'));
			return backToBands(form, { said, open: String(id) }, `#band-${id}`);
		},
	],
	[
		'/concerts/bands/approve-all',
		async (env, userId, form) => backToBands(form, { said: 'all', count: String(await approveAll(env, userId, form)) }),
	],
]);

// Plain forms, so the browser shows whatever comes back.
const FORMS = new Set(['/concerts/choose', '/concerts/theirs', '/concerts/sync', '/concerts/bands/sources', '/concerts/bands/dates', '/concerts/bands/approve-all']);

/** The Bands page again, with the filter that the form was on. */
function backToBands(form: FormData, query: Record<string, string>, anchor = ''): Response {
	const filter = String(form.get('show'));
	const show: Record<string, string> = filter === 'review' || filter === 'common' ? { show: filter } : {};
	return redirect(`/concerts/bands?${new URLSearchParams({ ...show, ...query })}${anchor}`);
}

export default {
	async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		// The connector's key never travels over plain http on the internet.
		const safe = url.protocol === 'https:' || url.hostname === LOCAL_HOST;
		const connectorHost = url.hostname.endsWith('.workers.dev') || url.hostname === LOCAL_HOST;
		if (connectorHost && url.pathname.startsWith('/mcp/')) {
			return (safe && (await connector(env, request, url.pathname.slice('/mcp/'.length)))) || notFound();
		}
		if (url.hostname !== APP_HOST && url.hostname !== LOCAL_HOST) return notFound();

		// Nor the login and its cookies: the app is only there over https. 308 keeps the method.
		if (url.hostname === APP_HOST && url.protocol === 'http:') {
			url.protocol = 'https:';
			return Response.redirect(url.toString(), 308);
		}
		if (url.pathname.endsWith('/') && VIEWS.has(url.pathname.slice(0, -1))) {
			url.pathname = url.pathname.slice(0, -1);
			return Response.redirect(url.toString(), 301);
		}
		// The logo and the tab icon. Without a login: the page that asks for one has the icon too.
		const file = brandFile(url.pathname);
		if (file) return file;
		if (url.pathname === '/concerts/spotify/login') return login(env, url);
		if (url.pathname === '/concerts/spotify/callback') {
			return request.method === 'GET' ? callback(env, request, url) : notFound();
		}
		if (url.pathname === '/concerts/spotify/import') {
			if (request.method !== 'POST') return notFound();
			const userId = await sessionUser(env, request);
			return userId ? step(env, userId) : Response.json({ goto: '/concerts' }, { status: 401 });
		}

		// Without a login: emails show these.
		if (url.pathname.startsWith('/concerts/photos/')) return (await servePhoto(env, request, url.pathname)) || notFound();
		// Its body is the image, not a form.
		if (url.pathname === '/concerts/bands/photos/upload') {
			if (request.method !== 'POST' || request.headers.get('origin') !== url.origin) return notFound();
			const userId = await sessionUser(env, request);
			if (!userId) return Response.json({ goto: '/concerts' }, { status: 401 });
			const stored = upload(env, userId, request, url.searchParams);
			// Also when the browser ends the request, so that an image that has arrived is kept.
			ctx?.waitUntil(stored);
			return stored;
		}
		if (url.pathname === '/concerts/bands/photos/missing') {
			if (request.method !== 'GET') return notFound();
			const userId = await sessionUser(env, request);
			if (!userId) return Response.json({ goto: '/concerts' }, { status: 401 });
			const only = url.searchParams.get('id');
			return Response.json(await toMake(env, userId, only === null ? null : Number(only) || 0), { headers: { 'cache-control': 'no-store' } });
		}

		// Changes nothing, and no other site can read the answer, so the origin is not asked for.
		if (url.pathname === '/concerts/bands/photos') {
			if (request.method !== 'GET') return notFound();
			const userId = await sessionUser(env, request);
			if (!userId) return Response.json({ goto: '/concerts' }, { status: 401 });
			const ids = url.searchParams.getAll('id').map(Number).filter(Number.isSafeInteger);
			return Response.json(await photoStates(env, userId, ids), { headers: { 'cache-control': 'no-store' } });
		}

		const action = request.method === 'POST' && ACTIONS.get(url.pathname);
		if (action) {
			// The browser says which site the form is on. No other site may change anything.
			if (request.headers.get('origin') !== url.origin) return notFound();
			const userId = await sessionUser(env, request);
			if (!userId) {
				if (FORMS.has(url.pathname)) return redirect('/concerts');
				return Response.json({ goto: '/concerts' }, { status: 401 });
			}
			return action(env, userId, await request.formData());
		}

		const view = VIEWS.get(url.pathname);
		if (!view) return notFound();
		const userId = await sessionUser(env, request);
		if (!userId) return html(connectPage('/concerts/spotify/login', url.searchParams.get('problem')));
		// A session only counts when its account is one of the two.
		const body = await view(env, userId, (await personOf(env, userId))!, url.searchParams);
		return body === null ? notFound() : html(body);
	},

	// Every minute: see `crons` in wrangler.jsonc.
	async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
		// Bands can be watched without a job: those chosen before research existed.
		await queueResearch(env).run();
		await startClaude(env);
		// After the rest: a page can take longer than a run may take. It is not opened again right away.
		const opened = await readPages(env);
		// Only in a run that opened no page, which has the computing time for it.
		if (!opened) await sendDigest(env);
		await removePhotos(env);
		// Also only then: a run has 10 ms of computing time and 50 calls.
		if (!opened) await fetchHeaders(env);
		// Last, so that nothing else waits for Spotify.
		await fetchPhotos(env);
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
		// Before anything is written: of any other account, nothing is kept, not even in the log.
		if (!(await admit(env, userId))) return redirect('/concerts?problem=other', cookie(url, 'spotify_state', '', 0));
		await env.DB.prepare('INSERT OR REPLACE INTO users (id, access_token, refresh_token, expires_at) VALUES (?, ?, ?, ?)')
			.bind(userId, tokens.access_token, tokens.refresh_token, Date.now() + tokens.expires_in * 1000)
			.run();
	} catch (error) {
		if (!(error instanceof SpotifyError)) throw error;
		console.log(`Connecting Spotify failed with status ${error.status}`);
		return redirect(`/concerts?problem=${error.status === 403 ? 'refused' : 'failed'}`);
	}
	await restartImport(env, userId);
	// With bands, Home shows them, so the reading is shown where bands are chosen.
	const next = (await watched(env, userId)).length ? '/concerts/choose' : '/concerts';
	return redirect(next, await startSession(env, url, userId), cookie(url, 'spotify_state', '', 0));
}

/** Reads the next part of the library and tells the page what to do now. */
async function step(env: Env, userId: string): Promise<Response> {
	let state: Import;
	try {
		state = await importStep(env, userId);
	} catch (error) {
		if (!(error instanceof SpotifyError)) throw error;
		console.log(`Reading Spotify stopped with status ${error.status}`);
		if (error.wait) return Response.json({ wait: error.wait, text: waitText(error.wait) });
		return (
			(await disconnected(env, userId, error)) ??
			Response.json({ message: 'Spotify cannot be read right now. Reload this page later to carry on.' })
		);
	}
	if (state.phase !== 'done') {
		// With the numbers for the bar on the welcome page, once the total is known.
		const share = state.saved_total ? { read: state.saved_read, total: state.saved_total } : {};
		return Response.json({ text: progressText(state), ...share });
	}
	// The first time, all suggestions are offered. After that, only what is new.
	const again = await env.DB.prepare(
		'SELECT 1 FROM offered WHERE user_id = ?1 UNION ALL SELECT 1 FROM watches WHERE user_id = ?1 LIMIT 1',
	)
		.bind(userId)
		.first();
	return Response.json({ goto: again ? '/concerts/choose?new' : '/concerts/choose' });
}

async function add(env: Env, userId: string, form: FormData): Promise<Response> {
	try {
		return Response.json(await findArtist(env, userId, String(form.get('name') ?? '')));
	} catch (error) {
		if (!(error instanceof SpotifyError)) throw error;
		console.log(`Searching Spotify failed with status ${error.status}`);
		const message = error.wait ? 'Spotify is busy. Try again in a moment.' : 'Spotify cannot be read right now.';
		return (await disconnected(env, userId, error)) ?? Response.json({ message });
	}
}

/** Ends the connection when Spotify no longer accepts it, and says where the page goes then. */
async function disconnected(env: Env, userId: string, error: SpotifyError): Promise<Response | null> {
	if (error.status !== 401 && error.status !== 403) return null;
	await endSessions(env, userId);
	return Response.json({ goto: `/concerts?problem=${error.status === 403 ? 'refused' : 'expired'}` });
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
