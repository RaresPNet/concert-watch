import { page, type View } from './page';

// Every other host, the workers.dev address among them, gets "not found".
// On a developer's computer, `wrangler dev` presents requests as this host because of the route.
const APP_HOST = 'raresp.net';

const VIEWS = new Map<string, View>([
	['/concerts', 'Home'],
	['/concerts/bands', 'Bands'],
]);

export default {
	fetch(request: Request): Response {
		const url = new URL(request.url);
		if (url.hostname !== APP_HOST) return notFound();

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
