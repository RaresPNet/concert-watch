// The lists of bands: search, rows, sliders and the bar with "Start watching".
export const BANDS_STYLE = `
h1 {
	margin: 24px 0 8px;
	font-size: clamp(32px, 3vw, 44px);
	font-weight: 800;
	line-height: 1.2;
}
.connected {
	margin: 0 0 16px;
}
.muted, .why {
	color: var(--muted);
}
main a {
	color: inherit;
	text-underline-offset: 4px;
}
main a.button {
	color: var(--on-accent);
}
button {
	font: inherit;
	color: inherit;
	cursor: pointer;
}
button.button {
	border: 0;
}
button:disabled {
	opacity: 0.45;
	cursor: default;
}
button.plain, button.link {
	background: none;
	border: 1px solid var(--divider);
	border-radius: 4px;
	padding: 8px 14px;
}
button.link {
	border: 0;
	padding: 8px 0;
	text-decoration: underline;
	text-underline-offset: 4px;
}
input[type=search], input[type=url], #add input {
	box-sizing: border-box;
	width: min(100%, 22rem);
	padding: 8px 12px;
	border: 1px solid var(--track);
	border-radius: 4px;
	background: none;
	color: inherit;
	font: inherit;
}
.tools {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 12px 24px;
	margin: 16px 0 0;
}
.tools > :last-child {
	margin-left: auto;
}
#add {
	display: flex;
	flex: 1;
	gap: 8px;
}
#added, #saved {
	min-height: 24px;
	margin: 8px 0;
	color: var(--muted);
}
.choices {
	margin: 8px 0 0;
	padding: 0;
	list-style: none;
}
.choices li {
	display: flex;
	align-items: center;
	gap: 16px;
	padding-block: 6px;
}
.choices button {
	flex: none;
	max-width: 50%;
	color: var(--text);
}
/* What tells one artist from another. On a narrow screen the link goes under it. */
.choices li > :last-child {
	display: flex;
	flex-wrap: wrap;
	gap: 4px 16px;
	min-width: 0;
	overflow-wrap: anywhere;
}
/* With no row there is nothing to head or to search. A band added by name brings both back. */
#choose:not(:has(.row)) .columns, main:not(:has(.bands .row)) #find, main:has(.bands .row) #none {
	display: none;
}
.columns, .row {
	display: grid;
	grid-template-columns: minmax(0, 4fr) minmax(0, 3fr) minmax(0, 4fr);
	align-items: center;
	gap: 0 24px;
	padding: 0 12px;
}
.columns.removable, .removable .row {
	grid-template-columns: minmax(0, 4fr) minmax(0, 3fr) minmax(0, 4fr) 44px;
}
.columns {
	position: relative;
	border-block: 1px solid var(--divider);
	font: 13px var(--mono);
	letter-spacing: 0.15em;
	text-transform: uppercase;
}
.columns > span {
	position: relative;
	justify-self: start;
}
.columns button {
	padding: 8px 0;
	border: 0;
	background: none;
	letter-spacing: inherit;
	text-transform: inherit;
}
/* An explanation of a column, in the style of the slider's popup. */
.explain {
	position: absolute;
	top: 100%;
	left: 0;
	z-index: 3;
	box-sizing: border-box;
	width: max-content;
	max-width: 18rem;
	padding: 4px 10px;
	border: 1px solid var(--divider);
	border-radius: 4px;
	background: var(--raised);
	font: 13px/1.5 var(--sans);
	letter-spacing: normal;
	text-transform: none;
	pointer-events: none;
	visibility: hidden;
}
.columns > span:hover .explain, .columns > span:focus-within .explain {
	visibility: visible;
}
.bands {
	margin: 0;
	padding: 0;
	list-style: none;
}
.row {
	min-height: 60px;
	border-bottom: 1px solid var(--divider);
	/* Keeps a row that is scrolled to clear of the bottom bar. */
	scroll-margin-block: 100px;
}
.row[hidden], button[hidden] {
	display: none;
}
.row:has(:checked), .row:has([aria-expanded=true]) {
	background: var(--selected);
}
.pick {
	display: flex;
	flex: 1;
	align-self: stretch;
	align-items: center;
	gap: 16px;
	min-width: 0;
	padding: 12px 0;
	cursor: pointer;
}
/* An open row has its panel below, so the row's height alone would leave the photo no space. */
.removable .who {
	padding-block: 6px;
}
.who:has(input) {
	gap: 16px;
}
.who input {
	flex: none;
	width: 22px;
	height: 22px;
	margin: 0;
	accent-color: var(--accent);
}
.name {
	min-width: 0;
	overflow-wrap: anywhere;
	font-size: 19px;
	font-weight: 800;
}
.tag {
	flex: none;
	padding: 1px 10px;
	border: 1px solid var(--spotify);
	border-radius: 999px;
	color: var(--spotify);
	font-size: 12px;
}
.why {
	font: 13px var(--mono);
}
.who {
	display: flex;
	align-items: center;
	gap: 8px;
	min-width: 0;
}
/* The heart of a band that both watch. It keeps its size beside a long name. */
.heart {
	position: relative;
	display: inline-block;
	flex: none;
	margin-left: 0.3em;
	color: var(--accent);
}
.heart[hidden] {
	display: none;
}
.heart svg, a.filter svg {
	width: 0.9em;
	height: 0.9em;
	vertical-align: -0.05em;
	fill: currentColor;
}
.who .heart {
	margin-left: 0;
}
.pick .heart {
	margin-left: -8px;
}
main a.filter:not([aria-current]) svg {
	color: var(--accent);
}
.columns.theirs, .theirs .row {
	grid-template-columns: minmax(0, 4fr) minmax(0, 3fr) minmax(0, 4fr) 5rem;
}
.theirs form, .theirs form ~ span, .theirs .loud ~ span {
	justify-self: end;
}
/* The other person's volume: a number and a bar, which is no control. */
.loud {
	display: flex;
	align-items: center;
	gap: 12px;
}
.number {
	min-width: 3ch;
	font: 14px var(--mono);
}
.meter {
	flex: 1;
	height: 4px;
	background: linear-gradient(to right, var(--accent) calc(var(--v) * 1%), var(--track) 0);
}
[data-quiet] .meter {
	opacity: 0.4;
}
/* The two tones lie on each other, and the row says which one shows. */
.photo {
	display: grid;
	flex: none;
	width: 48px;
	height: 48px;
	background: var(--divider);
}
.photo.none {
	background: none;
}
/* While a photo is on its way, a soft light moves from the top left to the bottom right. */
.photo.near {
	background: linear-gradient(135deg, transparent 38%, color-mix(in srgb, var(--text) 22%, transparent) 50%, transparent 62%) var(--divider);
	background-size: 300% 300%;
	animation: glimmer 1.6s linear infinite;
}
@keyframes glimmer {
	from { background-position: 100% 100%; }
	to { background-position: 0 0; }
}
.photo img {
	grid-area: 1 / 1;
	width: 100%;
	height: 100%;
}
.photo .pink, .row:has(:checked) .sepia, .row:has([aria-expanded=true]) .sepia {
	visibility: hidden;
}
.row:has(:checked) .pink, .row:has([aria-expanded=true]) .pink {
	visibility: visible;
}
.open {
	flex: none;
	width: 32px;
	height: 32px;
	padding: 0;
	border: 0;
	background: none;
	font-size: 26px;
	line-height: 1;
	transition: transform 0.2s;
}
.open[aria-expanded=true] {
	transform: rotate(90deg);
}
.removable .row {
	cursor: pointer;
}
/* The photo of Home in an open row. A click on it sets what stays in view. */
.crop {
	grid-column: 1 / -1;
	display: flex;
	flex-wrap: wrap;
	align-items: end;
	gap: 8px 16px;
	padding-top: 12px;
}
.crop canvas {
	width: min(100%, 35rem);
	aspect-ratio: 1120 / 440;
	background: var(--selected);
	cursor: crosshair;
}
.crop canvas[hidden] {
	display: none;
}
.crop canvas:focus-visible {
	outline: 2px solid var(--accent);
	outline-offset: 2px;
}
/* A band's panel opens from no height to its own, which is never measured. */
.fold {
	grid-column: 1 / -1;
	display: grid;
	grid-template-rows: 1fr;
	margin: 0 -12px;
	cursor: auto;
	transition: grid-template-rows 0.2s, margin 0.2s;
}
.fold > div {
	min-height: 0;
	overflow: hidden;
	transition: visibility 0.2s;
}
.fold[inert] {
	grid-template-rows: 0fr;
}
.fold[inert] > div {
	visibility: hidden;
}
.detail {
	display: grid;
	grid-template-columns: minmax(0, 4fr) minmax(0, 7fr);
	align-content: start;
	gap: 0 32px;
	padding: 4px 24px 8px;
	border-left: 4px solid var(--accent);
	background: var(--raised);
	overflow-wrap: anywhere;
}
.detail h2 {
	margin: 12px 0 0;
	font-size: 16px;
}
.detail p {
	margin: 8px 0;
}
.sources, .doubts {
	margin: 8px 0;
	padding: 0;
	list-style: none;
}
.sources li {
	display: flex;
	justify-content: space-between;
	align-items: center;
	gap: 0 16px;
	padding: 2px 0;
	border-bottom: 1px solid var(--divider);
}
.sources form {
	display: flex;
	gap: 16px;
	white-space: nowrap;
}
[action$=approve-all] {
	margin-bottom: 12px;
}
.detail form:not(.sources form) {
	display: flex;
	flex-wrap: wrap;
	gap: 8px;
	margin: 12px 0;
}
.detail input[type=url] {
	flex: 1;
	width: auto;
	min-width: 12rem;
}
/* The dates of a band, in a box of its own height that scrolls. */
.dates {
	max-height: 290px;
	margin: 8px 0;
	padding: 0 12px 0 0;
	overflow-y: auto;
	scrollbar-color: var(--text) var(--track);
	list-style: none;
}
.dates li {
	display: grid;
	grid-template-columns: 8rem minmax(0, 1fr) minmax(0, 1fr) 9rem;
	gap: 0 16px;
	padding: 6px 0;
	border-bottom: 1px solid var(--divider);
}
.dates .day {
	font: 14px/24px var(--mono);
	text-transform: uppercase;
}
.dates .from a {
	display: block;
	font-size: 13px;
}
.dates:has(.decide) {
	max-height: 480px;
}
.decide {
	grid-column: 1 / -1;
}
.dates form:not(.sources form) {
	gap: 8px 24px;
	margin: 0;
}
.detail:has(.dates) {
	grid-template-columns: repeat(2, minmax(0, 1fr));
}
.next {
	color: var(--text);
	text-transform: uppercase;
}
/* The pink of the main action, on the filters and on "Add source". */
main a.filter {
	padding: 4px 14px;
	border: 1px solid var(--divider);
	border-radius: 4px;
	text-decoration: none;
}
main a.filter[href$=review] {
	border-color: var(--accent);
	color: var(--accent);
}
main a.filter[aria-current] {
	border-color: var(--accent);
	background: var(--accent);
	color: var(--on-accent);
}
button[value=add] {
	border-color: var(--accent);
	color: var(--accent);
}
.remove {
	justify-self: end;
}
.x {
	display: inline-flex;
	flex: none;
	justify-content: center;
	align-items: center;
	width: 44px;
	height: 44px;
	padding: 0;
	border: 0;
	background: none;
	color: var(--muted);
}
.x:hover, .x:focus-visible {
	color: var(--text);
}
.x svg {
	width: 16px;
	height: 16px;
	fill: none;
	stroke: currentColor;
	stroke-width: 3.5;
	pointer-events: none;
}
/* The question before a band is removed. It fades, and the page behind it dims. */
dialog {
	width: min(26rem, calc(100% - 32px));
	box-sizing: border-box;
	padding: 0;
	border: 1px solid var(--divider);
	border-radius: 6px;
	background: var(--raised);
	color: var(--text);
	overflow-wrap: anywhere;
}
dialog form {
	display: flex;
	flex-wrap: wrap;
	gap: 12px;
	padding: 24px;
}
dialog h2, dialog p {
	width: 100%;
	margin: 0;
}
dialog h2 {
	font-size: 22px;
	font-weight: 800;
}
dialog::backdrop {
	background: rgb(0 0 0 / 0.65);
}
dialog, dialog::backdrop {
	opacity: 0;
	transition: opacity 0.15s, overlay 0.15s allow-discrete, display 0.15s allow-discrete;
}
dialog[open], dialog[open]::backdrop {
	opacity: 1;
}
@starting-style {
	dialog[open], dialog[open]::backdrop {
		opacity: 0;
	}
}
.volume {
	display: flex;
	align-items: center;
	gap: 16px;
}
.speaker {
	display: flex;
	padding: 4px;
	border: 0;
	background: none;
	color: var(--text);
}
button.speaker {
	cursor: pointer;
}
.speaker svg {
	width: 24px;
	height: 24px;
	fill: none;
	stroke: currentColor;
	stroke-width: 1.8;
	stroke-linecap: round;
	stroke-linejoin: round;
	pointer-events: none;
}
.speaker .horn {
	fill: currentColor;
}
.speaker .cross, [data-level="0"] :is(.w1, .w2, .w3), [data-level="1"] :is(.w2, .w3), [data-level="2"] .w3, [data-muted] :is(.w1, .w2, .w3) {
	display: none;
}
[data-muted] .cross {
	display: inline;
}
[data-muted] .speaker, .row:has([data-muted]) .name, .row:has([data-muted]) .why {
	color: var(--muted);
}
[data-muted] .track :is(input, .marker) {
	opacity: 0.4;
}
[data-muted] .track input {
	cursor: default;
}
.track {
	position: relative;
	flex: 1;
	display: flex;
}
.track input {
	appearance: none;
	width: 100%;
	height: 28px;
	margin: 0;
	/* A finger moving sideways drags the slider, and up or down scrolls the list. */
	touch-action: pan-y;
	background: linear-gradient(to right, var(--accent) calc(var(--v) * 1%), var(--track) 0) center / 100% 4px no-repeat;
	cursor: pointer;
}
.track input::-webkit-slider-thumb {
	appearance: none;
	width: 18px;
	height: 18px;
	border-radius: 50%;
	background: var(--text);
}
.track input::-moz-range-thumb {
	width: 18px;
	height: 18px;
	border: 0;
	border-radius: 50%;
	background: var(--text);
}
.tip {
	position: absolute;
	bottom: calc(100% + 4px);
	left: calc(var(--v) * 1% + (9px - var(--v) * 0.18px));
	transform: translateX(-50%);
	z-index: 1;
	padding: 2px 10px;
	border: 1px solid var(--divider);
	border-radius: 4px;
	background: var(--raised);
	font-size: 13px;
	white-space: nowrap;
	pointer-events: none;
	visibility: hidden;
}
.track:hover .tip, .track:focus-within .tip, .touched .tip {
	visibility: visible;
}
/* The other person's volume: a heart where the handle's centre would be. It lies over the handle, outlined
   so that it reads on it and on the track, and lets every click and touch through. */
.marker {
	position: absolute;
	top: 50%;
	left: calc(var(--them) * 1% + (9px - var(--them) * 0.18px));
	transform: translate(-50%, -50%);
	display: flex;
	color: var(--accent);
	pointer-events: none;
}
.marker svg {
	width: 14px;
	height: 14px;
	overflow: visible;
	fill: currentColor;
	stroke: var(--canvas);
	stroke-width: 4;
	paint-order: stroke;
}
/* Such a popup can be long. It slides along with the handle, so that it stays within the track, and
   takes a second line where the track is narrow. */
.volume[data-theirs] .tip {
	left: calc(var(--v) * 1% + (9px - var(--v) * 0.18px));
	transform: translateX(calc(var(--v) * -1%));
	width: max-content;
	max-width: 100%;
	white-space: normal;
}
.bar {
	position: sticky;
	bottom: 0;
	z-index: 2;
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	align-items: center;
	gap: 8px 32px;
	padding: 16px 0;
	border-top: 1px solid var(--divider);
	background: var(--canvas);
}
#count {
	margin-right: auto;
}
@media (max-width: 720px) {
	/* The headers stand side by side here, for their explanations. An explanation takes the whole width. */
	.columns, .columns.removable {
		display: flex;
		gap: 24px;
	}
	.columns > span {
		position: static;
	}
	.explain {
		left: 12px;
		max-width: calc(100% - 24px);
	}
	.row, .removable .row {
		grid-template-columns: minmax(0, 1fr) auto;
		padding-block: 4px 8px;
	}
	.why {
		grid-column: 1;
	}
	.dates li {
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
	}
	.detail, .detail:has(.dates) {
		grid-template-columns: minmax(0, 1fr);
		padding-inline: 12px;
	}
	/* An open panel reaches the foot of the row, which has padding of its own on a narrow screen. */
	.fold:not([inert]) {
		margin-bottom: -8px;
	}
	.volume, .loud {
		grid-column: 1 / -1;
	}
	.theirs .row {
		grid-template-columns: minmax(0, 1fr) auto;
	}
	.theirs .loud ~ * {
		grid-area: 1 / 2;
	}
	.remove {
		grid-area: 1 / 2;
	}
	/* The popup must not reach past the edge of a narrow screen. */
	.tip {
		left: 50%;
	}
}
@media (prefers-reduced-motion: reduce) {
	*, *::before, *::after, ::backdrop {
		transition: none !important;
	}
	.photo.near {
		animation: none;
	}
}
`;

// The player on Home, with its queue at the side.
export const PLAYER_STYLE = `
.player {
	display: grid;
	grid-template-columns: minmax(0, 1fr) 20rem;
	gap: 12px 32px;
	align-items: start;
	padding-block: 16px 32px;
}
.player.closed {
	grid-template-columns: minmax(0, 1fr);
}
#toggle {
	grid-column: 1 / -1;
	justify-self: end;
}
.now[hidden], .countdown[hidden], .closed aside, #play[hidden] {
	display: none;
}
/* The plain tile that stands in for a photo of the band, and under one that is loading. */
.now {
	position: relative;
	isolation: isolate;
	overflow: hidden;
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	gap: 24px;
	min-height: min(52vh, 440px);
	padding: clamp(16px, 3vw, 40px);
	background: var(--selected);
	overflow-wrap: anywhere;
}
.now > img {
	position: absolute;
	z-index: -2;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
}
/* A dark fade behind the text, so that it can be read over any photo. Under the text itself it is even. */
.pictured > p, .pictured > div {
	position: relative;
	align-self: flex-start;
	max-width: 100%;
}
.pictured > p::before, .pictured > div::before {
	content: "";
	position: absolute;
	z-index: -1;
	inset: -112px -200px -40px -40px;
	background: rgb(22 21 23 / 0.85);
	mask: linear-gradient(transparent, #000 112px), linear-gradient(to left, transparent, #000 200px);
	mask-composite: intersect;
}
.pictured > p::before {
	inset: -40px -200px -64px -40px;
	mask: linear-gradient(to top, transparent, #000 64px), linear-gradient(to left, transparent, #000 200px);
	mask-composite: intersect;
}
.now p, .now h1 {
	margin: 0;
}
.now h1 {
	font-size: clamp(32px, 4vw, 56px);
}
.label, .when, .place, .now .from {
	font-family: var(--mono);
}
.label, .when {
	letter-spacing: 0.2em;
	text-transform: uppercase;
}
.place {
	padding-top: 8px;
}
.now .from {
	color: var(--muted);
	font-size: 13px;
}
.controls {
	display: flex;
	justify-content: center;
	align-items: center;
	gap: 48px;
	padding-block: 16px;
}
.controls button {
	display: flex;
	padding: 8px;
	border: 0;
	background: none;
}
.controls button[aria-disabled=true] {
	opacity: 0.35;
	cursor: default;
}
.controls svg {
	width: 40px;
	height: 40px;
	fill: currentColor;
}
.controls #play:not([hidden]) {
	display: flex;
	padding: 20px;
	border-radius: 50%;
	background: var(--accent);
	color: var(--on-accent);
}
.countdown {
	max-width: 52rem;
	margin: 0 auto;
	font: 14px var(--mono);
}
/* The text and the marker stay inside the bar at both of its ends. */
.left {
	position: relative;
	left: calc(var(--p) * 1%);
	transform: translateX(calc(var(--p) * -1%));
	width: max-content;
	margin: 0 0 8px;
}
.line {
	position: relative;
	height: 4px;
	background: linear-gradient(to right, var(--accent) calc(var(--p) * 1%), var(--track) 0);
}
.line::after {
	content: "";
	position: absolute;
	top: -6px;
	left: calc(var(--p) * 1%);
	transform: translateX(calc(var(--p) * -1%));
	width: 16px;
	height: 16px;
	border-radius: 50%;
	background: var(--accent);
}
.ends {
	display: flex;
	justify-content: space-between;
	gap: 16px;
}
aside h2 {
	margin: 0 0 8px;
}
aside ol {
	position: relative;
	max-height: 70vh;
	margin: 0;
	padding: 0;
	overflow-y: auto;
	list-style: none;
}
aside li a {
	display: grid;
	grid-template-columns: 5.5rem minmax(0, 1fr);
	gap: 12px;
	align-items: center;
	padding: 10px 8px;
	border-left: 4px solid transparent;
	border-bottom: 1px solid var(--divider);
	text-decoration: none;
	overflow-wrap: anywhere;
}
/* Inside the row, because the list cuts off what reaches past it. */
aside li a:focus-visible {
	outline-offset: -2px;
}
aside li a[aria-current] {
	border-left-color: var(--accent);
	background: var(--selected);
}
aside .day, aside .city {
	font: 13px var(--mono);
	text-transform: uppercase;
}
aside .name, aside .city {
	display: block;
}
aside .city {
	text-transform: none;
}
.unseen {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip-path: inset(50%);
}
@media (max-width: 720px) {
	.player {
		grid-template-columns: minmax(0, 1fr);
	}
}
`;
