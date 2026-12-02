import { describe, expect, it } from 'vitest';
import { parsePortNumber } from '../port-number.tiny.ts';
import {
	connectionOwner,
	parseConnectionTable,
	type ByteOrder,
	type Endpoint
} from './connection-table.ts';
import { parseIpAddress } from './ip-address.tiny.ts';

function at(address: string, port: number): Endpoint {
	const ip = parseIpAddress(address);
	const number = parsePortNumber(port);
	if (!ip.ok || !number.ok) throw new Error('not an endpoint');
	return { address: ip.value, port: number.value };
}

const HEADING_4 =
	'  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
const HEADING_6 =
	'  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';

function row(n: number, local: string, remote: string, uid: number): string {
	return `   ${String(n)}: ${local} ${remote} 01 00000000:00000000 00:00000000 00000000  ${String(uid)}        0 1234${String(n)} 1 0000000000000000 20 4 30 10 -1`;
}

// 127.0.0.1:40000 (tailscaled, uid 0) connected to the listener at 127.0.0.1:41000 (uid 1000).
const TCP_LE = [
	HEADING_4,
	row(0, '0100007F:A028', '00000000:0000', 1000).replace(' 01 ', ' 0A '),
	row(1, '0100007F:9C40', '0100007F:A028', 0),
	row(2, '0100007F:A028', '0100007F:9C40', 1000),
	''
].join('\n');

describe('the tables of connections', () => {
	it('read each end with its addresses, ports and account, little-endian', () => {
		const rows = parseConnectionTable(TCP_LE, 'LE');
		// The listening socket has no other end, so it is no connection.
		expect(rows).toEqual([
			{ local: at('127.0.0.1', 40000), remote: at('127.0.0.1', 41000), owner: 0 },
			{ local: at('127.0.0.1', 41000), remote: at('127.0.0.1', 40000), owner: 1000 }
		]);
	});

	it('read addresses in the machine’s own byte order', () => {
		const be = [HEADING_4, row(0, '64400001:9C40', '7F000001:A028', 0)].join('\n');
		expect(parseConnectionTable(be, 'BE')[0]?.local).toEqual(at('100.64.0.1', 40000));
		expect(parseConnectionTable(be, 'LE')[0]?.local).toEqual(at('1.0.64.100', 40000));
	});

	it('read IPv6 a word at a time, and IPv4 written as IPv6 as IPv4', () => {
		const tcp6 = [
			HEADING_6,
			// fd7a:115c:a1e0::1234 port 40000, to ::1 port 41000
			row(0, '5C117AFD0000E0A10000000034120000:9C40', '00000000000000000000000001000000:A028', 0),
			// ::ffff:127.0.0.1 port 40001, to ::ffff:127.0.0.1 port 41000
			row(1, '0000000000000000FFFF00000100007F:9C41', '0000000000000000FFFF00000100007F:A028', 7)
		].join('\n');
		expect(parseConnectionTable(tcp6, 'LE')).toEqual([
			{ local: at('fd7a:115c:a1e0::1234', 40000), remote: at('::1', 41000), owner: 0 },
			{ local: at('127.0.0.1', 40001), remote: at('127.0.0.1', 41000), owner: 7 }
		]);
	});

	it('leave out rows that cannot be read', () => {
		const broken = [
			HEADING_4,
			'   0: 0100007F:9C40 0100007F:A028',
			row(1, '0100007F:9C4', '0100007F:A028', 0),
			row(2, 'XX00007F:9C40', '0100007F:A028', 0),
			row(3, '0100007F:9C40', '0100007F:A028', 0).replace('  0        0', '  -1        0'),
			row(4, '0100007F:9C40', '0100007F:A028', 4294967295),
			'garbage'
		].join('\n');
		expect(parseConnectionTable(broken, 'LE')).toEqual([]);
		expect(parseConnectionTable('', 'LE')).toEqual([]);
	});

	describe('say who made a connection', () => {
		const order: ByteOrder = 'LE';
		const rows = parseConnectionTable(TCP_LE, order);

		it('by the end whose own address is the peer and whose other end is the listener', () => {
			expect(connectionOwner(rows, at('127.0.0.1', 40000), at('127.0.0.1', 41000))).toBe(0);
		});

		it('never by the listener’s own end of it', () => {
			expect(connectionOwner(rows, at('127.0.0.1', 41000), at('127.0.0.1', 40000))).toBe(1000);
			expect(
				connectionOwner(rows.slice(1), at('127.0.0.1', 40000), at('127.0.0.1', 41000))
			).toBeUndefined();
		});

		it('not at all when no row shows it, or two rows disagree', () => {
			expect(connectionOwner(rows, at('127.0.0.1', 40002), at('127.0.0.1', 41000))).toBeUndefined();
			const twice = parseConnectionTable(
				`${TCP_LE}${row(3, '0100007F:9C40', '0100007F:A028', 5)}\n`,
				order
			);
			expect(
				connectionOwner(twice, at('127.0.0.1', 40000), at('127.0.0.1', 41000))
			).toBeUndefined();
		});
	});
});
