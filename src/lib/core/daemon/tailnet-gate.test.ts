import { describe, expect, it } from 'vitest';
import { settableClock } from '../clock.ts';
import { parseTimestamp } from '../timestamp.tiny.ts';
import { parseIpAddress, type IpAddress } from './ip-address.tiny.ts';
import {
	describeTailnetRefusal,
	gateTailnetRequest,
	isMachineOnly,
	isTailnetAddress,
	lastForwardedFor,
	refusalNotes,
	TAILNET_REFUSAL_NOTED_EVERY_MS,
	tailnetRefusalNote,
	tailnetRefusalStatus,
	type TailnetGateRequest,
	type TailnetGateSettings,
	type TailnetRefusal
} from './tailnet-gate.ts';
import { parseTailnetName } from './tailnet-name.tiny.ts';

function ip(text: string): IpAddress {
	const parsed = parseIpAddress(text);
	if (!parsed.ok) throw new Error(`not an address: ${text}`);
	return parsed.value;
}

const name = parseTailnetName('laptop.example-tailnet.ts.net');
if (!name.ok) throw new Error('not a name');
const SETTINGS: TailnetGateSettings = {
	name: name.value,
	ownAddresses: [ip('100.100.1.1'), ip('fd7a:115c:a1e0::1')]
};
const HOST = 'laptop.example-tailnet.ts.net:12321';
const ORIGIN = 'https://laptop.example-tailnet.ts.net:12321';

function request(changes: Partial<TailnetGateRequest> = {}): TailnetGateRequest {
	return {
		method: 'GET',
		target: '/diffs/r_1',
		host: HOST,
		forwardedHost: HOST,
		forwardedFor: '100.101.102.103',
		origin: undefined,
		fetch: { site: undefined, mode: undefined, dest: undefined },
		...changes
	};
}

function decide(changes: Partial<TailnetGateRequest> = {}): TailnetRefusal | 'serve' {
	const decision = gateTailnetRequest(request(changes), SETTINGS);
	return decision.kind === 'serve' ? 'serve' : decision.refusal;
}

describe('a request on the tailnet', () => {
	it('is served when it came through Tailscale from another device', () => {
		expect(decide()).toBe('serve');
		expect(decide({ forwardedHost: undefined })).toBe('serve');
		expect(decide({ host: HOST.toUpperCase() })).toBe('serve');
		expect(decide({ forwardedFor: 'fd7a:115c:a1e0::2' })).toBe('serve');
		expect(decide({ method: 'POST', origin: ORIGIN, target: '/api/diffs/r_1/comments' })).toBe(
			'serve'
		);
		expect(decide({ method: 'HEAD' })).toBe('serve');
	});

	describe('names the machine’s tailnet name at port 12321 exactly', () => {
		it('in Host', () => {
			for (const host of [
				undefined,
				'',
				'laptop.example-tailnet.ts.net',
				'laptop.example-tailnet.ts.net:443',
				'127.0.0.1:12321',
				'localhost:12321',
				'evil.example:12321',
				'laptop.example-tailnet.ts.net.:12321',
				'laptop.example-tailnet.ts.net:12321 ',
				'laptop:12321'
			]) {
				expect(decide({ host }), String(host)).toBe('wrong-host');
			}
		});

		it('and in X-Forwarded-Host, when it is there', () => {
			expect(decide({ forwardedHost: 'evil.example:12321' })).toBe('wrong-host');
			expect(decide({ forwardedHost: '' })).toBe('wrong-host');
			expect(decide({ forwardedHost: `${HOST}, ${HOST}` })).toBe('wrong-host');
		});
	});

	describe('comes from another device of the tailnet, by the last X-Forwarded-For', () => {
		it('in either of Tailscale’s ranges', () => {
			for (const from of [
				'100.64.0.0',
				'100.127.255.255',
				'fd7a:115c:a1e0::',
				'fd7a:115c:a1e0:ffff:ffff:ffff:ffff:ffff',
				'::ffff:100.101.102.103',
				'203.0.113.9, 100.101.102.103',
				' 100.101.102.103 '
			]) {
				expect(decide({ forwardedFor: from }), from).toBe('serve');
			}
		});

		it('and nowhere else, missing or unreadable among it', () => {
			for (const from of [
				undefined,
				'',
				'127.0.0.1',
				'::1',
				'192.168.1.20',
				'10.0.0.5',
				'100.63.255.255',
				'100.128.0.0',
				'fd7a:115c:a1e1::1',
				'fd7a:115c::1',
				'100.101.102.103, 192.168.1.20',
				'100.101.102.103,',
				'100.101.102.103:51000',
				'[fd7a:115c:a1e0::2]',
				'unknown'
			]) {
				expect(decide({ forwardedFor: from }), String(from)).toBe('not-another-device');
			}
		});

		it('never from the machine’s own tailnet addresses, however they are written', () => {
			for (const from of [
				'100.100.1.1',
				'::ffff:100.100.1.1',
				'fd7a:115c:a1e0::1',
				'FD7A:115C:A1E0:0:0:0:0:1'
			]) {
				expect(decide({ forwardedFor: from }), from).toBe('not-another-device');
			}
		});
	});

	describe('changes something only from diff delver’s own page on the tailnet', () => {
		it('with Origin exactly the tailnet address', () => {
			for (const origin of [
				undefined,
				'',
				'null',
				'http://laptop.example-tailnet.ts.net:12321',
				'https://laptop.example-tailnet.ts.net',
				'https://evil.example',
				'http://127.0.0.1:12321',
				`${ORIGIN}/`
			]) {
				for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'post']) {
					expect(decide({ method, origin }), `${method} ${String(origin)}`).toBe('wrong-origin');
				}
			}
		});

		it('while reading needs no Origin', () => {
			for (const method of ['GET', 'HEAD', 'OPTIONS', 'get']) {
				expect(decide({ method, origin: 'https://evil.example' })).toBe('serve');
			}
		});
	});

	describe('never reaches what belongs to the machine', () => {
		it('MCP, stopping the daemon or the tailnet’s switch', () => {
			for (const target of [
				'/mcp',
				'/mcp?x=1',
				'/mcp/',
				'/api/daemon/stop',
				'/api/daemon/stop/',
				'//api//daemon//stop',
				'/api/daemon/%73top',
				'/api/daemon/stop?x',
				'/api/daemon%2Fstop',
				'/api/daemon/tailnet',
				'/api/daemon/x/../tailnet',
				'/api/%zz',
				'/api/x/../daemon/stop',
				'/api/x/%2e%2e/daemon/tailnet',
				'/api/x/%2E%2E/daemon/tailnet',
				'/api/daemon/x/../stop',
				'/api/daemon/./stop',
				'/api\\daemon\\stop',
				'/api%5cdaemon%5cstop',
				'/x/../mcp',
				'/x/%2e%2e/mcp',
				'/./mcp',
				'/api/x/%2e%2e%2fdaemon/stop',
				'/api/daemon/%2573top'
			]) {
				expect(isMachineOnly(target), target).toBe(true);
				expect(decide({ method: 'POST', origin: ORIGIN, target }), target).toBe('machine-only');
				expect(decide({ target }), target).toBe('machine-only');
			}
		});

		it('but reaches the rest of the website and its API', () => {
			for (const target of [
				'/',
				'/diffs/r_1?review=2',
				'/api/diffs/r_1',
				'/api/daemon',
				'/api/daemon/stopped',
				'/mcpx',
				'/storage',
				'/api/daemon/stop/../../diffs',
				'/diffs/r_1/../r_2'
			]) {
				expect(isMachineOnly(target), target).toBe(false);
			}
		});
	});

	it('from another site, opens a page that names no folder, and nothing else', () => {
		const opening = { mode: 'navigate', dest: 'document' };
		// Another device's page on the tailnet is the same site under ts.net.
		for (const site of ['cross-site', 'same-site']) {
			expect(decide({ fetch: { site, ...opening } })).toBe('serve');
			expect(decide({ target: '/start?directory=%2Ftmp', fetch: { site, ...opening } })).toBe(
				'other-site'
			);
			expect(
				decide({
					target: '/api/suggest?directory=/tmp',
					fetch: { site, mode: 'no-cors', dest: 'image' }
				})
			).toBe('other-site');
		}
		expect(decide({ fetch: { site: 'same-origin', mode: 'cors', dest: 'empty' } })).toBe('serve');
	});

	it('is checked for its host first, so a page elsewhere learns nothing more', () => {
		expect(decide({ host: 'evil.example:12321', forwardedFor: undefined, target: '/mcp' })).toBe(
			'wrong-host'
		);
	});
});

describe('Tailscale’s addresses', () => {
	it('are 100.64.0.0/10 and fd7a:115c:a1e0::/48', () => {
		expect(isTailnetAddress(ip('100.64.0.0'))).toBe(true);
		expect(isTailnetAddress(ip('100.127.255.255'))).toBe(true);
		expect(isTailnetAddress(ip('100.128.0.0'))).toBe(false);
		expect(isTailnetAddress(ip('100.63.255.255'))).toBe(false);
		expect(isTailnetAddress(ip('fd7a:115c:a1e0:1::'))).toBe(true);
		expect(isTailnetAddress(ip('fd7a:115c:a1e1::'))).toBe(false);
		expect(isTailnetAddress(ip('::6440:1'))).toBe(false);
	});

	it('but not its 4via6 addresses, of hosts behind a subnet router', () => {
		expect(isTailnetAddress(ip('fd7a:115c:a1e0:b1a:0:7:c0a8:1'))).toBe(false);
		expect(isTailnetAddress(ip('fd7a:115c:a1e0:b1a::'))).toBe(false);
		expect(isTailnetAddress(ip('fd7a:115c:a1e0:b1a:ffff:ffff:ffff:ffff'))).toBe(false);
		expect(isTailnetAddress(ip('fd7a:115c:a1e0:b1b::1'))).toBe(true);
		expect(isTailnetAddress(ip('fd7a:115c:a1e0:ab12:4843:cd96:6258:b240'))).toBe(true);
	});

	it('are read from the last of X-Forwarded-For only', () => {
		expect(lastForwardedFor('1.2.3.4, 100.64.0.1')).toBe('100.64.0.1');
		expect(lastForwardedFor('100.64.0.1, nonsense')).toBeUndefined();
		expect(lastForwardedFor(undefined)).toBeUndefined();
	});
});

describe('a refusal on the tailnet', () => {
	const ALL: readonly TailnetRefusal[] = [
		'wrong-host',
		'not-another-device',
		'wrong-origin',
		'other-site',
		'machine-only',
		'wrong-account',
		'account-unknown',
		'not-serving'
	];

	it('says what happened, and sends a request from the machine to its own address', () => {
		for (const refusal of ALL) {
			const { title, message } = describeTailnetRefusal(refusal);
			expect(title.length).toBeGreaterThan(0);
			expect(message.length).toBeGreaterThan(0);
			expect(tailnetRefusalNote(refusal)).toMatch(/^diff delver refused a request on the tailnet/);
		}
		expect(describeTailnetRefusal('not-another-device').onThisComputer).toBe(true);
		expect(describeTailnetRefusal('wrong-account').onThisComputer).toBe(true);
		expect(describeTailnetRefusal('wrong-host').onThisComputer).toBe(false);
		expect(tailnetRefusalStatus('wrong-host')).toBe(421);
		expect(tailnetRefusalStatus('machine-only')).toBe(403);
		expect(tailnetRefusalStatus('not-serving')).toBe(503);
		expect(describeTailnetRefusal('not-serving').onThisComputer).toBe(false);
	});

	it('is logged at most once every ten minutes for each kind', () => {
		const start = parseTimestamp(1_000);
		if (!start.ok) throw new Error('not a time');
		const clock = settableClock(start.value);
		const notes = refusalNotes(clock);
		expect(notes.due('wrong-host')).toBe(true);
		for (let i = 0; i < 100; i += 1) expect(notes.due('wrong-host')).toBe(false);
		expect(notes.due('wrong-origin')).toBe(true);
		clock.advance(TAILNET_REFUSAL_NOTED_EVERY_MS - 1);
		expect(notes.due('wrong-host')).toBe(false);
		clock.advance(1);
		expect(notes.due('wrong-host')).toBe(true);
	});
});
