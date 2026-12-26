import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAKE_PHOTOS_SCRIPT, PLAYER_SCRIPT } from '../src/scripts';

// The page scripts, run with stand-ins for the parts of the browser that they use.

/** Lets everything that waits for an answer go on. */
const settle = () => new Promise((done) => setTimeout(done));

/** Home with one concert in the queue for each entry: the name of its band. Every picture loads at once. */
async function home(bands: string[], { saveData = false, broken = '' } = {}) {
	/** The address of each request, in order. */
	const asked: string[] = [];
	const images = bands.map((band) => {
		const image = {
			dataset: { src: band },
			onload: () => {},
			onerror: () => {},
			set src(address: string) {
				if (!asked.includes(address)) asked.push(address);
				setTimeout(() => (address === broken ? image.onerror() : image.onload()));
			},
		};
		return image;
	});
	const on = new Map<string, (event: unknown) => void>();
	const element = () => ({ setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, addEventListener() {}, dataset: {} });
	const items = bands.map((_, index) => ({ ...element(), dataset: { key: String(index) }, hash: `#concert-${index}`, offsetTop: 0, offsetHeight: 0 }));
	const list = { querySelectorAll: () => items, addEventListener: (type: string, run: (event: unknown) => void) => on.set(type, run), scrollTop: 0, clientHeight: 0 };
	const player = {
		querySelector: (selector: string) => {
			if (selector === 'aside ol') return list;
			const key = /data-key="(\d+)"/.exec(selector)?.[1];
			return key === undefined ? element() : images[Number(key)];
		},
		querySelectorAll: (selector: string) => images.filter((image) => selector === `img[data-src="${image.dataset.src}"]`),
	};
	const location = { hash: '' };
	let changed = () => {};
	new Function('document', 'location', 'navigator', 'addEventListener', 'matchMedia', PLAYER_SCRIPT)(
		{ querySelector: () => player, getElementById: () => element() },
		location,
		{ connection: { saveData } },
		(...heard: unknown[]) => (changed = heard[1] as () => void),
		() => ({ matches: false }),
	);
	for (let i = 0; i < 40; i++) await settle();
	return {
		asked,
		point: (type: string, index: number) => on.get(type)!({ target: { closest: () => items[index] } }),
		select: async (index: number) => {
			location.hash = items[index].hash;
			changed();
			for (let i = 0; i < 40; i++) await settle();
		},
	};
}

describe('the photos on Home', () => {
	const tour = [...Array(12).fill('A'), 'B', 'B', ...Array(5).fill('A'), 'C'];
	const thirty = Array.from({ length: 30 }, (_, i) => `band${i}`);

	it('loads one for each band of a long tour, the selected one first', async () => {
		const page = await home(tour);
		expect(page.asked).toEqual(['A', 'B', 'C']);
		for (const index of [12, 19, 15]) await page.select(index);
		expect(page.asked).toHaveLength(3);
	});

	it('loads at most 10 ahead, the nearest first, and after a jump from the new place', async () => {
		const page = await home(thirty);
		expect(page.asked).toEqual(thirty.slice(0, 11));
		await page.select(20);
		expect(page.asked.slice(11)).toEqual(['band20', 'band21', 'band19', 'band22', 'band18', 'band23', 'band17', 'band24', 'band16', 'band25', 'band15']);
	});

	it('loads what is about to be chosen at once, and with data saving only that and the selected one', async () => {
		const page = await home(thirty, { saveData: true });
		for (const [type, index] of [['pointerover', 5], ['focusin', 7], ['pointerdown', 9], ['pointerover', 5]] as const) page.point(type, index);
		expect(page.asked).toEqual(['band0', 'band5', 'band7', 'band9']);
	});

	it('goes on after a photo that fails to load', async () => {
		expect((await home(tour, { broken: 'B' })).asked).toEqual(['A', 'B', 'C']);
	});
});

type Sent = { address: string; body: string };

/**
 * A page that makes the photo of one band. `uploads` gives each upload its status, or null when no answer
 * comes. `during` runs in the middle of the first upload.
 */
async function makes(uploads: (number | null)[], { during = (() => {}) as (emit: (type: string, detail?: unknown) => void) => void, loads = true } = {}) {
	vi.useFakeTimers();
	const sent: Sent[] = [];
	const on = new Map<string, (event: unknown) => void>();
	const emit = (type: string, detail?: unknown) => on.get(type)?.({ detail });
	let listed = false;
	const fetch = async (address: string, init?: { body: unknown }) => {
		if (address.includes('/missing')) {
			const versions = listed ? [] : [{ kind: 'player-pink', width: 1, height: 1, tone: 'pink', source: 'wide', from: 'wide' }];
			listed = true;
			return { ok: true, json: async () => (versions.length ? [{ id: 1, focus: {}, header: null, square: null, versions }] : []) };
		}
		sent.push({ address: address.split(/[/?]/)[4], body: String(init!.body) });
		if (!address.includes('/upload')) return { ok: true };
		const first = sent.filter((one) => one.address === 'upload').length === 1;
		if (first) during(emit);
		const status = uploads.shift();
		if (!status) throw new TypeError('ended');
		return { ok: status < 300, status };
	};
	// The module of the treatment, which the script imports, is replaced.
	const script = MAKE_PHOTOS_SCRIPT.replace(/await import\('[^']*'\)/, 'await treatment');
	const treatment = { treatPhoto: () => ({ toBlob: (done: (blob: string) => void) => done('image') }) };
	class Image {
		decode = async () => {
			if (!loads) throw new Error('not loaded');
		};
	}
	// One run at a time, as the browser's locks see to it.
	let held = Promise.resolve();
	const locks = { request: (_: string, ...rest: unknown[]) => (held = held.then(() => (rest.at(-1) as (lock: object) => Promise<void>)({}))) };
	new Function('document', 'navigator', 'addEventListener', 'fetch', 'Image', 'treatment', 'setTimeout', script)(
		{ readyState: 'complete', hidden: false, addEventListener() {}, removeEventListener() {} },
		{ locks },
		(type: string, run: (event: unknown) => void) => on.set(type, run),
		fetch,
		Image,
		treatment,
		setTimeout,
	);
	await vi.advanceTimersByTimeAsync(60_000);
	return sent.map(({ address, body }) => (address === 'upload' ? 'upload' : body));
}

describe('making photos', () => {
	afterEach(() => vi.useRealTimers());

	it.each([null, 500])('tries an upload that gets %s once more', async (status) => {
		expect(await makes([status, 204])).toEqual(['upload', 'upload']);
	});

	it('reports an upload that fails twice, once, as an upload', async () => {
		expect(await makes([null, 500])).toEqual(['upload', 'upload', 'id=1&upload=1']);
	});

	it.each([400, 413])('does not try again when the image is not taken (%s), and reports it', async (status) => {
		expect(await makes([status])).toEqual(['upload', 'id=1']);
	});

	it('reports a photo that cannot be loaded', async () => {
		expect(await makes([], { loads: false })).toEqual(['id=1']);
	});

	it.each([409, 404])('stops without a report at %s', async (status) => {
		expect(await makes([status])).toEqual(['upload']);
	});

	it('neither tries again nor reports once the page is being left', async () => {
		expect(await makes([null], { during: (emit) => emit('pagehide') })).toEqual(['upload']);
	});

	it('does not report an older upload after a change of the crop', async () => {
		expect(await makes([null], { during: (emit) => emit('recrop', 1) })).toEqual(['upload']);
	});
});
