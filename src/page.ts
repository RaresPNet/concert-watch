import { FAVICON, FAVICON_PNG, LOGO, MOTION } from './brand';
import type { Import } from './import';
import type { Name, Person } from './people';
import { EYE_SCRIPT } from './scripts';
import { BANDS_STYLE, PLAYER_STYLE } from './style';

/** A person's name is the view of their bands, or of the preview of Paula's welcome page. */
export type View = 'Home' | 'Bands' | Name;

const LINKS: [View, string][] = [
	['Home', '/concerts'],
	['Bands', '/concerts/bands'],
];

/**
 * The menu's third item has the other person's name and leads to their bands, once they have
 * connected. Before that, Rareș has "Paula" there: the preview of her welcome page.
 */
export function page(view: View, { name, other }: Person, content: string): string {
	const items: [string, string][] = [...LINKS];
	if (other.id) items.push([other.name, '/concerts/theirs']);
	else if (name === 'Rareș') items.push(['Paula', '/concerts/paula']);
	const links = items.map(([label, path]) => `<a href="${path}"${label === view ? ' aria-current="page"' : ''}>${label}</a>`);
	return shell(view, `${header(name, `<nav>${links.join('')}</nav>`)}\n<main>\n${content}</main>`);
}

export const header = (name: Name, right: string, greeting = `Hello, ${name}`) => `<header>
<p class="greeting"><a id="home" href="/concerts"><span class="concert-eye" data-eye-logo data-sprite="${MOTION}" aria-hidden="true"><img src="${LOGO}" width="48" height="32" alt=""><canvas width="144" height="96"></canvas></span><span>${greeting}</span></a></p>
${right}
</header>
<script>${EYE_SCRIPT}</script>`;

// Looked up by the `problem` in the address, so nothing from the address reaches the page.
export const PROBLEMS = new Map([
	['refused', 'Spotify does not allow this account to use this app. Nothing was read.'],
	['cancelled', 'Spotify was not connected.'],
	['failed', 'Connecting to Spotify did not work. Please try again.'],
	['expired', 'Your Spotify login has expired. Log in again. Watching carries on meanwhile.'],
	['other', 'This app is for two people, and this Spotify account is not one of them. Nothing was saved.'],
]);

/** All that anyone sees without being logged in. */
export function connectPage(loginHref: string, problem: string | null): string {
	const message = PROBLEMS.get(problem ?? '');
	return shell(
		'Log in',
		`<main class="connect">
${message ? `<p role="alert">${message}</p>\n` : ''}<a class="button" href="${loginHref}">Login with Spotify</a>
</main>`,
	);
}

export const progressText = (state: Import) =>
	state.saved_total
		? `Reading your saved songs: ${state.saved_read} of ${state.saved_total}`
		: 'Reading your artists from Spotify';

/** What the page says about a wait of a minute or more, so that it does not look stuck. */
export function waitText(seconds: number): string | undefined {
	if (seconds < 60) return;
	const minutes = Math.ceil(seconds / 60);
	const time = minutes < 90 ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : `${Math.round(minutes / 60)} hours`;
	return `Spotify asks us to wait about ${time}. You can leave this page and come back.`;
}

export function shell(title: string, body: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · Concert watch</title>
<link rel="icon" sizes="16x16 32x32 48x48" href="${FAVICON}">
<link rel="icon" type="image/png" sizes="32x32" href="${FAVICON_PNG}">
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

// The rows of bands and their sliders are styled in style.ts.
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
	--spotify: #1ED760;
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
.greeting a {
	display: inline-flex;
	align-items: center;
	gap: 12px;
	color: inherit;
	text-decoration: none;
}
/* The animation is drawn on the canvas, which lies on the resting image and shows while it plays. */
.concert-eye {
	display: grid;
	flex: none;
	width: 48px;
	height: 32px;
}
.concert-eye > * {
	grid-area: 1 / 1;
	width: 100%;
	height: 100%;
}
.concert-eye > canvas, .concert-eye[data-playing] > img {
	visibility: hidden;
}
.concert-eye[data-playing] > canvas {
	visibility: visible;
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
	text-align: center;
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
/* Paula's first visit. */
.welcome {
	max-width: 34rem;
	margin: 0 auto;
	padding: clamp(24px, 8vh, 96px) 0 48px;
	text-align: center;
}
.welcome header {
	justify-content: center;
	padding: 0;
	border: 0;
}
.welcome .greeting a {
	flex-direction: column;
}
.welcome .concert-eye {
	width: 144px;
	height: 96px;
}
.welcome [hidden] {
	display: none;
}
.message {
	margin: 24px 0 32px;
	font-size: 18px;
	text-align: left;
	white-space: pre-line;
	overflow-wrap: anywhere;
}
.placeholder {
	padding: 12px 16px;
	border: 1px dashed var(--track);
	color: var(--muted);
}
.welcome progress {
	appearance: none;
	display: block;
	width: 100%;
	height: 8px;
	border: 0;
	border-radius: 4px;
	background: var(--divider);
	overflow: hidden;
}
.welcome progress::-webkit-progress-bar {
	background: none;
}
.welcome progress::-webkit-progress-value {
	background: var(--accent);
}
.welcome progress::-moz-progress-bar {
	background: var(--accent);
}
/* Before the total is known, a piece of the bar only moves to and fro. */
.welcome progress:indeterminate {
	background: linear-gradient(var(--accent), var(--accent)) no-repeat 0 0 / 30% 100% var(--divider);
	animation: to-and-fro 1.2s ease-in-out infinite alternate;
}
.welcome progress:indeterminate::-moz-progress-bar {
	background: none;
}
@keyframes to-and-fro {
	to { background-position: 100% 0; }
}
@media (prefers-reduced-motion: reduce) {
	.welcome progress:indeterminate {
		animation: none;
	}
}
a:focus-visible,
button:focus-visible,
input:focus-visible {
	outline: 2px solid var(--accent);
	outline-offset: 4px;
}
${BANDS_STYLE}${PLAYER_STYLE}`;
