import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * An IP address in one form only, so two that are the same address are the
 * same text: IPv4 in dotted decimal (`100.101.102.103`), IPv6 in lowercase with
 * the longest run of zeros shortened to `::` (RFC 5952), and an IPv4 address
 * written as IPv6 (`::ffff:100.101.102.103`) as the IPv4 address it is, since
 * a system may give either for the same connection.
 */
export type IpAddress = Tiny<string, 'IpAddress'>;

export interface InvalidIpAddress {
	readonly kind: 'InvalidIpAddress';
	readonly value: string;
}

function ipv4Bytes(text: string): number[] | undefined {
	const parts = text.split('.');
	if (parts.length !== 4) return undefined;
	const bytes: number[] = [];
	for (const part of parts) {
		if (!/^(?:0|[1-9][0-9]{0,2})$/.test(part)) return undefined;
		const byte = Number(part);
		if (byte > 255) return undefined;
		bytes.push(byte);
	}
	return bytes;
}

/** The 16-bit words of some colon-separated groups, the last of which may be IPv4. */
function words(groups: readonly string[], last: boolean): number[] | undefined {
	const out: number[] = [];
	for (const [i, group] of groups.entries()) {
		if (last && i === groups.length - 1 && group.includes('.')) {
			const v4 = ipv4Bytes(group);
			if (v4 === undefined) return undefined;
			out.push(((v4[0] ?? 0) << 8) | (v4[1] ?? 0), ((v4[2] ?? 0) << 8) | (v4[3] ?? 0));
		} else {
			if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined;
			out.push(parseInt(group, 16));
		}
	}
	return out;
}

function ipv6Bytes(text: string): number[] | undefined {
	const halves = text.toLowerCase().split('::');
	if (halves.length > 2) return undefined;
	const split = (half: string): string[] => (half === '' ? [] : half.split(':'));
	const [front = '', back] = halves;
	const head = words(split(front), back === undefined);
	const tail = back === undefined ? [] : words(split(back), true);
	if (head === undefined || tail === undefined) return undefined;
	const missing = 8 - head.length - tail.length;
	if (back === undefined ? missing !== 0 : missing < 1) return undefined;
	const all = [...head, ...Array<number>(Math.max(missing, 0)).fill(0), ...tail];
	return all.flatMap((word) => [word >> 8, word & 0xff]);
}

/** `bytes`, 4 or 16 of them, in the one form; IPv4 written as IPv6 becomes IPv4. */
function canonical(bytes: readonly number[]): string {
	const mapped =
		bytes.length === 16 &&
		bytes.slice(0, 10).every((byte) => byte === 0) &&
		bytes[10] === 0xff &&
		bytes[11] === 0xff;
	if (bytes.length === 4 || mapped) return bytes.slice(-4).join('.');
	const groups: number[] = [];
	for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
	// The longest run of two or more zero groups, the first of those as long.
	let best = { at: -1, length: 1 };
	for (let i = 0; i < 8;) {
		let j = i;
		while (j < 8 && groups[j] === 0) j += 1;
		if (j - i > best.length) best = { at: i, length: j - i };
		i = j === i ? i + 1 : j;
	}
	const hex = groups.map((group) => group.toString(16));
	if (best.at === -1) return hex.join(':');
	const before = hex.slice(0, best.at).join(':');
	const after = hex.slice(best.at + best.length).join(':');
	return `${before}::${after}`;
}

export function parseIpAddress(value: string): Result<IpAddress, InvalidIpAddress> {
	const bytes = value.includes(':') ? ipv6Bytes(value) : ipv4Bytes(value);
	if (bytes === undefined) return err({ kind: 'InvalidIpAddress', value });
	return ok(canonical(bytes) as IpAddress);
}

/** The address of 4 or 16 bytes, in network order. */
export function ipAddressOfBytes(bytes: readonly number[]): Result<IpAddress, InvalidIpAddress> {
	if (
		(bytes.length !== 4 && bytes.length !== 16) ||
		!bytes.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
	) {
		return err({ kind: 'InvalidIpAddress', value: bytes.join(',') });
	}
	return ok(canonical(bytes) as IpAddress);
}

/** The bytes of an address, in network order: 4 for IPv4, 16 for IPv6. */
export function ipAddressBytes(address: IpAddress): readonly number[] {
	return (address.includes(':') ? ipv6Bytes(address) : ipv4Bytes(address)) ?? [];
}
