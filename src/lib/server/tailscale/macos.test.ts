import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { parseIpAddress } from '#lib/core/daemon/ip-address.tiny.ts';
import { parsePortNumber } from '#lib/core/port-number.tiny.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { macClientPid, macServiceAccount, openSocketOwner } from './macos.ts';
import { machineTailscale } from './tailscale-command.ts';

const address = value(parseIpAddress('127.0.0.1'));
const peer = { address, port: value(parsePortNumber(50915)) };
const listener = { address, port: value(parsePortNumber(50917)) };
const heading =
	'Proto Recv-Q Send-Q Local Address Foreign Address (state) rxbytes txbytes rhiwat shiwat process:pid state options';
const row =
	'tcp4 0 0 127.0.0.1.50915 127.0.0.1.50917 ESTABLISHED 736 64177707 408000 671276 io.tailscale.ipn:9929 00182 0000000c';

describe('Tailscale on macOS', () => {
	it.runIf(process.platform === 'darwin')('reads a process start in the same zone as ps', () => {
		const before = Date.now();
		const start = execFileSync(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				`import { processStartedAt } from './src/lib/server/tailscale/processes.ts';
			console.log(await processStartedAt(process.pid));`
			],
			{ encoding: 'utf8', env: { ...process.env, TZ: 'America/Los_Angeles' } }
		);
		// ps gives whole seconds.
		expect(Number(start)).toBeGreaterThanOrEqual(before - 1000);
		expect(Number(start)).toBeLessThanOrEqual(Date.now());
	});

	it('finds the bundled executable only on a Mac without a launcher on PATH', () => {
		expect(machineTailscale('darwin', '/missing', process.execPath)).toBe(process.execPath);
		expect(machineTailscale('linux', '/missing', process.execPath)).toBe('tailscale');
		expect(machineTailscale('darwin', '/missing', '/missing/app')).toBe('tailscale');
	});
	it('identifies the network extension independently of the signed-in GUI user', () => {
		const app = '501 /Applications/Tailscale.app/Contents/MacOS/Tailscale';
		const extension =
			'0 /Library/SystemExtensions/id/extension/Contents/MacOS/io.tailscale.ipn.macsys.network-extension';
		expect(macServiceAccount(app + '\n' + extension, 501)).toBe(0);
		expect(macServiceAccount(app + '\n502 /tmp/tailscaled', 501)).toBeUndefined();
		expect(macServiceAccount('501 /opt/homebrew/bin/tailscaled', 501)).toBe(501);
		expect(
			macServiceAccount(extension + '\n501 /opt/homebrew/bin/tailscaled', 501)
		).toBeUndefined();
	});
	it('reads only the connected client PID on both netstat layouts', () => {
		const table = heading + '\n' + row;
		expect(macClientPid(table, peer, listener)).toBe(9929);
		expect(macClientPid(table, listener, peer)).toBeUndefined();
		expect(
			macClientPid(
				table.replace('process:pid', 'pid epid').replace('io.tailscale.ipn:9929', '9929 111'),
				peer,
				listener
			)
		).toBe(9929);
		for (const malformed of [
			table + '\n' + row,
			table.replace('ESTABLISHED', 'TIME_WAIT'),
			table.replace(':9929', ':0'),
			table.replace('process:pid', 'other')
		])
			expect(macClientPid(malformed, peer, listener)).toBeUndefined();
	});
	it('matches the exact client socket when only lsof can see it', () => {
		const client = 'p123\nu0\nf5\nn127.0.0.1:50915->127.0.0.1:50917';
		const server = 'p456\nu501\nf6\nn127.0.0.1:50917->127.0.0.1:50915';
		expect(openSocketOwner(server + '\n' + client, peer, listener)).toBe(0);
		expect(openSocketOwner(server, peer, listener)).toBeUndefined();
		expect(
			openSocketOwner(server + '\n' + client.replace('u0', ''), peer, listener)
		).toBeUndefined();
		expect(openSocketOwner(client + '\n' + client, peer, listener)).toBeUndefined();
	});
});
