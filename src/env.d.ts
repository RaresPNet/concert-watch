// Secrets are not in wrangler.jsonc, so `wrangler types` does not know them.
interface Env {
	SPOTIFY_CLIENT_ID: string;
	SPOTIFY_CLIENT_SECRET: string;
}
