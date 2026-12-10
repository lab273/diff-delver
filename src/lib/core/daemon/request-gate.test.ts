import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isToken, parseDaemonToken, type DaemonToken } from '../daemon-token.tiny.ts';
import {
	describeRefusal,
	gateRequest,
	isMcpTarget,
	isOwnHost,
	type GateRequest,
	type GateSettings,
	type Refusal
} from './request-gate.ts';

function made<T>(result: { ok: true; value: T } | { ok: false }): T {
	if (!result.ok) throw new Error('did not parse');
	return result.value;
}

const token: DaemonToken = made(parseDaemonToken('ab'.repeat(32)));
const mcpToken = made(parseDaemonToken('01'.repeat(32)));
const other: DaemonToken = made(parseDaemonToken('cd'.repeat(32)));
const settings: GateSettings = { token, mcpToken };
const host = '127.0.0.1:43210';

function request(overrides: Partial<GateRequest>): GateRequest {
	return {
		method: 'GET',
		target: '/',
		host,
		origin: undefined,
		authorization: undefined,
		...overrides
	};
}

describe('the daemon token', () => {
	it('is 64 lowercase hex digits', () => {
		expect(parseDaemonToken('ab'.repeat(32)).ok).toBe(true);
		expect(parseDaemonToken('AB'.repeat(32)).ok).toBe(false);
		expect(parseDaemonToken('ab'.repeat(31)).ok).toBe(false);
		expect(parseDaemonToken('').ok).toBe(false);
	});

	it('matches only itself, whatever is given', () => {
		fc.assert(
			fc.property(fc.string(), (given) => {
				expect(isToken(token, given)).toBe(given === token);
			})
		);
		expect(isToken(token, token)).toBe(true);
		expect(isToken(token, `${token}x`)).toBe(false);
		expect(isToken(token, token.slice(0, -1))).toBe(false);
	});
});

describe('the request gate', () => {
	it('serves a browser that brings nothing, reading or changing from its own pages', () => {
		expect(gateRequest(request({ target: '/diffs/r_1?review=2' }), settings)).toEqual({
			kind: 'serve'
		});
		for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
			expect(
				gateRequest(
					request({ method, target: '/api/diffs/r_1', origin: `http://${host}` }),
					settings
				)
			).toEqual({ kind: 'serve' });
		}
	});

	it('answers to the machine’s own names at any port, and to no other name', () => {
		for (const own of [
			host,
			'localhost:43210',
			'localhost:8080',
			'LOCALHOST:1',
			'127.0.0.1',
			'127.0.0.1:1',
			'[::1]:43210',
			'[::1]',
			'localhost'
		]) {
			expect(gateRequest(request({ host: own }), settings)).toEqual({ kind: 'serve' });
			expect(isOwnHost(own.toLowerCase())).toBe(true);
		}
		for (const wrong of [
			undefined,
			'',
			'evil.example',
			'evil.example:43210',
			'127.0.0.2:43210',
			'localhost.evil.example:43210',
			'127.0.0.1.evil.example',
			'::1:43210',
			'[::2]:43210',
			'localhost:',
			'localhost:99999',
			'localhost:43210:1',
			'user@localhost:43210'
		]) {
			expect(gateRequest(request({ host: wrong }), settings)).toEqual({
				kind: 'refuse',
				refusal: 'wrong-host'
			});
		}
	});

	it('makes a change from a browser only when it comes from the address it was sent to', () => {
		const post = (origin: string | undefined, at = host): GateRequest =>
			request({ method: 'POST', target: '/api/start', host: at, origin });
		expect(gateRequest(post(`http://${host}`), settings)).toEqual({ kind: 'serve' });
		expect(gateRequest(post('http://localhost:8080', 'localhost:8080'), settings)).toEqual({
			kind: 'serve'
		});
		expect(gateRequest(post('http://[::1]:43210', '[::1]:43210'), settings)).toEqual({
			kind: 'serve'
		});
		for (const wrong of [
			undefined,
			'null',
			'http://evil.example',
			'http://localhost:43210',
			'https://127.0.0.1:43210',
			'http://127.0.0.1:43211',
			`http://${host}/`
		]) {
			expect(gateRequest(post(wrong), settings)).toEqual({
				kind: 'refuse',
				refusal: 'wrong-origin'
			});
		}
	});

	it('serves a program that sends the command’s token itself, with no Origin', () => {
		const bearer = `Bearer ${token}`;
		expect(
			gateRequest(
				request({ method: 'POST', target: '/api/daemon/stop', authorization: bearer }),
				settings
			)
		).toEqual({ kind: 'serve' });
		expect(
			gateRequest(
				request({ method: 'POST', authorization: bearer, origin: 'http://evil.example' }),
				settings
			)
		).toEqual({ kind: 'refuse', refusal: 'wrong-origin' });
		expect(gateRequest(request({ authorization: `Bearer ${other}` }), settings)).toEqual({
			kind: 'refuse',
			refusal: 'wrong-token'
		});
		expect(gateRequest(request({ authorization: `Bearer ${mcpToken}` }), settings)).toEqual({
			kind: 'refuse',
			refusal: 'wrong-token'
		});
	});

	it('serves MCP only to a program that sends its token itself', () => {
		const bearer = `Bearer ${mcpToken}`;
		const mcp = (overrides: Partial<GateRequest>) =>
			gateRequest(request({ method: 'POST', target: '/mcp', ...overrides }), settings);
		expect(mcp({ authorization: bearer })).toEqual({ kind: 'serve' });
		expect(mcp({ method: 'GET', authorization: bearer })).toEqual({ kind: 'serve' });
		expect(mcp({ target: '/mcp?x=1', authorization: bearer })).toEqual({ kind: 'serve' });
		// A page of the daemon's own is not enough.
		expect(mcp({ origin: `http://${host}` })).toEqual({ kind: 'refuse', refusal: 'no-token' });
		expect(mcp({ method: 'GET' })).toEqual({ kind: 'refuse', refusal: 'no-token' });
		expect(mcp({ authorization: `Bearer ${token}` })).toEqual({
			kind: 'refuse',
			refusal: 'wrong-token'
		});
		expect(mcp({ authorization: `Bearer ${other}` })).toEqual({
			kind: 'refuse',
			refusal: 'wrong-token'
		});
		expect(mcp({ authorization: bearer, origin: 'http://evil.example' })).toEqual({
			kind: 'refuse',
			refusal: 'wrong-origin'
		});
		expect(mcp({ authorization: bearer, host: 'evil.example:43210' })).toEqual({
			kind: 'refuse',
			refusal: 'wrong-host'
		});
		// Only the path itself is MCP.
		expect(isMcpTarget('/mcp')).toBe(true);
		expect(isMcpTarget('/mcp?a')).toBe(true);
		expect(isMcpTarget('/mcp/')).toBe(false);
		expect(isMcpTarget('/mcpx')).toBe(false);
		expect(isMcpTarget('/api/mcp')).toBe(false);
	});

	it('says what to do for every refusal, without internal words', () => {
		const refusals: readonly Refusal[] = ['wrong-host', 'wrong-origin', 'no-token', 'wrong-token'];
		for (const refusal of refusals) {
			const { title, message } = describeRefusal(refusal);
			expect(title).not.toBe('');
			expect(message).toMatch(/diff delver|diff-delver/);
			expect(`${title} ${message}`).not.toMatch(/report|token|cookie|origin/i);
		}
	});
});
