/** Darwin has no /proc. Use the system tools by absolute path and fail closed on unknown output. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseAccountId, type AccountId } from '#lib/core/account-id.tiny.ts';
import { parseProcessId, type ProcessId } from '#lib/core/process-id.tiny.ts';
import type { Endpoint } from '#lib/core/daemon/connection-table.ts';

const run = promisify(execFile);

async function output(tool: string, args: readonly string[]): Promise<string | undefined> {
	try {
		const { stdout } = await run(tool, args, {
			env: { LC_ALL: 'C', TZ: 'UTC' },
			timeout: 2000,
			killSignal: 'SIGKILL',
			maxBuffer: 8 * 1024 * 1024
		});
		return stdout;
	} catch {
		return undefined;
	}
}

export function macProcess(
	pid: ProcessId,
	field: 'args' | 'lstart' | 'state' | 'uid'
): Promise<string | undefined> {
	return output('/bin/ps', ['-ww', '-p', String(pid), '-o', field + '=']);
}

function account(text: string): AccountId | undefined {
	if (!/^\d+$/.test(text)) return undefined;
	const parsed = parseAccountId(Number(text));
	return parsed.ok ? parsed.value : undefined;
}

/** The proxy is the network extension, not the menu bar app. Never trust another user's lookalike. */
export function macServiceAccount(list: string, user: number): AccountId | undefined {
	const owners = new Set<AccountId>();
	for (const line of list.split('\n')) {
		const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
		const path = match?.[2];
		if (path === undefined) continue;
		const owner = account(match?.[1] ?? '');
		if (owner === undefined || (owner !== 0 && owner !== user)) continue;
		if (
			path.endsWith('/tailscaled') ||
			path.endsWith('/io.tailscale.ipn.macsys.network-extension') ||
			path.endsWith(
				'/Tailscale.app/Contents/PlugIns/IPNExtension.appex/Contents/MacOS/IPNExtension'
			)
		)
			owners.add(owner);
	}
	return owners.size === 1 ? [...owners][0] : undefined;
}

export async function macTailscaleAccount(): Promise<AccountId | undefined> {
	const list = await output('/bin/ps', ['-axww', '-o', 'uid=,comm=']);
	return list === undefined ? undefined : macServiceAccount(list, process.getuid?.() ?? -1);
}

/** Look up the client end only. Darwin reports either pid and epid, or process:pid.
 * Never use the truncated process label as evidence of ownership. */
export function macClientPid(
	table: string,
	peer: Endpoint,
	listener: Endpoint
): ProcessId | undefined {
	const lines = table.split('\n');
	const header = lines
		.find((line) => line.startsWith('Proto '))
		?.replace('Local Address', 'Local')
		.replace('Foreign Address', 'Foreign')
		.trim()
		.split(/\s+/);
	if (header === undefined) return undefined;
	const at = header.findIndex((field) => field === 'process:pid' || field === 'pid');
	if (at < 0) return undefined;
	const local = peer.address + '.' + String(peer.port);
	const remote = listener.address + '.' + String(listener.port);
	let found: ProcessId | undefined;
	for (const line of lines) {
		const fields = line.trim().split(/\s+/);
		if (
			fields[0] !== 'tcp4' ||
			fields[3] !== local ||
			fields[4] !== remote ||
			fields[5] !== 'ESTABLISHED'
		)
			continue;
		if (found !== undefined || fields.length !== header.length) return undefined;
		const field = fields[at] ?? '';
		const digits = header[at] === 'pid' ? field : /:(\d+)$/.exec(field)?.[1];
		if (digits === undefined || !/^\d+$/.test(digits)) return undefined;
		const pid = parseProcessId(Number(digits));
		if (!pid.ok) return undefined;
		found = pid.value;
	}
	return found;
}

// Some launchers restrict access to the system connection table. lsof can still
// identify sockets visible to this account. A missing client remains unknown.
export function openSocketOwner(
	list: string,
	peer: Endpoint,
	listener: Endpoint
): AccountId | undefined {
	const client =
		'n' +
		peer.address +
		':' +
		String(peer.port) +
		'->' +
		listener.address +
		':' +
		String(listener.port);
	let uid: AccountId | undefined;
	let found: AccountId | undefined;
	for (const line of list.split('\n')) {
		if (line.startsWith('p')) uid = undefined;
		if (line.startsWith('u')) uid = account(line.slice(1));
		if (line === client) {
			if (uid === undefined || found !== undefined) return undefined;
			found = uid;
		}
	}
	return found;
}

export async function macConnectionOwner(
	peer: Endpoint,
	listener: Endpoint
): Promise<AccountId | undefined> {
	const table = await output('/usr/sbin/netstat', ['-anv', '-p', 'tcp', '-f', 'inet']);
	if (table === '') {
		const list = await output('/usr/sbin/lsof', [
			'-nP',
			'-iTCP:' + String(peer.port),
			'-sTCP:ESTABLISHED',
			'-Fun'
		]);
		return list === undefined ? undefined : openSocketOwner(list, peer, listener);
	}
	if (table === undefined) return undefined;
	const pid = macClientPid(table, peer, listener);
	if (pid === undefined) return undefined;
	return account((await macProcess(pid, 'uid'))?.trim() ?? '');
}
