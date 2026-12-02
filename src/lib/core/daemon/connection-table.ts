/**
 * Which account made a TCP connection, from Linux's tables of connections,
 * `/proc/net/tcp` and `/proc/net/tcp6` (DESIGN 9.2). Each row is one end of a
 * connection: its own address and port, the other end's, and the account that
 * owns that end's socket. The end that connected to the daemon is the row whose
 * own address is the daemon's peer and whose other end is the daemon's
 * listener; the daemon's own end of the same connection is the row the other
 * way round, and is always the daemon's account, so it says nothing.
 *
 * Linux writes each address as the hex of the words it keeps in memory, so the
 * bytes of an IPv4 address, and of each four-byte word of an IPv6 one, are
 * reversed on a little-endian machine: `0100007F:3039` is 127.0.0.1, port 12345.
 */
import { parseAccountId, type AccountId } from '../account-id.tiny.ts';
import { parsePortNumber, type PortNumber } from '../port-number.tiny.ts';
import { ipAddressOfBytes, type IpAddress } from './ip-address.tiny.ts';

/** One end of a connection. */
export interface Endpoint {
	readonly address: IpAddress;
	readonly port: PortNumber;
}

/** One row of a table: an end of a connection and the account that owns it. */
export interface ConnectionRow {
	readonly local: Endpoint;
	readonly remote: Endpoint;
	readonly owner: AccountId;
}

/** The order the machine keeps a word's bytes in, as Node's `os.endianness()` says it. */
export type ByteOrder = 'LE' | 'BE';

function endpointOf(text: string, order: ByteOrder): Endpoint | undefined {
	const match = /^([0-9A-Fa-f]{8}|[0-9A-Fa-f]{32}):([0-9A-Fa-f]{4})$/.exec(text);
	if (match === null) return undefined;
	const hex = match[1] ?? '';
	const bytes: number[] = [];
	for (let word = 0; word < hex.length; word += 8) {
		const wordBytes: number[] = [];
		for (let i = 0; i < 8; i += 2) wordBytes.push(parseInt(hex.slice(word + i, word + i + 2), 16));
		bytes.push(...(order === 'LE' ? wordBytes.reverse() : wordBytes));
	}
	const address = ipAddressOfBytes(bytes);
	// Port 0 is a socket that only listens, which is no connection.
	const port = parsePortNumber(parseInt(match[2] ?? '', 16));
	if (!address.ok || !port.ok) return undefined;
	return { address: address.value, port: port.value };
}

/**
 * The rows of one table, as `/proc/net/tcp` or `/proc/net/tcp6` holds it: a
 * heading, then a row per socket. A row that cannot be read is left out, so it
 * can only make a connection's account unknown, never another's.
 */
export function parseConnectionTable(text: string, order: ByteOrder): readonly ConnectionRow[] {
	const rows: ConnectionRow[] = [];
	for (const line of text.split('\n').slice(1)) {
		// sl local_address rem_address st tx:rx tr:when retrnsmt uid timeout inode …
		const fields = line.trim().split(/\s+/);
		if (fields.length < 10) continue;
		const local = endpointOf(fields[1] ?? '', order);
		const remote = endpointOf(fields[2] ?? '', order);
		const uidText = fields[7] ?? '';
		const owner = /^[0-9]+$/.test(uidText) ? parseAccountId(Number(uidText)) : undefined;
		if (local === undefined || remote === undefined || owner?.ok !== true) continue;
		rows.push({ local, remote, owner: owner.value });
	}
	return rows;
}

function sameEndpoint(a: Endpoint, b: Endpoint): boolean {
	return a.address === b.address && a.port === b.port;
}

/**
 * The account that made the connection from `peer` to `listener`, or undefined
 * when no row shows it, or two rows disagree.
 */
export function connectionOwner(
	rows: readonly ConnectionRow[],
	peer: Endpoint,
	listener: Endpoint
): AccountId | undefined {
	const owners = new Set(
		rows
			.filter((row) => sameEndpoint(row.local, peer) && sameEndpoint(row.remote, listener))
			.map((row) => row.owner)
	);
	if (owners.size !== 1) return undefined;
	const [owner] = owners;
	return owner;
}
