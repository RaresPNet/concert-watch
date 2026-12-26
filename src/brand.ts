// The logo, the tab icon and the photo treatment: the files, and the addresses the app serves them under.
// The files are part of the Worker, not static assets, which every address of the Worker would serve.

import logo from './brand/eye-logo.png';
import motion from './brand/eye-motion.webp';
import faviconPng from './brand/favicon-32.png';
import favicon from './brand/favicon.ico';
// The treatment of the band photos, as the design has it. The browser gets the file unchanged.
// @ts-expect-error: the Worker gets this file as its bytes, not as a module: see `rules` in wrangler.jsonc.
import treatment from '../design/photo-treatment.js';

/** The address holds a fingerprint (FNV-1a) of the content, so a changed file is fetched anew. */
export function addressOf(name: string, data: ArrayBuffer): string {
	let print = 0x811c9dc5;
	for (const byte of new Uint8Array(data)) print = Math.imul(print ^ byte, 0x01000193);
	return `/concerts/${name.replace('.', `.${(print >>> 0).toString(16).padStart(8, '0')}.`)}`;
}

const FILES = new Map<string, { data: ArrayBuffer; type: string }>();

function add(name: string, data: ArrayBuffer, type: string): string {
	const address = addressOf(name, data);
	FILES.set(address, { data, type });
	return address;
}

export const LOGO = add('eye-logo.png', logo, 'image/png');
/** The sprite sheet of the animation. */
export const MOTION = add('eye-motion.webp', motion, 'image/webp');
export const FAVICON_PNG = add('favicon-32.png', faviconPng, 'image/png');
export const FAVICON = add('favicon.ico', favicon, 'image/x-icon');
export const PHOTO_TREATMENT = add('photo-treatment.js', treatment, 'text/javascript; charset=utf-8');

/** The file at this address. Browsers keep it for a year, because a new content has a new address. */
export function brandFile(path: string): Response | null {
	const file = FILES.get(path);
	if (!file) return null;
	return new Response(file.data, {
		headers: { 'content-type': file.type, 'cache-control': 'public, max-age=31536000, immutable' },
	});
}
