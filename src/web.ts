// Addresses and pages from outside. Only a public web page is ever fetched, however it is reached.

const MAX_REDIRECTS = 5;
/** For the whole chain of redirects and the reading of the page. */
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1_000_000;

// Endings of names that lead to a local or private network, or nowhere.
const INTERNAL = /\.(arpa|corp|example|home|internal|intranet|invalid|lan|local|localdomain|localhost|onion|private|test)$/;
// The app itself. Any workers.dev address may be its connector.
const OWN = /(^|\.)(raresp\.net|workers\.dev)$/;

/** The address as it is stored and fetched, or null when it is not that of a public web page. */
export function publicUrl(text: string): string | null {
	return text.length <= 500 && URL.canParse(text) ? publicHref(new URL(text)) : null;
}

/** The same rules without the limit on length, which is only for what is stored. */
function publicHref(url: URL): string | null {
	const host = url.hostname.replace(/\.+$/, '');
	const web = url.protocol === 'https:' || url.protocol === 'http:';
	// A port that is the usual one is left out by the parser.
	if (!web || url.username || url.password || url.port) return null;
	// A name with an ending of letters. This leaves out IP addresses in every spelling, and single words.
	if (!/\.([a-z]{2,}|xn--[a-z0-9-]+)$/.test(host) || INTERNAL.test(host) || OWN.test(host)) return null;
	url.hash = '';
	return url.href;
}

/**
 * Whether the page at a public address can be opened. `refused` means that it sends on to an address
 * that is not public. Cloudflare itself refuses names that resolve to a private address.
 */
export async function openPage(address: string): Promise<'opened' | 'unopened' | 'refused'> {
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	let next = address;
	try {
		for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
			const response = await fetch(next, {
				redirect: 'manual',
				signal,
				headers: { accept: 'text/html', 'user-agent': 'concert-watch' },
			});
			const location = response.status >= 300 && response.status < 400 && response.headers.get('location');
			if (location) {
				await response.body?.cancel();
				const target = publicHref(new URL(location, next));
				if (!target) return 'refused';
				next = target;
				continue;
			}
			if (!response.ok || !/^text\/|html/.test(response.headers.get('content-type') ?? '')) {
				await response.body?.cancel();
				return 'unopened';
			}
			await readStart(response);
			return 'opened';
		}
	} catch {
		// No answer, too slow or not an address. All the same to the person.
	}
	return 'unopened';
}

/** Reads the page up to the size limit, so that one that stops half way counts as not opened. */
async function readStart(response: Response): Promise<void> {
	const reader = response.body?.getReader();
	if (!reader) return;
	for (let size = 0; size < MAX_BYTES; ) {
		const { done, value } = await reader.read();
		if (done) return;
		size += value.byteLength;
	}
	await reader.cancel();
}
