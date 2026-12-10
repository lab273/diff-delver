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

	it('never carries what follows #', () => {
		expect(pageOnTailnet(address(), new URL('http://127.0.0.1:12321/diffs/r_1?review=2#top'))).toBe(
			'https://laptop.example-tailnet.ts.net:12321/diffs/r_1?review=2'
		);
	});

	it('keeps a page’s other parameters as its address writes them', () => {
		expect(
			pageOnTailnet(address(), new URL('http://127.0.0.1:12321/choose?directory=%2Fsrc%2Fshop'))
		).toBe('https://laptop.example-tailnet.ts.net:12321/choose?directory=%2Fsrc%2Fshop');
	});
});
