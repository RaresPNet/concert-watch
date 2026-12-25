// What a connected person sees: Home, "Choose bands to watch" and Bands.

import { suggestions, watched, type Band, type Suggestion } from './bands';
import { importOf, type Import } from './import';
import { header, page, progressText, shell } from './page';
import { BANDS_SCRIPT, CHOOSE_SCRIPT, PROGRESS_SCRIPT, VOLUME_SCRIPT } from './scripts';
import { checkedText } from './volume';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (text: string) => text.replace(/[&<>"']/g, (sign) => ENTITIES[sign]);

const progress = (state: Import) => `<p id="progress" role="status">${progressText(state)}</p>
<script>${PROGRESS_SCRIPT}</script>
`;

export async function homeContent(env: Env, userId: string): Promise<string> {
	const state = await importOf(env, userId);
	if (!state) return '';
	if (state.phase !== 'done') return progress(state);
	const count = (await env.DB.prepare(
		`SELECT count(*) AS artists, coalesce(sum(followed), 0) AS followed, count(nullif(saved_songs, 0)) AS saved,
			count(coalesce(year_rank, half_rank)) AS top
		FROM spotify_artists WHERE user_id = ?`,
	)
		.bind(userId)
		.first<{ artists: number; followed: number; saved: number; top: number }>())!;
	const choose = (await watched(env, userId)).length
		? ''
		: '<p><a class="button" href="/concerts/choose">Choose bands to watch</a></p>\n';
	return `<h1>Found ${count.artists} artists</h1>
<p>${count.followed} you follow, ${count.top} among your most played, ${count.saved} with saved songs.</p>
<p class="status">Ranks from Spotify: ${state.year_ranks} for the last year (it reports ${state.year_total}), ${state.half_ranks} for the last six months (it reports ${state.half_total}).</p>
${choose}`;
}

/** The slider, its number, and the popup that says how often the band is then checked. */
function slider(field: string, name: string, volume: number): string {
	const checked = checkedText(volume);
	return `<span class="volume" style="--v:${volume}"><span class="track"><input type="range" min="0" max="100"${field} value="${volume}" autocomplete="off" aria-label="Volume of ${escape(name)}" aria-valuetext="${volume}. ${checked}"><span class="tip" aria-hidden="true">${checked}</span></span><output>${volume}</output></span>`;
}

// One text for each volume, so that the browser never works out a cadence itself.
const volumeScript = () =>
	`<script>const CHECKED = ${JSON.stringify(Array.from({ length: 101 }, (_, volume) => checkedText(volume)))};${VOLUME_SCRIPT}</script>`;

function why({ saved_songs, year_rank, half_rank }: Suggestion): string {
	const reasons = [
		saved_songs ? `${saved_songs} saved ${saved_songs === 1 ? 'song' : 'songs'}` : '',
		year_rank ? `#${year_rank} this year` : '',
		half_rank ? `#${half_rank} in six months` : '',
	];
	return reasons.filter(Boolean).join(', ');
}

/** A row of the choose screen. With no artist it is the empty row that "Add band" fills in. */
function chooseRow(artist?: Suggestion): string {
	const id = artist?.spotify_id ?? '';
	const name = escape(artist?.name ?? '');
	const volume = artist?.volume ?? 0;
	const field = (key: string) => (artist ? ` name="${key}:${escape(id)}"` : ` data-field="${key}"`);
	return `<li class="row" data-id="${escape(id)}">
<label class="pick"><input type="checkbox" name="pick" value="${escape(id)}" autocomplete="off"><span class="name">${name}</span>${artist?.followed ? ' <span class="tag">Followed</span>' : ''}</label>
<span class="why">${artist ? why(artist) : 'Added by name'}</span>
${slider(field('volume'), artist?.name ?? '', volume)}
<input type="hidden"${field('name')} value="${name}"><input type="hidden"${field('was')} value="${volume}">
</li>`;
}

export async function choosePage(env: Env, userId: string): Promise<string> {
	const state = await importOf(env, userId);
	const top = header('<p class="connected">✓ Spotify connected</p>');
	if (state && state.phase !== 'done') return shell('Choose bands', `${top}\n<main>\n${progress(state)}</main>`);
	const artists = await suggestions(env, userId);
	return shell(
		'Choose bands',
		`${top}
<main>
<h1>Choose bands to watch</h1>
<p>Pick the artists you want concert alerts for. Higher volume means more frequent checks.<br>
<span class="muted">Starting volumes use your top artists from the last year and six months, plus saved songs.</span></p>
<div class="tools">
<input type="search" id="find" placeholder="Find an artist" aria-label="Find an artist" autocomplete="off">
<form id="add"><input name="name" maxlength="100" placeholder="Not listed? Type a name" aria-label="Name of a band to add" autocomplete="off" required><button class="plain">+ Add band</button></form>
<button type="button" class="link" id="all"></button>
</div>
<p id="added" role="status"></p>
<form id="choose" method="post" action="/concerts/choose">
<div class="columns" aria-hidden="true"><span>Artist</span><span>Why</span><span>Starting volume</span></div>
<ul class="bands">
${artists.map(chooseRow).join('\n')}
</ul>
<div class="bar">
<span id="count" role="status"></span>
<a href="/concerts">Skip for now</a>
<button class="button" id="start" disabled>Start watching</button>
</div>
</form>
<template id="row">${chooseRow()}</template>
</main>
${volumeScript()}
<script>${CHOOSE_SCRIPT}</script>`,
	);
}

function bandRow({ id, name, volume }: Band): string {
	return `<li class="row" data-id="${id}">
<span class="name">${escape(name)}</span>
<span class="why">No dates yet</span>
${slider('', name, volume)}
<button type="button" class="link remove" aria-label="Remove ${escape(name)}">Remove</button>
</li>`;
}

export async function bandsPage(env: Env, userId: string): Promise<string> {
	const bands = await watched(env, userId);
	const list = bands.length
		? `<div class="tools">
<span>All <span id="total">${bands.length}</span></span>
<input type="search" id="find" placeholder="Find a band" aria-label="Find a band" autocomplete="off">
<a href="/concerts/choose">+ Add band</a>
</div>
<p id="saved" role="status"></p>
<div class="columns removable" aria-hidden="true"><span>Artist</span><span>Next concert</span><span>Volume</span></div>
<ul class="bands removable">
${bands.map(bandRow).join('\n')}
</ul>
${volumeScript()}
<script>${BANDS_SCRIPT}</script>
`
		: `<p>You are not watching any band yet.</p>
<p><a class="button" href="/concerts/choose">Choose bands to watch</a></p>
`;
	return page('Bands', `<h1>Bands</h1>\n${list}`);
}
