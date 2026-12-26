// Secrets are not in wrangler.jsonc, so `wrangler types` does not know them.
interface Env {
	SPOTIFY_CLIENT_ID: string;
	SPOTIFY_CLIENT_SECRET: string;
	/** The key in the connector's address. */
	MCP_AUTH_TOKEN: string;
	/** Where and with what the Claude task is started. */
	CLAUDE_TASK_URL: string;
	CLAUDE_TASK_TOKEN: string;
	/** Where the daily email of Rareș and of Paula goes, and the address it comes from. */
	OWNER_EMAIL: string;
	PAULA_EMAIL?: string;
	DIGEST_FROM_ADDRESS: string;
	/** The key of the service that finds header images. Without it, none is asked for. */
	RAPIDAPI_KEY?: string;
	/** What Paula reads on her first visit. Private. Without it, her page has no message. */
	WELCOME_MESSAGE?: string;
}

// Imported files arrive as their bytes: see `rules` in wrangler.jsonc.
declare module '*.png' {
	const data: ArrayBuffer;
	export default data;
}
declare module '*.webp' {
	const data: ArrayBuffer;
	export default data;
}
declare module '*.ico' {
	const data: ArrayBuffer;
	export default data;
}
