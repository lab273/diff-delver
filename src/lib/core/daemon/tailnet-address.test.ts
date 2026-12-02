import { describe, expect, it } from 'vitest';
import { parseTailnetAddress, tailnetAddressOf } from './tailnet-address.tiny.ts';
import { parseTailnetName } from './tailnet-name.tiny.ts';

describe('diff delver’s address on the tailnet', () => {
	it('is the machine’s tailnet name at port 12321, over HTTPS', () => {
		const name = parseTailnetName('laptop.example-tailnet.ts.net.');
		if (!name.ok) throw new Error('bad name');
		expect(tailnetAddressOf(name.value)).toBe('https://laptop.example-tailnet.ts.net:12321');
		const parsed = parseTailnetAddress('https://laptop.example-tailnet.ts.net:12321');
		expect(parsed.ok && parsed.value).toBe('https://laptop.example-tailnet.ts.net:12321');
	});

	it('is nothing else', () => {
		for (const text of [
			'http://laptop.example-tailnet.ts.net:12321',
			'https://laptop.example-tailnet.ts.net:443',
			'https://laptop.example-tailnet.ts.net',
			'https://Laptop.example-tailnet.ts.net:12321',
			'https://laptop:12321',
			'https://laptop.example-tailnet.ts.net:12321/'
		]) {
			expect(parseTailnetAddress(text).ok).toBe(false);
		}
	});
});
