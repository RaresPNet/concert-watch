import { domainToASCII } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readableAddress, readableHost } from '../src/address';

/** Without the marks that keep right-to-left text in its place. */
const plain = (text: string) => text.replace(/[\u2068\u2069]/g, '');
const read = (address: string) => plain(readableAddress(new URL(address).href));

describe('a readable address', () => {
	it.each(['https://quietcircuit.example.com/tour?city=1%202', 'http://example.org/a/'.padEnd(200, 'b')])(
		'leaves one in Latin letters as it was: %s',
		(url) => expect(readableAddress(url)).toBe(url.replace(/^https?:\/\/|\/$/g, '')),
	);

	it('writes the letters of the path and the query', () => {
		expect(read('https://example.com/концерты?город=Минск')).toBe('example.com/концерты?город=Минск');
	});

	it.each(['bücher', 'группа', 'παράδειγμα', 'ليهمابتكلموشعربي؟', '他们为什么不说中文', 'аpple', 'ひとつ屋根の下2'])(
		'writes the letters of a host, with its other spelling: %s',
		(label) => {
			const name = `${label.replace('؟', '')}.example.com`;
			expect(readableHost(new URL(`https://${name}/`).hostname).replace(/[\u2068\u2069]/g, '')).toBe(`${name} (${domainToASCII(name)})`);
		},
	);

	it('keeps a host that cannot be decoded as it is', () => {
		expect(readableHost('xn--!.example.com')).toBe('xn--!.example.com');
	});

	it('keeps encoded what could hide or change the address', () => {
		// A slash, a space, a change of writing direction, a mark that looks like a slash, and a byte that is no letter.
		for (const encoded of ['%2F', '%20', '%E2%80%AE', '%E2%88%95', '%FF']) {
			expect(read(`https://example.com/a${encoded}b`)).toBe(`example.com/a${encoded}b`);
		}
	});

	it('shortens only what follows the host, and keeps the start and the end', () => {
		const host = `${'a'.repeat(60)}.example.com`;
		const text = read(`https://${host}/начало/${'ж'.repeat(200)}/конец`);
		expect(text.startsWith(`${host}/начало/`)).toBe(true);
		expect(text.endsWith('/конец')).toBe(true);
		expect(text).toContain('…');
		expect(text.length).toBeLessThan(host.length + 60);
	});

	it('keeps a port', () => {
		expect(read('https://группа.рф:8443/')).toBe('группа.рф (xn--80af0bads.xn--p1ai):8443');
	});
});
