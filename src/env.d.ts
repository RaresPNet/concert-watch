// Secrets are not in wrangler.jsonc, so `wrangler types` does not know them.
interface Env {
	SPOTIFY_CLIENT_ID: string;
	SPOTIFY_CLIENT_SECRET: string;
	/** The key in the connector's address. */
	MCP_AUTH_TOKEN: string;
	/** Where and with what the Claude task is started. */
	CLAUDE_TASK_URL: string;
	CLAUDE_TASK_TOKEN: string;
}
