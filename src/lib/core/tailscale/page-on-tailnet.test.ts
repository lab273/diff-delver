import { describe, expect, it } from 'vitest';
import { parseTailnetAddress, type TailnetAddress } from '../daemon/tailnet-address.tiny.ts';
import { pageOnTailnet } from './page-on-tailnet.ts';

function address(): TailnetAddress {
	const parsed = parseTailnetAddress('https://laptop.example-tailnet.ts.net:12321');
	if (!parsed.ok) throw new Error('The address does not parse.');
	return parsed.value;
}

describe('the page on the tailnet', () => {
	it('is the tailnet address with the page’s path and query', () => {
		expect(pageOnTailnet(address(), new URL('http://127.0.0.1:12321/'))).toBe(
			'https://laptop.example-tailnet.ts.net:12321/'
		);
		expect(pageOnTailnet(address(), new URL('http://127.0.0.1:4000/diffs/r_1?review=2'))).toBe(
			'https://laptop.example-tailnet.ts.net:12321/diffs/r_1?review=2'
		);
	});

	it('never carries an entry code, nor what follows #', () => {
		expect(
			pageOnTailnet(
				address(),
				new URL('http://127.0.0.1:12321/diffs/r_1?entry=0123456789abcdef&review=2#top')
			)
		).toBe('https://laptop.example-tailnet.ts.net:12321/diffs/r_1?review=2');
		expect(
			pageOnTailnet(address(), new URL('http://127.0.0.1:12321/storage?entry=0123456789abcdef'))
		).toBe('https://laptop.example-tailnet.ts.net:12321/storage');
	});

	it('keeps a page’s other parameters, written again as URLSearchParams writes them', () => {
		expect(
			pageOnTailnet(address(), new URL('http://127.0.0.1:12321/choose?directory=%2Fsrc%2Fshop'))
		).toBe('https://laptop.example-tailnet.ts.net:12321/choose?directory=%2Fsrc%2Fshop');
		expect(
			pageOnTailnet(address(), new URL('http://127.0.0.1:12321/choose?directory=/src/shop'))
		).toBe('https://laptop.example-tailnet.ts.net:12321/choose?directory=%2Fsrc%2Fshop');
	});
});
