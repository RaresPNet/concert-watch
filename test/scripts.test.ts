import { describe, expect, it } from 'vitest';
import { PLAYER_SCRIPT } from '../src/scripts';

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
		(_: string, run: () => void) => (changed = run),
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
