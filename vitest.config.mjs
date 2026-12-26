import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// What `rules` in wrangler.jsonc does for the Worker: an imported file of these arrives as its bytes.
const images = {
	name: 'images-as-bytes',
	enforce: 'pre',
	load(id) {
		if (!/(\.(png|webp|ico)|photo-treatment\.js)$/.test(id)) return;
		return `export default Uint8Array.from(atob('${readFileSync(id, 'base64')}'), (c) => c.charCodeAt(0)).buffer;`;
	},
};

export default defineConfig({
	plugins: [images],
	test: {
		include: ['test/**/*.test.ts'],
		// Node 22 has a fault: after a few thousand calls, `URL.canParse` returns false for some addresses
		// that are not in English. The app runs in workerd, not Node, so only the tests would see it.
		execArgv: ['--no-turbo-fast-api-calls'],
	},
});
