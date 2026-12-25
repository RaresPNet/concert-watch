import { page, type View } from './page';

// Every other host, the workers.dev address among them, gets "not found".
// `wrangler dev` presents requests as raresp.net because of the route; the other two cover other local tools.
const APP_HOSTS = new Set(['raresp.net', '127.0.0.1', 'localhost']);

const VIEWS = new Map<string, View>([
	['/concerts', 'Home'],
	['/concerts/bands', 'Bands'],
]);

export default {
	fetch(request: Request): Response {
		const url = new URL(request.url);
		if (!APP_HOSTS.has(url.hostname)) return notFound();

		if (url.pathname === '/concerts/') {
			url.pathname = '/concerts';
			return Response.redirect(url.toString(), 301);
		}

		const view = VIEWS.get(url.pathname);
		if (!view) return notFound();
		return new Response(page(view), { headers: { 'content-type': 'text/html; charset=utf-8' } });
	},
} satisfies ExportedHandler<Env>;

function notFound(): Response {
	return new Response('Not found', { status: 404 });
}
