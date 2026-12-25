import type { Import } from './import';

export type View = 'Home' | 'Bands';

const LINKS: [View, string][] = [
	['Home', '/concerts'],
	['Bands', '/concerts/bands'],
];

export function page(view: View, content: string): string {
	const links = LINKS.map(([name, path]) => `<a href="${path}"${name === view ? ' aria-current="page"' : ''}>${name}</a>`);
	return shell(
		view,
		`<header>
<p class="greeting">Hello, Rareș</p>
<nav>${links.join('')}</nav>
</header>
<main>
<p class="status">Spotify connected</p>
${content}</main>`,
	);
}

// Looked up by the `problem` in the address, so nothing from the address reaches the page.
const PROBLEMS = new Map([
	['refused', 'Spotify does not allow this account to use this app. Nothing was read.'],
	['cancelled', 'Spotify was not connected.'],
	['failed', 'Connecting to Spotify did not work. Please try again.'],
	['expired', 'Your Spotify login has expired. Connect again. Watching carries on meanwhile.'],
]);

/** The first visit, and all that anyone sees without a connection. */
export function connectPage(loginHref: string, problem: string | null): string {
	const message = PROBLEMS.get(problem ?? '');
	return shell(
		'Connect Spotify',
		`<main class="connect">
<h1>Concert watch</h1>
${message ? `<p role="alert">${message}</p>\n` : ''}<p>Connect Spotify to choose your bands. The app reads the artists you follow, your most played artists and your saved songs. It uses them to suggest bands and how closely to watch each one, and changes nothing in your account.</p>
<a class="button" href="${loginHref}">Connect Spotify</a>
</main>`,
	);
}

export const progressText = (state: Import) =>
	state.saved_total
		? `Reading your saved songs: ${state.saved_read} of ${state.saved_total}`
		: 'Reading your artists from Spotify';

export async function homeContent(env: Env, userId: string, state: Import | null): Promise<string> {
	if (!state) return '';
	if (state.phase !== 'done') {
		return `<p id="progress" role="status">${progressText(state)}</p>
<script>${SCRIPT}</script>
`;
	}
	const count = (await env.DB.prepare(
		`SELECT count(*) AS artists, coalesce(sum(followed), 0) AS followed, count(nullif(saved_songs, 0)) AS saved,
			count(coalesce(year_rank, half_rank)) AS top
		FROM spotify_artists WHERE user_id = ?`,
	)
		.bind(userId)
		.first<{ artists: number; followed: number; saved: number; top: number }>())!;
	return `<h1>Found ${count.artists} artists</h1>
<p>${count.followed} you follow, ${count.top} among your most played, ${count.saved} with saved songs.</p>
<p class="status">Ranks from Spotify: ${state.year_ranks} for the last year (it reports ${state.year_total}), ${state.half_ranks} for the last six months (it reports ${state.half_total}).</p>
`;
}

// Asks for one step of the reading after another.
const SCRIPT = `
const progress = document.getElementById('progress');
async function step() {
	const next = await (await fetch('/concerts/spotify/import', { method: 'POST' })).json();
	if (next.goto) return location.assign(next.goto);
	if (next.message) return void (progress.textContent = next.message);
	if (next.text) progress.textContent = next.text;
	setTimeout(() => step().catch(stopped), (next.wait || 0) * 1000);
}
const stopped = () => (progress.textContent = 'Reading stopped. Reload this page to carry on.');
step().catch(stopped);
`;

function shell(title: string, body: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · Concert watch</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;800&family=IBM+Plex+Mono&display=swap">
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

const STYLE = `
:root {
	color-scheme: dark;
	--canvas: #161517;
	--text: #F1E9DD;
	--accent: #F2A5B6;
	--on-accent: #1B1518;
	--muted: #B7ABA8;
	--raised: #221E21;
	--selected: #37282E;
	--divider: #514749;
	--track: #766D70;
	--sans: Archivo, system-ui, sans-serif;
	--mono: "IBM Plex Mono", ui-monospace, monospace;
}
body {
	margin: 0;
	padding: 0 clamp(16px, 4.5vw, 72px);
	background: var(--canvas);
	color: var(--text);
	font: 500 16px/1.5 var(--sans);
}
header {
	display: flex;
	flex-wrap: wrap;
	justify-content: space-between;
	align-items: end;
	gap: 0 32px;
	padding-top: clamp(24px, 4vw, 64px);
	border-bottom: 1px solid var(--divider);
}
.greeting {
	margin: 0 0 14px;
	font-size: clamp(28px, 2.4vw, 36px);
	font-weight: 800;
	line-height: 1.2;
}
nav {
	display: flex;
	gap: 40px;
}
nav a {
	padding: 8px 0 14px;
	border-bottom: 4px solid transparent;
	color: inherit;
	font-size: 18px;
	text-decoration: none;
}
nav a[aria-current] {
	border-bottom-color: var(--accent);
}
.status {
	color: var(--muted);
	font: 14px var(--mono);
}
.connect {
	max-width: 32rem;
	margin: 0 auto;
	padding-top: clamp(48px, 12vh, 128px);
}
.button {
	display: inline-block;
	padding: 12px 24px;
	border-radius: 4px;
	background: var(--accent);
	color: var(--on-accent);
	font-weight: 800;
	text-decoration: none;
}
a:focus-visible {
	outline: 2px solid var(--accent);
	outline-offset: 4px;
}
`;
