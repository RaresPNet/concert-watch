import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// What `rules` in wrangler.jsonc does for the Worker: an imported image arrives as its bytes.
const images = {
	name: 'images-as-bytes',
	enforce: 'pre',
	load(id) {
		if (!/\.(png|webp|ico)$/.test(id)) return;
		return `export default Uint8Array.from(atob('${readFileSync(id, 'base64')}'), (c) => c.charCodeAt(0)).buffer;`;
	},
};

export default defineConfig({ plugins: [images], test: { include: ['test/**/*.test.ts'] } });
