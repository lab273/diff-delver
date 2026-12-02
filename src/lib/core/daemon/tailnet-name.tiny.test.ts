import { describe, expect, it } from 'vitest';
import { parseAccountId } from '../account-id.tiny.ts';
import { parseTailnetName } from './tailnet-name.tiny.ts';

function name(value: string): string | undefined {
	const parsed = parseTailnetName(value);
	return parsed.ok ? parsed.value : undefined;
}

describe('a tailnet name', () => {
	it('is a DNS name of two labels or more, in lowercase, without a trailing dot', () => {
		expect(name('laptop.example-tailnet.ts.net')).toBe('laptop.example-tailnet.ts.net');
		expect(name('Laptop.Example-Tailnet.TS.NET.')).toBe('laptop.example-tailnet.ts.net');
		expect(name('a.b')).toBe('a.b');
	});

	it('is nothing else', () => {
		for (const value of [
			'',
			'laptop',
			'.ts.net',
			'laptop..ts.net',
			'-laptop.ts.net',
			'laptop-.ts.net',
			'lap top.ts.net',
			'laptop.ts.net:12321',
			'laptop.ts.net/',
			'laptop_1.ts.net',
			`${'a'.repeat(64)}.ts.net`
		]) {
			expect(name(value), value).toBeUndefined();
		}
	});
});

describe('an account', () => {
	it('is a user id from 0 up to the one that stands for none', () => {
		expect(parseAccountId(0).ok).toBe(true);
		expect(parseAccountId(1000).ok).toBe(true);
		expect(parseAccountId(0xfffffffe).ok).toBe(true);
		expect(parseAccountId(0xffffffff).ok).toBe(false);
		expect(parseAccountId(-1).ok).toBe(false);
		expect(parseAccountId(1.5).ok).toBe(false);
	});
});
