export type View = 'Home' | 'Bands';

const LINKS: [View, string][] = [
	['Home', '/concerts'],
	['Bands', '/concerts/bands'],
];

export function page(view: View): string {
	const links = LINKS.map(([name, path]) => `<a href="${path}"${name === view ? ' aria-current="page"' : ''}>${name}</a>`);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${view} · Concert watch</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@500;800&family=IBM+Plex+Mono&display=swap">
<style>${STYLE}</style>
</head>
<body>
<header>
<p class="greeting">Hello, Rareș</p>
<nav>${links.join('')}</nav>
</header>
<main></main>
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
nav a:focus-visible {
	outline: 2px solid var(--accent);
	outline-offset: 4px;
}
`;
