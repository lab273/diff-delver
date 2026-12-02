import { describe, expect, it } from 'vitest';
import { ipAddressBytes, ipAddressOfBytes, parseIpAddress } from './ip-address.tiny.ts';

function text(value: string): string | undefined {
	const parsed = parseIpAddress(value);
	return parsed.ok ? parsed.value : undefined;
}

describe('an IP address', () => {
	it('is read in IPv4 dotted decimal', () => {
		expect(text('100.64.0.1')).toBe('100.64.0.1');
		expect(text('0.0.0.0')).toBe('0.0.0.0');
		expect(text('255.255.255.255')).toBe('255.255.255.255');
	});

	it('is not read from anything else that looks like IPv4', () => {
		for (const value of [
			'',
			'100.64.0',
			'100.64.0.1.2',
			'256.1.1.1',
			'01.2.3.4',
			'1.2.3.4 ',
			'1.2.3.-4',
			'1.2.3.4:80',
			'localhost'
		]) {
			expect(text(value), value).toBeUndefined();
		}
	});

	it('is written in IPv6 in one form, lowercase with the longest run of zeros shortened', () => {
		expect(text('FD7A:115C:A1E0:0000:0000:0000:0000:0001')).toBe('fd7a:115c:a1e0::1');
		expect(text('fd7a:115c:a1e0::1')).toBe('fd7a:115c:a1e0::1');
		expect(text('::1')).toBe('::1');
		expect(text('::')).toBe('::');
		expect(text('1::')).toBe('1::');
		expect(text('1:0:0:2:0:0:0:3')).toBe('1:0:0:2::3');
		expect(text('1:0:0:2:0:0:3:4')).toBe('1::2:0:0:3:4');
		expect(text('1:2:3:4:5:6:7:8')).toBe('1:2:3:4:5:6:7:8');
		expect(text('1:0:2:3:4:5:6:7')).toBe('1:0:2:3:4:5:6:7');
	});

	it('takes IPv4 written as IPv6 for the IPv4 address it is', () => {
		expect(text('::ffff:100.64.0.1')).toBe('100.64.0.1');
		expect(text('::FFFF:6440:0001')).toBe('100.64.0.1');
		expect(text('0:0:0:0:0:ffff:127.0.0.1')).toBe('127.0.0.1');
		// Not a mapped address: written in IPv6 as it is.
		expect(text('::100.64.0.1')).toBe('::6440:1');
	});

	it('is not read from IPv6 that is not whole or not plain', () => {
		for (const value of [
			':',
			':::',
			'1::2::3',
			'1:2:3:4:5:6:7',
			'1:2:3:4:5:6:7:8:9',
			'1::2:3:4:5:6:7:8',
			':1:2:3:4:5:6:7',
			'1:2:3:4:5:6:7:',
			'12345::',
			'fe80::1%eth0',
			'[::1]',
			'::ffff:100.64.0',
			'::1.2.3.4:5'
		]) {
			expect(text(value), value).toBeUndefined();
		}
	});

	it('is made from its bytes and gives them back', () => {
		const v4 = ipAddressOfBytes([100, 101, 102, 103]);
		expect(v4.ok && v4.value).toBe('100.101.102.103');
		const v6 = ipAddressOfBytes([
			0xfd,
			0x7a,
			0x11,
			0x5c,
			0xa1,
			0xe0,
			...Array<number>(9).fill(0),
			2
		]);
		expect(v6.ok && v6.value).toBe('fd7a:115c:a1e0::2');
		if (v6.ok) expect(ipAddressBytes(v6.value)).toHaveLength(16);
		expect(ipAddressOfBytes([1, 2, 3]).ok).toBe(false);
		expect(ipAddressOfBytes([1, 2, 3, 256]).ok).toBe(false);
	});
});
