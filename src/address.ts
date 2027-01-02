// How an address is written for a person. Only the text of a link: where it leads, and its title,
// are the address as it is.

/** The most characters of what follows the host, and how many of them are its end. */
const MAX_REST = 48;
const END = 16;

/** Keeps right-to-left letters from changing places with what stands around them. */
const isolated = (text: string) => `\u2068${text}\u2069`;

/** The letters of a label without its `xn--` (RFC 3492). Throws when it is not one. */
function fromPunycode(label: string): string {
	const basic = Math.max(label.lastIndexOf('-'), 0);
	const letters = [...label.slice(0, basic)];
	let code = 128;
	let place = 0;
	let bias = 72;
	for (let at = basic ? basic + 1 : 0; at < label.length; ) {
		const before = place;
		for (let weight = 1, k = 36; ; k += 36) {
			const char = label.charCodeAt(at++);
			const digit = char >= 48 && char <= 57 ? char - 22 : (char | 32) - 97;
			// Past the end of the label it is not a number, which fails here too.
			if (!(digit >= 0 && digit < 36)) throw new Error('Not punycode.');
			place += digit * weight;
			const least = Math.min(Math.max(k - bias, 1), 26);
			if (digit < least) break;
			weight *= 36 - least;
		}
		const length = letters.length + 1;
		let delta = Math.floor((place - before) / (before ? 2 : 700));
		delta += Math.floor(delta / length);
		let k = 0;
		for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
		bias = k + Math.floor((36 * delta) / (delta + 38));
		code += Math.floor(place / length);
		place %= length;
		letters.splice(place++, 0, String.fromCodePoint(code));
	}
	return letters.join('');
}

function label(text: string): string {
	if (!text.startsWith('xn--')) return text;
	try {
		return fromPunycode(text.slice(4));
	} catch {
		return text;
	}
}

/**
 * A host name in its own letters. The spelling with `xn--` follows it, because letters of another
 * script can look like Latin ones.
 */
export function readableHost(host: string): string {
	const letters = host.split('.').map(label).join('.');
	return letters === host ? host : `${isolated(letters)} (${host})`;
}

/**
 * Writes the percent-encoded letters and digits of other scripts. Everything else stays encoded:
 * it could be invisible, change the direction of the text or pass for a part of the address.
 */
const decoded = (text: string) =>
	text.replace(/(%[89a-f][0-9a-f])+/gi, (run) => {
		try {
			return decodeURIComponent(run).replace(/[^\p{L}\p{M}\p{N}]/gu, encodeURIComponent);
		} catch {
			return run;
		}
	});

function shortened(text: string): string {
	const letters = Array.from(text);
	return letters.length <= MAX_REST ? text : `${letters.slice(0, MAX_REST - END - 1).join('')}…${letters.slice(-END).join('')}`;
}

/** Whether an address has letters that are written as codes. */
export function isEncoded(address: string): boolean {
	if (!URL.canParse(address)) return false;
	const { hostname, pathname, search } = new URL(address);
	return /(^|\.)xn--/.test(hostname) || /%[89a-f]/i.test(pathname + search);
}

/** An address without its scheme. One with letters written as codes is decoded, and shortened after the host. */
export function readableAddress(address: string): string {
	const asItIs = (text: string) => text.replace(/^https?:\/\/|\/$/g, '');
	if (!isEncoded(address)) return asItIs(address);
	const { href, protocol, hostname, host, username, password } = new URL(address);
	// Only an address that is refused has these. It is not made to look simpler.
	if (username || password) return asItIs(href);
	const rest = decoded(href.slice(protocol.length + 2 + host.length)).replace(/\/$/, '');
	const port = host.slice(hostname.length);
	return readableHost(hostname) + port + (rest && isolated(shortened(rest)));
}
