// Placeholder so that the build has something to check. The first loop issue replaces it.
export default {
	fetch(): Response {
		return new Response('Nothing here yet.', { status: 404 });
	},
} satisfies ExportedHandler<Env>;
