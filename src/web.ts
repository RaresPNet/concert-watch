// Addresses and pages from outside. Only a public web page is ever fetched, however it is reached.

const MAX_REDIRECTS = 5;
/** For the whole chain of redirects and the reading of the page. */
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1_000_000;
/** The same for a page that is read for its concerts. Mostly such a page is long because of its scripts, which cost little to skip. */
export const MAX_PAGE = 2_000_000;

// Endings of names that lead to a local or private network, or nowhere.
const INTERNAL = '\\.(arpa|corp|example|home|internal|intranet|invalid|lan|local|localdomain|localhost|onion|private|test)';
// The app itself. Any workers.dev address may be its connector.
const OWN = '(raresp\\.net|workers\\.dev)';
const REFUSED = new RegExp(`(${INTERNAL}|(^|\\.)${OWN})$`);
// An ending of letters. This leaves out IP addresses in every spelling, and single words.
const ENDING = '\\.([a-z]{2,}|xn--[a-z0-9-]+)';
const PUBLIC = new RegExp(`${ENDING}$`);

/**
 * The same rules as one pattern, for a browser that asks nothing else about what a page loads. It is tested
 * against whole addresses as a browser writes them, and allows at most what `publicUrl` allows.
 */
export const PUBLIC_PATTERN = `^https?://(?![^/?#]*${INTERNAL}\\.?([/?#]|$))(?!([^/?#]*\\.)?${OWN}\\.?([/?#]|$))[a-z0-9_-]+(\\.[a-z0-9_-]+)*${ENDING}\\.?([/?#]|$)`;

export const USER_AGENT = 'concert-watch';

/**
 * The address as it is stored and fetched, or null when it is not that of a public web page. A stored
 * address passes again unchanged. So there is no limit on length here: storing makes some letters longer.
 */
export function publicUrl(text: string): string | null {
	if (!URL.canParse(text)) return null;
	const url = new URL(text);
	const host = url.hostname.replace(/\.+$/, '');
	const web = url.protocol === 'https:' || url.protocol === 'http:';
	// A port that is the usual one is left out by the parser.
	if (!web || url.username || url.password || url.port) return null;
	if (!PUBLIC.test(host) || REFUSED.test(host)) return null;
	url.hash = '';
	return url.href;
}

/**
 * Whether the page at a public address can be opened. `refused` means that it sends on to an address
 * that is not public. Cloudflare itself refuses names that resolve to a private address. `read` is
 * given the start of a page that opened, what the site says about its version, where it ended up, and whether it was
 * longer than `most`. With `since`, the site is asked whether the page changed, and `same` is called instead of `read`
 * when it did not.
 */
export async function openPage(
	address: string,
	read?: (text: string, headers: Headers, address: string, cut: boolean) => void,
	most = MAX_BYTES,
	since?: { etag: string | null; modified: string | null; same: () => void },
): Promise<'opened' | 'unopened' | 'refused'> {
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	let next = address;
	try {
		for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
			const response = await fetch(next, {
				redirect: 'manual',
				signal,
				headers: {
					accept: 'text/html',
					'user-agent': USER_AGENT,
					...(since?.etag && { 'if-none-match': since.etag }),
					...(since?.modified && { 'if-modified-since': since.modified }),
				},
			});
			if (response.status === 304 && (since?.etag || since?.modified)) {
				since.same();
				return 'opened';
			}
			const location = response.status >= 300 && response.status < 400 && response.headers.get('location');
			if (location) {
				await response.body?.cancel();
				const target = publicUrl(new URL(location, next).href);
				if (!target) return 'refused';
				next = target;
				continue;
			}
			if (!response.ok || !/^text\/|html/.test(response.headers.get('content-type') ?? '')) {
				await response.body?.cancel();
				return 'unopened';
			}
			await readStart(response, most, read && ((text, headers, cut) => read(text, headers, next, cut)));
			return 'opened';
		}
	} catch {
		// No answer, too slow or not an address. All the same to the person.
	}
	return 'unopened';
}

/** Reads the page up to the size limit, so that one that stops half way counts as not opened. */
async function readStart(response: Response, most: number, read?: (text: string, headers: Headers, cut: boolean) => void): Promise<void> {
	const reader = response.body?.getReader();
	if (!reader) return;
	const decoder = new TextDecoder();
	let text = '';
	let size = 0;
	// Until the end is seen. One that ends just at the limit counts as cut, rather than waiting for more.
	let cut = true;
	while (size < most) {
		const { done, value } = await reader.read();
		if (done) {
			cut = false;
			break;
		}
		size += value.byteLength;
		if (read) text += decoder.decode(value, { stream: true });
	}
	// Does nothing when the page has ended.
	await reader.cancel();
	read?.(text, response.headers, cut);
}
