// The code that runs in the browser.

import { PHOTO_TREATMENT } from './brand';

// Asks for one step of the reading after another.
export const PROGRESS_SCRIPT = `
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

// The same on Paula's welcome page, which stays: it moves the bar, and at the end shows "Continue".
export const WELCOME_SCRIPT = `
const progress = document.getElementById('progress');
const bar = document.getElementById('bar');
async function step() {
	const next = await (await fetch('/concerts/spotify/import', { method: 'POST' })).json();
	if (next.goto) {
		const problem = new URL(next.goto, location.href).searchParams.get('problem');
		if (problem) return end(document.getElementById(problem).textContent, 'login');
		// Logged out in another way.
		if (next.goto === '/concerts') return location.assign(next.goto);
		return end('Your artists are ready.', 'continue');
	}
	if (next.message) return end(next.message);
	if (next.total) {
		bar.max = next.total;
		bar.value = next.read;
	}
	if (next.text) progress.textContent = next.text;
	setTimeout(() => step().catch(stopped), (next.wait || 0) * 1000);
}
// Nothing moves any more, and at most one way on shows.
function end(text, way) {
	bar.hidden = true;
	progress.textContent = text;
	if (way) document.getElementById(way).hidden = false;
}
const stopped = () => end('Reading stopped. Reload this page to carry on.');
step().catch(stopped);
`;

// Shared by the sliders and the search field. `CHECKED` holds the popup's text for each volume. A slider
// with the other person's volume in `data-theirs` has theirs in `LOUDER` while mine says more days, and in
// `STILL` while I muted the band.
export const VOLUME_SCRIPT = String.raw`
function show(input) {
	const volume = input.closest('.volume');
	volume.style.setProperty('--v', input.value);
	volume.dataset.level = Math.ceil((input.value * 3) / 100);
	const theirs = volume.dataset.theirs;
	let checked = input.disabled ? MUTED : CHECKED[input.value];
	if (theirs !== undefined) {
		if (input.disabled) checked = STILL[theirs];
		else if (+input.value < +theirs && checked !== CHECKED[theirs]) checked = LOUDER[theirs];
	}
	volume.querySelector('.tip').textContent = checked;
	input.setAttribute('aria-valuetext', input.value + '. ' + checked);
}
document.addEventListener('input', (event) => event.target.type === 'range' && show(event.target));
// A finger gives a slider neither hover nor focus, so the popup is shown from the touch itself,
// and stays a moment after it to be read.
let hiding;
document.addEventListener('touchstart', (event) => {
	if (event.target.type !== 'range') return;
	clearTimeout(hiding);
	for (const volume of document.querySelectorAll('.volume.touched')) volume.classList.remove('touched');
	event.target.closest('.volume').classList.add('touched');
}, { passive: true });
for (const end of ['touchend', 'touchcancel']) {
	document.addEventListener(end, (event) => {
		if (event.target.type !== 'range') return;
		hiding = setTimeout(() => event.target.closest('.volume').classList.remove('touched'), 1500);
	});
}
// Without case and accents, so that "bjork" finds "Björk".
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
function search() {
	const wanted = plain(document.getElementById('find').value);
	for (const row of document.querySelectorAll('.bands .row')) {
		row.hidden = !plain(row.querySelector('.name').textContent).includes(wanted);
	}
}
document.getElementById('find').addEventListener('input', search);
`;

// Crops and tints each photo, in both tones, so that ticking or opening a row only changes which one
// shows. A photo is loaded when its row comes near the window, and they are treated one at a time.
// Until then, a square near the window is marked, and the style lets a light move across it. When the
// image cannot be loaded or its pixels not be read, the square goes away.
export const PHOTO_SCRIPT = `
const treatment = import('${PHOTO_TREATMENT}');
const near = new Set();
const loaded = new Map();
let treating = false;
const nearby = new IntersectionObserver((entries) => {
	for (const { target, isIntersecting } of entries) {
		target.classList.toggle('near', isIntersecting);
		if (!isIntersecting) near.delete(target);
		else if (target.dataset.photo) {
			near.add(target);
			load(target);
		}
	}
	treat();
}, { rootMargin: '600px 0px' });
function done(tile) {
	nearby.unobserve(tile);
	tile.classList.remove('near');
}
function load(tile) {
	if (loaded.has(tile)) return;
	const image = new Image();
	image.crossOrigin = 'anonymous';
	loaded.set(tile, null);
	image.onload = () => {
		loaded.set(tile, image);
		treat();
	};
	image.onerror = () => {
		done(tile);
		tile.classList.add('none');
	};
	image.src = tile.dataset.photo;
}
async function treat() {
	if (treating) return;
	treating = true;
	let tile;
	while ((tile = [...near].find((tile) => loaded.get(tile)))) {
		near.delete(tile);
		try {
			const { treatPhoto } = await treatment;
			const pictures = [];
			for (const tone of ['sepia', 'pink']) {
				const canvas = treatPhoto(loaded.get(tile), { size: { width: 144, height: 144 }, tone });
				const picture = new Image();
				picture.className = tone;
				picture.alt = '';
				picture.src = URL.createObjectURL(await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.82)));
				pictures.push(picture);
			}
			tile.append(...pictures);
		} catch {
			tile.classList.add('none');
		}
		done(tile);
		loaded.delete(tile);
		// Lets the browser scroll and answer between two photos.
		await new Promise((done) => setTimeout(done));
	}
	treating = false;
}
// A tile with stored pictures needs nothing.
const watchPhoto = (tile) => !tile.classList.contains('none') && !tile.firstElementChild && nearby.observe(tile);
document.querySelectorAll('.bands .photo').forEach(watchPhoto);
`;

// Makes the versions of the bands that lack some and uploads them, one band at a time, once the page is
// usable. A `recrop` event makes that band's again at once. Not while the tab is hidden, and only in one
// tab of a browser.
export const MAKE_PHOTOS_SCRIPT = `
(() => {
const shown = () => new Promise((done) => {
	const look = () => {
		if (document.hidden) return;
		document.removeEventListener('visibilitychange', look);
		done();
	};
	document.addEventListener('visibilitychange', look);
	look();
});
const load = async (address) => {
	const image = new Image();
	image.crossOrigin = 'anonymous';
	image.src = address;
	await image.decode();
	return image;
};
// The bands whose photo was changed on this page and that are not made yet.
const changed = new Set();
const seen = new Set();
// The browser ends the requests of a page that is left, which is no failure: the next page carries on.
let leaving = false;
addEventListener('pagehide', () => (leaving = true));
addEventListener('pageshow', () => (leaving = false));
// Nothing either about a band whose crop was changed meanwhile: a new try is waiting.
const report = (fields) =>
	!leaving && !changed.has(fields.id) && fetch('/concerts/bands/photos/failed', { method: 'POST', body: new URLSearchParams(fields) });
async function make(band) {
	const { treatPhoto } = await import('${PHOTO_TREATMENT}');
	const images = new Map();
	for (const { kind, width, height, tone, source, from } of band.versions) {
		await shown();
		// Changed again, so what was asked for is old.
		if (leaving || changed.has(band.id)) return;
		if (!images.has(source)) {
			try {
				images.set(source, await load(source));
			} catch (error) {
				// A header that does not load, when the square does, is given up. The next list has the square.
				if (source === band.header && band.square && await load(band.square).catch(() => null)) {
					return report({ id: band.id, header: source });
				}
				throw error;
			}
		}
		const canvas = treatPhoto(images.get(source), { size: { width, height }, tone, focus: band.focus });
		const body = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.82));
		const send = () =>
			fetch('/concerts/bands/photos/upload?' + new URLSearchParams({ id: band.id, kind, from }), { method: 'POST', body }).catch(() => null);
		let response = await send();
		// No answer, or a server that failed, can pass, so it is tried once more.
		if (!response || response.status >= 500) {
			await new Promise((done) => setTimeout(done, 5000));
			if (leaving || changed.has(band.id)) return;
			response = await send();
		}
		// 409: the photo changed meanwhile. 404: the band was removed.
		if (response?.status === 409 || response?.status === 404) return;
		// 400 and 413: what was made is not taken, so it will not be next time either.
		if (response?.status === 400 || response?.status === 413) throw new Error('not taken');
		if (!response?.ok) return report({ id: band.id, upload: 1 });
	}
}
async function makeAll() {
	for (;;) {
		await shown();
		if (leaving) return;
		const [id] = changed;
		changed.delete(id);
		const response = await fetch('/concerts/bands/photos/missing' + (id === undefined ? '' : '?id=' + id));
		if (!response.ok) return;
		// A band that is listed again, though not changed on this page, is made on the next visit.
		const band = (await response.json()).find((band) => id !== undefined || !seen.has(band.id));
		if (!band) {
			if (id === undefined) return;
			continue;
		}
		seen.add(band.id);
		try {
			await make(band);
		} catch {
			await report({ id: band.id });
		}
	}
}
const run = () => makeAll().catch(() => {});
addEventListener('recrop', ({ detail }) => {
	changed.add(detail);
	// Waits for a run that is under way, which takes this band first.
	if (navigator.locks) navigator.locks.request('photos', run);
	else run();
});
const start = () => setTimeout(() => {
	if (navigator.locks) navigator.locks.request('photos', { ifAvailable: true }, (lock) => lock && run());
	else run();
}, 1000);
if (document.readyState === 'complete') start();
else addEventListener('load', start);
})();
`;

export const CHOOSE_SCRIPT = `
const form = document.getElementById('choose');
const list = form.querySelector('.bands');
const all = document.getElementById('all');
const added = document.getElementById('added');
const boxes = () => [...list.querySelectorAll('input[type=checkbox]')];
function count() {
	const total = boxes().length;
	const ticked = boxes().filter((box) => box.checked).length;
	document.getElementById('count').textContent = ticked + ' of ' + total + ' selected';
	const start = document.getElementById('start');
	start.textContent = 'Start watching ' + ticked + (ticked === 1 ? ' band' : ' bands');
	start.disabled = !ticked;
	all.hidden = !total;
	all.textContent = ticked === total ? 'Clear selection' : 'Select all ' + total;
}
all.addEventListener('click', () => {
	const tick = boxes().some((box) => !box.checked);
	for (const box of boxes()) box.checked = tick;
	count();
});
list.addEventListener('change', count);
// Enter on a box or a slider must not send the form. On a link it opens the link.
list.addEventListener('keydown', (event) => event.key === 'Enter' && !event.target.matches('a') && event.preventDefault());

function tick(row) {
	row.querySelector('input[type=checkbox]').checked = true;
	document.getElementById('find').value = '';
	search();
	row.scrollIntoView({ block: 'center' });
	added.textContent = row.querySelector('.name').textContent + ' is ticked.';
	count();
}
function insert({ id, name, volume, photo, shared, release }) {
	const listed = [...list.children].find((row) => row.dataset.id === id);
	if (listed) return tick(listed);
	const row = document.getElementById('row').content.firstElementChild.cloneNode(true);
	row.dataset.id = id;
	row.querySelector('.name').textContent = name;
	if (release) row.querySelector('.why').textContent += ': ' + release;
	const box = row.querySelector('input[type=checkbox]');
	row.querySelector('.heart').hidden = !shared;
	box.value = id;
	box.id = 'pick-' + id;
	row.querySelector('.pick').htmlFor = box.id;
	const tile = row.querySelector('.photo');
	if (photo) {
		tile.dataset.photo = photo;
		tile.classList.remove('none');
	}
	for (const input of row.querySelectorAll('[data-field]')) {
		input.name = input.dataset.field + ':' + id;
		input.value = input.dataset.field === 'name' ? name : volume;
	}
	const slider = row.querySelector('input[type=range]');
	slider.setAttribute('aria-label', 'Volume of ' + name);
	show(slider);
	list.prepend(row);
	watchPhoto(tile);
	tick(row);
}
// One artist to choose from, with what tells it apart from another of the same name.
function choiceItem(choice) {
	const item = document.createElement('li');
	const tile = document.createElement('span');
	tile.className = 'photo none';
	if (choice.photo) {
		tile.className = 'photo';
		tile.dataset.photo = choice.photo;
		watchPhoto(tile);
	}
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'plain';
	button.textContent = choice.name;
	button.addEventListener('click', () => {
		document.getElementById('add').elements.name.value = '';
		insert(choice);
	});
	const about = document.createElement('span');
	const listed = [...list.children].some((row) => row.dataset.id === choice.id);
	about.textContent = [choice.release, listed && 'In your list'].filter(Boolean).join(' · ');
	const link = document.createElement('a');
	link.href = 'https://open.spotify.com/artist/' + encodeURIComponent(choice.id);
	link.target = '_blank';
	link.rel = 'noreferrer';
	link.textContent = 'Open on Spotify';
	link.setAttribute('aria-label', 'Open ' + [choice.name, choice.release].filter(Boolean).join(', ') + ' on Spotify');
	const beside = document.createElement('span');
	if (choice.shared) {
		const heart = document.getElementById('row').content.querySelector('.heart').cloneNode(true);
		heart.hidden = false;
		beside.append(heart);
	}
	beside.append(about, link);
	item.append(tile, button, beside);
	return item;
}
document.getElementById('add').addEventListener('submit', async (event) => {
	event.preventDefault();
	const field = event.target.elements.name;
	added.textContent = 'Asking Spotify';
	try {
		const answer = await (await fetch('/concerts/choose/add', { method: 'POST', body: new URLSearchParams({ name: field.value }) })).json();
		if (answer.goto) return location.assign(answer.goto);
		if (answer.add) {
			field.value = '';
			return insert(answer.add);
		}
		if (!answer.choices) return void (added.textContent = answer.message);
		added.textContent = answer.message || 'Did you mean';
		const choices = document.createElement('ul');
		choices.className = 'choices';
		choices.append(...answer.choices.map(choiceItem));
		added.append(choices);
	} catch {
		added.textContent = 'That did not work. Please try again.';
	}
});
count();
`;

export const BANDS_SCRIPT = `
const list = document.querySelector('.bands');
const saved = document.getElementById('saved');
// One change after another, so that an older volume cannot arrive last.
let queue = Promise.resolve();
function send(path, fields, done) {
	queue = queue.then(async () => {
		try {
			const response = await fetch(path, { method: 'POST', body: new URLSearchParams(fields), keepalive: true });
			if (response.status === 401) return location.assign('/concerts');
			if (!response.ok) throw new Error();
			saved.textContent = done();
		} catch {
			saved.textContent = 'That was not saved. Reload this page and try again.';
		}
	});
}
list.addEventListener('change', (event) => {
	if (event.target.type !== 'range') return;
	const row = event.target.closest('.row');
	const name = row.querySelector('.name').textContent;
	send('/concerts/bands/volume', { id: row.dataset.id, volume: event.target.value }, () => 'Saved the volume of ' + name + '.');
});
// Opens or closes a band's panel. A closed one is inert, so nothing in it can be reached, not even while it closes.
function toggle(button) {
	const open = button.getAttribute('aria-expanded') !== 'true';
	button.setAttribute('aria-expanded', open);
	const panel = document.getElementById(button.getAttribute('aria-controls'));
	panel.inert = !open;
	const crop = open && panel.querySelector('.crop');
	if (crop) draw(crop);
}
// What has clicks of its own. A press that began there, such as a slider dragged and let go, is not the row's.
const OWN = 'a, button, input, label, form, .volume, .fold';
let pressed;
list.addEventListener('pointerdown', (event) => (pressed = event.target));
const ask = document.getElementById('ask');
let asked;
ask.addEventListener('click', (event) => event.target === ask && ask.close());
ask.addEventListener('close', () => {
	asked.querySelector('.remove').focus();
	if (ask.returnValue === 'stop') remove(asked);
});
function remove(row) {
	const name = row.querySelector('.name').textContent;
	send('/concerts/bands/remove', { id: row.dataset.id }, () => {
		// The focus moves on to the next row that shows, unless it has left this one meanwhile.
		const focused = row.contains(document.activeElement);
		const rows = [...list.children].filter((other) => other === row || !other.hidden);
		const next = rows[rows.indexOf(row) + 1] || rows[rows.indexOf(row) - 1];
		row.remove();
		if (focused) (next ? next.querySelector('.open') : document.querySelector('a[href="/concerts/choose"]')).focus();
		const total = document.getElementById('total');
		total.textContent = total.textContent - 1;
		const waiting = document.getElementById('waiting');
		if (waiting && 'waiting' in row.dataset) waiting.textContent -= 1;
		if ('common' in row.dataset) document.getElementById('common').textContent -= 1;
		// "Approve all that look right" sends one field for each band it counts.
		const seen = document.querySelector('input[name="seen"][value^="' + row.dataset.id + ':"]');
		if (seen) {
			const form = seen.form;
			seen.remove();
			const left = form.querySelectorAll('input[name="seen"]').length;
			document.getElementById('right').textContent = left;
			if (!left) form.remove();
		}
		return 'Removed ' + name + '.';
	});
}
list.addEventListener('click', (event) => {
	const speaker = event.target.closest('button.speaker');
	if (speaker) {
		const row = speaker.closest('.row');
		const volume = speaker.closest('.volume');
		const input = volume.querySelector('input');
		const muted = speaker.getAttribute('aria-pressed') !== 'true';
		speaker.setAttribute('aria-pressed', muted);
		volume.toggleAttribute('data-muted', muted);
		input.disabled = muted;
		show(input);
		const name = row.querySelector('.name').textContent;
		send('/concerts/bands/mute', { id: row.dataset.id, muted: muted ? 1 : 0 }, () => (muted ? 'Muted ' : 'Unmuted ') + name + '.');
		return;
	}
	const row = event.target.closest('.row');
	if (event.target.closest('.remove')) {
		asked = row;
		document.getElementById('ask-title').textContent = 'Stop watching ' + row.querySelector('.name').textContent + '?';
		// Escape leaves the value as it was, so it is emptied first.
		ask.returnValue = '';
		ask.showModal();
		// Not "Stop watching", so that Enter does not remove a band by accident.
		return ask.querySelector('[value=keep]').focus();
	}
	if (event.target.matches('.open')) return toggle(event.target);
	// Anywhere else on the row, unless text was selected.
	if (!row || event.target.closest(OWN) || pressed?.closest(OWN) || String(getSelection())) return;
	toggle(row.querySelector('.open'));
});
// The photo of an open row is drawn from the original, as the version for Home will be made. Its focus
// point is saved a moment after the last click or arrow key, and drawn at once.
const treatmentFile = () => import('${PHOTO_TREATMENT}');
const originals = new Map();
const points = new Map();
const SIZE = { width: 1120, height: 440 };
const sourceOf = (crop) => (crop.dataset.use === '0' && crop.dataset.header) || crop.dataset.square;
const focusOf = (crop) => ({ x: Number(crop.dataset.x), y: Number(crop.dataset.y) });
async function draw(crop) {
	const source = sourceOf(crop);
	if (!originals.has(source)) {
		const image = new Image();
		image.crossOrigin = 'anonymous';
		image.src = source;
		originals.set(source, image.decode().then(() => image));
	}
	const canvas = crop.querySelector('canvas');
	try {
		const [image, { treatPhoto }] = await Promise.all([originals.get(source), treatmentFile()]);
		// Switched meanwhile: the other call draws.
		if (source !== sourceOf(crop)) return;
		canvas.getContext('2d').drawImage(treatPhoto(image, { size: SIZE, tone: 'pink', focus: focusOf(crop) }), 0, 0);
		canvas.hidden = false;
	} catch {
		canvas.hidden = true;
	}
}
function sendCrop(crop, fields) {
	const row = crop.closest('.row');
	const name = row.querySelector('.name').textContent;
	send('/concerts/bands/photos/crop', { id: row.dataset.id, ...fields }, () => {
		dispatchEvent(new CustomEvent('recrop', { detail: Number(row.dataset.id) }));
		return 'Saved the photo of ' + name + '.';
	});
}
function flush(crop) {
	clearTimeout(points.get(crop));
	if (points.delete(crop)) sendCrop(crop, { x: crop.dataset.x, y: crop.dataset.y });
}
addEventListener('pagehide', () => [...points.keys()].forEach(flush));
// Moves the point, to where \`to\` says for one axis: with the start and the length of what is shown and the
// length of the original.
async function point(crop, to) {
	const source = sourceOf(crop);
	const image = await originals.get(source);
	const { chooseCrop } = await treatmentFile();
	if (!image || source !== sourceOf(crop)) return;
	const shown = chooseCrop(image.naturalWidth, image.naturalHeight, SIZE, focusOf(crop));
	const clamp = (value) => Math.min(1, Math.max(0, value)).toFixed(2);
	const { x, y } = focusOf(crop);
	crop.dataset.x = clamp(to(0, shown.x, shown.width, image.naturalWidth, x));
	crop.dataset.y = clamp(to(1, shown.y, shown.height, image.naturalHeight, y));
	draw(crop);
	clearTimeout(points.get(crop));
	points.set(crop, setTimeout(flush, 600, crop));
}
const ARROWS = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] };
list.addEventListener('keydown', (event) => {
	const step = event.target.matches('canvas') && ARROWS[event.key];
	if (!step) return;
	event.preventDefault();
	// From the middle of what is shown, so that every press shows. Along a side that is not cut, from the point.
	point(event.target.closest('.crop'), (axis, start, length, full, focus) =>
		step[axis] ? (length < full - 1 ? (start + length / 2) / full : focus) + step[axis] : focus).catch(() => {});
});
list.addEventListener('click', (event) => {
	const crop = event.target.closest('.crop');
	if (!crop) return;
	if (event.target.matches('canvas')) {
		const box = event.target.getBoundingClientRect();
		const at = [(event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height];
		point(crop, (axis, start, length, full) => (start + at[axis] * length) / full).catch(() => {});
	} else if (event.target.matches('.other')) {
		// A point that still waits belongs to the picture that goes.
		clearTimeout(points.get(crop));
		points.delete(crop);
		const square = crop.dataset.use === '0' ? '1' : '0';
		crop.dataset.use = square;
		crop.dataset.x = 0.5;
		crop.dataset.y = 0.35;
		event.target.textContent = 'Use the ' + (square === '1' ? 'wide' : 'square') + ' photo';
		sendCrop(crop, { square });
		draw(crop);
	}
});
document.querySelectorAll('.row:has([aria-expanded=true]) .crop').forEach(draw);
// Asks every 15 seconds for the photo addresses that rows still wait for, and not while the tab is
// hidden. After five minutes it asks one last time, and a square that still waits goes away.
const lastAsk = Date.now() + 5 * 60 * 1000;
async function askForPhotos() {
	const tiles = [...list.querySelectorAll('.photo[data-wait]')];
	if (!tiles.length) return;
	if (document.hidden) return document.addEventListener('visibilitychange', askForPhotos, { once: true });
	let last = Date.now() > lastAsk;
	try {
		const ids = new URLSearchParams(tiles.map((tile) => ['id', tile.closest('.row').dataset.id]));
		const response = await fetch('/concerts/bands/photos?' + ids);
		// The login has ended, so asking again is no use.
		if (response.status === 401) last = true;
		const states = response.ok ? await response.json() : {};
		for (const tile of tiles) {
			const address = states[tile.closest('.row').dataset.id];
			if (typeof address !== 'string') continue;
			delete tile.dataset.wait;
			// Observed anew, so that the observer says again whether it is near.
			done(tile);
			if (address.startsWith('https://i.scdn.co/')) {
				tile.dataset.photo = address;
				watchPhoto(tile);
			} else tile.classList.add('none');
		}
	} catch {
		// It asks again, unless this was the last time.
	}
	if (!last) return setTimeout(askForPhotos, 15000);
	for (const tile of tiles.filter((tile) => 'wait' in tile.dataset)) {
		delete tile.dataset.wait;
		done(tile);
		tile.classList.add('none');
	}
}
setTimeout(askForPhotos, 15000);
`;

// Plays the eye's animation once, on mouse hover and on keyboard focus. From the logo kit's eye-hover.mjs.
// In a function of its own, so that its names cannot meet those of the other scripts on the page.
export const EYE_SCRIPT = `
(() => {
	const link = document.getElementById('home');
	const logo = link.querySelector('[data-eye-logo]');
	const canvas = logo.querySelector('canvas');
	const context = canvas.getContext('2d');
	// The sprite sheet: tiles of 144 x 96, six to a row. How long each of its frames stays, in milliseconds.
	const take = [20, ...Array(11).fill(20), 500, ...Array(11).fill(20), 500, ...Array(8).fill(20)];
	let duration = 0;
	const frameEnds = take.map((delay) => (duration += delay));
	const sprite = new Image();
	const ready = new Promise((resolve) => {
		sprite.onload = () => resolve(true);
		sprite.onerror = () => resolve(false);
	});
	sprite.src = logo.dataset.sprite;
	const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
	let animation = 0;
	let busy = false;

	function draw(index) {
		context.clearRect(0, 0, 144, 96);
		context.drawImage(sprite, (index % 6) * 144, Math.floor(index / 6) * 96, 144, 96, 0, 0, 144, 96);
	}
	function stop() {
		cancelAnimationFrame(animation);
		logo.removeAttribute('data-playing');
		busy = false;
	}
	async function play() {
		if (busy || reduceMotion.matches) return;
		busy = true;
		if (!(await ready) || reduceMotion.matches) return stop();
		draw(0);
		logo.setAttribute('data-playing', '');
		let start;
		let index = 0;
		animation = requestAnimationFrame(function tick(now) {
			start ??= now;
			if (now - start >= duration) return stop();
			const previous = index;
			while (now - start >= frameEnds[index]) index++;
			if (previous !== index) draw(index);
			animation = requestAnimationFrame(tick);
		});
	}
	// On the welcome page it also plays by itself, once.
	if (link.closest('.welcome')) play();
	link.addEventListener('pointerenter', (event) => event.pointerType !== 'touch' && play());
	link.addEventListener('focus', () => link.matches(':focus-visible') && play());
	reduceMotion.addEventListener('change', () => reduceMotion.matches && stop());
})();
`;

// Selects a concert of the queue. The address names it, after the #. No element has that as its id, so the
// browser does not jump anywhere by itself.
export const PLAYER_SCRIPT = `
const player = document.querySelector('.player');
const list = player.querySelector('aside ol');
const items = [...list.querySelectorAll('a')];
const skips = [['prev', -1], ['next', 1]].map(([id, step]) => [document.getElementById(id), step]);
const play = document.getElementById('play');
let at = 0;
function reveal() {
	const row = items[at];
	if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
	else list.scrollTop = Math.max(list.scrollTop, row.offsetTop + row.offsetHeight - list.clientHeight);
}
// Each concert has its own picture, and all of a band have one address. An address is given to all of them
// at once, which asks for it once, and never a second time.
const addressOf = (item) => player.querySelector('.now[data-key="' + item.dataset.key + '"] img')?.dataset.src;
const loads = new Map();
function load(address) {
	if (address && !loads.has(address)) {
		loads.set(address, new Promise((done) => {
			for (const image of player.querySelectorAll('img[data-src="' + address + '"]')) {
				image.onload = image.onerror = done;
				image.src = address;
			}
		}));
	}
	return loads.get(address);
}
// The selected photo, then up to 10 others, one after another: by the distance of their band's nearest
// concert, and at one distance the concert ahead first. A selection starts this anew.
let turn = 0;
async function loadAhead() {
	const mine = ++turn;
	const chosen = addressOf(items[at]);
	const nearest = items.map((item, index) => index).sort((a, b) => Math.abs(a - at) - Math.abs(b - at) || b - a);
	const others = new Set(nearest.map((index) => addressOf(items[index])));
	others.delete(chosen);
	others.delete(undefined);
	await load(chosen);
	if (navigator.connection?.saveData) return;
	for (const address of [...others].slice(0, 10)) {
		if (turn !== mine) return;
		await load(address);
	}
}
// A concert that is about to be chosen.
for (const type of ['pointerover', 'focusin', 'pointerdown']) {
	list.addEventListener(type, (event) => {
		const item = event.target.closest('a');
		if (item) load(addressOf(item));
	});
}
function select() {
	at = Math.max(0, items.findIndex((item) => item.hash === location.hash));
	const { key } = items[at].dataset;
	loadAhead();
	for (const part of player.querySelectorAll('.now, .countdown')) part.hidden = part.dataset.key !== key;
	items.forEach((item, index) => (index === at ? item.setAttribute('aria-current', 'true') : item.removeAttribute('aria-current')));
	// Not the disabled attribute, which would take the focus away from a button at the end of the queue.
	for (const [button, step] of skips) button.setAttribute('aria-disabled', String(!items[at + step]));
	const now = player.querySelector('.now:not([hidden])');
	play.toggleAttribute('hidden', !now.dataset.play);
	if (now.dataset.play) play.href = now.dataset.play;
	reveal();
	return now.dataset.said;
}
for (const [button, step] of skips) button.addEventListener('click', () => items[at + step] && (location.hash = items[at + step].hash));
// On a narrow screen the queue is below the player.
list.addEventListener('click', (event) => event.target.closest('a') && matchMedia('(max-width: 720px)').matches && player.scrollIntoView());
document.getElementById('toggle').addEventListener('click', (event) => {
	const closed = player.classList.toggle('closed');
	event.target.setAttribute('aria-expanded', String(!closed));
	if (!closed) reveal();
});
addEventListener('hashchange', () => (document.getElementById('selected').textContent = select()));
select();
`;
