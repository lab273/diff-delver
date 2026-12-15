import { describe, expect, it } from 'vitest';
import { parseAccountId, type AccountId } from '../account-id.tiny.ts';
import { parsePortNumber, type PortNumber } from '../port-number.tiny.ts';
import { parseProcessId, type ProcessId } from '../process-id.tiny.ts';
import {
	describeTailscaleProblem,
	factsOfStatus,
	isServeOf,
	serveArguments,
	SERVE_OFF_ARGUMENTS,
	serveNotEnabledIn,
	serveProblemOf,
	servesListener,
	tailscaledAccountOf,
	tailscaleOfferedOn,
	whoServes,
	type TailscaleProblem,
	type TailscaleStatus
} from './tailscale.ts';
import { firstWords } from './tailscale-words.tiny.ts';

const NAME = 'laptop.example-tailnet.ts.net';

function port(value: number): PortNumber {
	const parsed = parsePortNumber(value);
	if (!parsed.ok) throw new Error(String(value));
	return parsed.value;
}

function pid(value: number): ProcessId {
	const parsed = parseProcessId(value);
	if (!parsed.ok) throw new Error(String(value));
	return parsed.value;
}

function account(value: number): AccountId {
	const parsed = parseAccountId(value);
	if (!parsed.ok) throw new Error(String(value));
	return parsed.value;
}

function status(changes: Partial<TailscaleStatus> = {}): TailscaleStatus {
	return {
		backendState: 'Running',
		dnsName: `${NAME}.`,
		addresses: ['100.100.1.1', 'fd7a:115c:a1e0::1'],
		certDomains: [NAME],
		...changes
	};
}

describe('what Tailscale’s status says', () => {
	it('gives the machine’s name without its trailing dot, and its own addresses', () => {
		const facts = factsOfStatus(status({ addresses: ['100.100.1.1', 'nonsense'] }));
		expect(facts).toEqual({ ok: true, value: { name: NAME, ownAddresses: ['100.100.1.1'] } });
		expect(factsOfStatus(status({ dnsName: 'Laptop.Example-Tailnet.ts.net.' })).ok).toBe(true);
	});

	it('says when it is signed out, not running, or without HTTPS certificates', () => {
		const problem = (changes: Partial<TailscaleStatus>): unknown => {
			const facts = factsOfStatus(status(changes));
			return facts.ok ? undefined : facts.error.kind;
		};
		expect(problem({ backendState: 'NeedsLogin' })).toBe('signed-out');
		expect(problem({ backendState: 'NeedsMachineAuth' })).toBe('signed-out');
		expect(problem({ backendState: 'Stopped' })).toBe('not-running');
		expect(problem({ backendState: 'NoState' })).toBe('not-running');
		expect(problem({ certDomains: [] })).toBe('no-certificates');
		expect(problem({ certDomains: ['other.example-tailnet.ts.net'] })).toBe('no-certificates');
		expect(problem({ dnsName: undefined })).toBe('unreadable');
	});
});

describe('who serves port 12321 on the tailnet', () => {
	const ours = port(40123);
	const at = (listener: number): string => `http://127.0.0.1:${String(listener)}`;

	it('is nobody when nothing serves it, whatever else is served', () => {
		expect(whoServes([], [ours])).toEqual({ kind: 'nobody' });
		expect(whoServes([{ port: port(443), proxies: [at(3000)] }], [ours])).toEqual({
			kind: 'nobody'
		});
	});

	it('is ours only when every handler passes to a listener of ours', () => {
		expect(whoServes([{ port: port(12321), proxies: [at(40123)] }], [ours])).toEqual({
			kind: 'ours',
			listener: ours
		});
		expect(whoServes([{ port: port(12321), proxies: [at(40123)] }], [])).toEqual({ kind: 'other' });
		expect(whoServes([{ port: port(12321), proxies: [at(40124)] }], [ours])).toEqual({
			kind: 'other'
		});
		expect(
			whoServes(
				[
					{ port: port(12321), proxies: [at(40123)] },
					{ port: port(12321), proxies: [undefined] }
				],
				[ours]
			)
		).toEqual({ kind: 'other' });
		expect(whoServes([{ port: port(12321), proxies: [] }], [ours])).toEqual({ kind: 'nobody' });
	});

	it('says whether a listener is still served, alone or beside another', () => {
		expect(servesListener([{ port: port(12321), proxies: [at(40123)] }], ours)).toBe(true);
		expect(servesListener([{ port: port(12321), proxies: [undefined, at(40123)] }], ours)).toBe(
			true
		);
		expect(servesListener([{ port: port(443), proxies: [at(40123)] }], ours)).toBe(false);
		expect(servesListener([{ port: port(12321), proxies: [at(40124)] }], ours)).toBe(false);
	});
});

describe('tailscale serve', () => {
	it('is run in the foreground at port 12321, passing requests to the listener, never through Funnel', () => {
		expect(serveArguments(port(40123))).toEqual([
			'serve',
			'--https=12321',
			'http://127.0.0.1:40123'
		]);
		expect(SERVE_OFF_ARGUMENTS).toEqual(['serve', '--https=12321', 'off']);
		expect([...serveArguments(port(40123)), ...SERVE_OFF_ARGUMENTS]).not.toContain('--bg');
		expect(serveArguments(port(40123)).join(' ')).not.toMatch(/funnel/i);
	});

	it('is told by its arguments, whatever runs it', () => {
		const listener = port(40123);
		expect(isServeOf(['tailscale', ...serveArguments(listener)], listener)).toBe(true);
		expect(
			isServeOf(
				[
					'/usr/bin/node',
					'/tmp/stand-in.ts',
					'state',
					'serve',
					'--https=12321',
					'http://127.0.0.1:40123'
				],
				listener
			)
		).toBe(true);
		// Through setpriv, for the moment before it execs tailscale.
		expect(
			isServeOf(
				['/usr/bin/setpriv', '--pdeathsig', 'KILL', '--', 'tailscale', ...serveArguments(listener)],
				listener
			)
		).toBe(true);
		expect(isServeOf(['tailscale', ...serveArguments(port(40124))], listener)).toBe(false);
		expect(isServeOf(['tailscale', 'status'], listener)).toBe(false);
		expect(isServeOf(['bash'], listener)).toBe(false);
	});

	it('refused for want of operator rights says so, and anything else in Tailscale’s words', () => {
		expect(
			serveProblemOf(
				'Access denied: serve config denied\n\nUse `sudo tailscale serve` or `tailscale set --operator=$USER`.'
			)
		).toEqual({ kind: 'no-operator' });
		expect(
			serveProblemOf(
				'failed to connect to local tailscaled; it doesn’t appear to be running (sudo systemctl start tailscaled ?)'
			)
		).toEqual({ kind: 'not-running' });
		expect(serveProblemOf('\n  backend is not running\nmore')).toEqual({
			kind: 'failed',
			detail: 'backend is not running'
		});
		expect(firstWords('')).toBe('it said nothing');
	});

	it('that waits for Serve to be enabled on the tailnet says so, with Tailscale’s link', () => {
		const prompt =
			'Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=nExample\n';
		const problem = serveNotEnabledIn(prompt);
		expect(problem).toEqual({
			kind: 'serve-not-enabled',
			link: 'https://login.tailscale.com/f/serve?node=nExample'
		});
		if (problem === undefined) throw new Error('not read');
		expect(describeTailscaleProblem(problem)).toBe(
			'Serve is not enabled on your tailnet. Turn it on at https://login.tailscale.com/f/serve?node=nExample, as Tailscale asks.'
		);
		expect(serveProblemOf(prompt)).toEqual(problem);
		expect(serveNotEnabledIn('Available within your tailnet:')).toBeUndefined();
		expect(firstWords('x'.repeat(500))).toHaveLength(200);
	});
});

describe('the account tailscaled runs as', () => {
	it('is the one owner of every tailscaled process', () => {
		const root = account(0);
		expect(tailscaledAccountOf([])).toBeUndefined();
		expect(
			tailscaledAccountOf([
				{ name: 'bash', owner: account(1000) },
				{ name: 'tailscaled', owner: root }
			])
		).toBe(root);
		expect(
			tailscaledAccountOf([
				{ name: 'tailscaled', owner: root },
				{ name: 'tailscaled', owner: account(1000) }
			])
		).toBeUndefined();
	});
});

describe('what is missing for the tailnet', () => {
	const ALL: readonly TailscaleProblem[] = [
		{ kind: 'not-offered', platform: 'win32' },
		{ kind: 'not-default-folder' },
		{ kind: 'not-installed' },
		{ kind: 'not-running' },
		{ kind: 'signed-out' },
		{ kind: 'no-certificates' },
		{ kind: 'no-operator' },
		{ kind: 'port-taken' },
		{ kind: 'account-unknown' },
		{ kind: 'listener', detail: firstWords('EACCES') },
		{ kind: 'no-answer', seconds: 10 },
		{ kind: 'left-behind', pid: pid(4242) },
		{ kind: 'interrupted' },
		{ kind: 'serve-not-enabled', link: firstWords('https://login.tailscale.com/f/serve?node=n1') },
		{ kind: 'serve-not-enabled', link: undefined },
		{ kind: 'unreadable', what: 'what it serves' },
		{ kind: 'failed', detail: firstWords('it said no') }
	];

	it('is offered on Linux and macOS', () => {
		expect(tailscaleOfferedOn('linux')).toBe(true);
		expect(tailscaleOfferedOn('darwin')).toBe(true);
		expect(tailscaleOfferedOn('win32')).toBe(false);
		expect(describeTailscaleProblem({ kind: 'not-offered', platform: 'win32' })).toBe(
			'Serving on your tailnet is not offered on Windows yet, only on Linux and macOS.'
		);
	});

	it('says what is missing and the one thing to do', () => {
		for (const problem of ALL) expect(describeTailscaleProblem(problem)).toMatch(/\.$/);
		expect(describeTailscaleProblem({ kind: 'no-certificates' })).toContain(
			'https://login.tailscale.com/admin/dns'
		);
		expect(describeTailscaleProblem({ kind: 'no-certificates' })).toContain(
			'public log of certificates'
		);
		expect(describeTailscaleProblem({ kind: 'no-operator' })).toContain(
			'sudo tailscale set --operator=$USER'
		);
		expect(describeTailscaleProblem({ kind: 'no-operator' }, 'darwin')).not.toContain('sudo');
		expect(describeTailscaleProblem({ kind: 'port-taken' })).toContain('port 12321');
		expect(describeTailscaleProblem({ kind: 'account-unknown' })).toContain(
			'found no tailscaled process it could see, or found tailscaled run by more than one account'
		);
		expect(describeTailscaleProblem({ kind: 'no-answer', seconds: 10 })).toBe(
			'Tailscale did not answer within 10 seconds. Check that it is working, with tailscale status.'
		);
	});
});
