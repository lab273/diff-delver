import { connect, type Socket } from 'node:net';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { SMALLEST_COMPRESSED_BYTES } from '#lib/core/daemon/compression.ts';
import { describe, expect, it } from 'vitest';
import { parseAccountId, type AccountId } from '#lib/core/account-id.tiny.ts';
import { parseIpAddress, type IpAddress } from '#lib/core/daemon/ip-address.tiny.ts';
import { parseTailnetName } from '#lib/core/daemon/tailnet-name.tiny.ts';
import { imageDimensionsOf } from '#lib/core/image/image-dimensions.ts';
import {
	defineFixture,
	tempDirectory,
	useFixture
} from '../../../../tests/support/fixture-repos.ts';
import {
	clientOf,
	rawRequest,
	testDaemon,
	type RawResponse
} from '../../../../tests/support/daemons.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { buildImages } from '../../../../tests/support/image-fixtures.ts';
import type { RunningDaemon } from './daemon.ts';
import { ACCOUNT_CHECK_BLIND, daemonAccount, type TailnetOptions } from './tailnet-listener.ts';

const edited = defineFixture('tailnet-edited', async (repo) => {
	await repo.write('src/a.ts', 'export const a = 1;\n');
	await repo.commit('base');
	await repo.write('src/a.ts', 'export const a = 2;\n');
});

const NAME = 'laptop.example-tailnet.ts.net';
const HOST = `${NAME}:12321`;
const ORIGIN = `https://${HOST}`;
/** Another device of the tailnet, as Tailscale says it in X-Forwarded-For. */
const DEVICE = '100.101.102.103';
const OWN = '100.100.1.1';

function ip(text: string): IpAddress {
	const parsed = parseIpAddress(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function account(id: number): AccountId {
	const parsed = parseAccountId(id);
	if (!parsed.ok) throw new Error(String(id));
	return parsed.value;
}

/** The account running the test, which makes every connection the test makes. */
function testAccount(): AccountId {
	const id = daemonAccount();
	if (id === undefined) throw new Error('These tests need a system with accounts.');
	return account(id);
}

function tailnet(changes: Partial<TailnetOptions> = {}): TailnetOptions {
	const name = parseTailnetName(NAME);
	if (!name.ok) throw new Error(NAME);
	return {
		name: name.value,
		ownAddresses: [ip(OWN), ip('fd7a:115c:a1e0::1')],
		account: testAccount(),
		...changes
	};
}

/** What Tailscale sends with a request from another device. */
const THROUGH_TAILSCALE = {
	host: HOST,
	'x-forwarded-host': HOST,
	'x-forwarded-for': DEVICE,
	'x-forwarded-proto': 'https'
} as const;

function portOf(daemon: RunningDaemon): number {
	const port = daemon.tailnetPort();
	if (port === undefined) throw new Error('not serving on the tailnet');
	return port;
}

function fromDevice(
	daemon: RunningDaemon,
	options: {
		readonly method?: string;
		readonly path: string;
		readonly headers?: Readonly<Record<string, string>>;
		readonly body?: string;
	}
): Promise<RawResponse> {
	return rawRequest(portOf(daemon), {
		...options,
		headers: { ...THROUGH_TAILSCALE, ...options.headers }
	});
}

async function openedDelve(daemon: RunningDaemon): Promise<{ id: string; version: number }> {
	const repo = await useFixture(edited);
	const opened = value(await clientOf(daemon).start({ directory: repo.dir }));
	if (opened.kind !== 'opened') throw new Error(opened.kind);
	return { id: opened.diff.id, version: opened.diff.version };
}

function comment(version: number, body: string): string {
	return JSON.stringify({
		kind: 'comment',
		version,
		anchor: { path: 'src/a.ts', side: 'new', first: 1, last: 1 },
		body
	});
}

describe('the tailnet listener', () => {
	it('offers installation from a Delve and launches at the list on the same device address', async () => {
		const daemon = await testDaemon({ tailnet: tailnet() });
		const { id } = await openedDelve(daemon);
		const page = await fromDevice(daemon, { path: `/diffs/${id}` });
		expect(page.body).toContain('rel="manifest" href="/manifest.webmanifest"');
		expect(page.body).toContain('rel="apple-touch-icon" href="/icon-maskable.png"');

		const manifest = await fromDevice(daemon, { path: '/manifest.webmanifest' });
		expect(manifest.headers['content-type']).toMatch(/^application\/manifest\+json/);
		const icons = [
			{ src: '/icon-192.png', size: 192 },
			{ src: '/icon-512.png', size: 512 },
			{ src: '/icon-maskable.png', size: 512, purpose: 'maskable' }
		];
		expect(JSON.parse(manifest.body)).toMatchObject({
			name: 'diff delver',
			id: '/',
			start_url: '/',
			scope: '/',
			display: 'standalone',
			icons: icons.map(({ size, ...icon }) => ({
				...icon,
				type: 'image/png',
				sizes: `${String(size)}x${String(size)}`
			}))
		});
		for (const { src, size } of icons) {
			const image = await fromDevice(daemon, { path: src });
			expect(image.headers['content-type']).toBe('image/png');
			expect(imageDimensionsOf('png', image.bytes)).toEqual({ width: size, height: size });
		}
	});

	it('lets another device read and write the drafts with no token or cookie', async () => {
		const lines: string[] = [];
		const daemon = await testDaemon({
			tailnet: tailnet(),
			log: (...parts) => lines.push(parts.join(' '))
		});
		expect(daemon.tailnetPort()).not.toBe(daemon.port);
		expect(lines).toContain(
			`diff delver is serving on the tailnet at ${ORIGIN}, through 127.0.0.1:${String(portOf(daemon))}.`
		);
		const { id, version } = await openedDelve(daemon);

		const page = await fromDevice(daemon, { path: `/diffs/${id}` });
		expect(page.status).toBe(200);
		expect(page.headers['set-cookie']).toBeUndefined();
		expect(page.headers['x-frame-options']).toBe('DENY');

		const saved = await fromDevice(daemon, {
			method: 'POST',
			path: `/api/diffs/${id}/comments`,
			headers: { origin: ORIGIN, 'content-type': 'application/json' },
			body: comment(version, 'Written on the tablet.')
		});
		expect(saved.status).toBe(201);
		const drafts = await fromDevice(daemon, { path: `/api/diffs/${id}/comments` });
		expect(drafts.status).toBe(200);
		expect(drafts.body).toContain('Written on the tablet.');
	});

	it('lets another site open a Delve from a link, and never look at a folder', async () => {
		const lines: string[] = [];
		const daemon = await testDaemon({
			tailnet: tailnet(),
			log: (...parts) => lines.push(parts.join(' '))
		});
		const { id } = await openedDelve(daemon);
		const folder = encodeURIComponent((await useFixture(edited)).dir);
		const from = (site: string, mode: string, dest: string) => ({
			'sec-fetch-site': site,
			'sec-fetch-mode': mode,
			'sec-fetch-dest': dest
		});
		const link = from('same-site', 'navigate', 'document');
		expect((await fromDevice(daemon, { path: `/diffs/${id}`, headers: link })).status).toBe(200);
		const image = await fromDevice(daemon, {
			path: `/api/suggest?directory=${folder}`,
			headers: from('cross-site', 'no-cors', 'image')
		});
		expect(image.status).toBe(403);
		const start = await fromDevice(daemon, { path: `/start?directory=${folder}`, headers: link });
		expect(start.status).toBe(403);
		expect(start.body).toContain('This came from another site');
		expect(lines.filter((line) => line.includes('came from another site'))).toHaveLength(1);
	});

	it('honours no token, and serves nothing of the command’s or of MCP', async () => {
		const daemon = await testDaemon({ tailnet: tailnet() });
		const { id } = await openedDelve(daemon);
		// Ignored: the request is served as any other from the tailnet.
		const withToken = await fromDevice(daemon, {
			path: `/diffs/${id}`,
			headers: { authorization: 'Bearer nonsense' }
		});
		expect(withToken.status).toBe(200);
		// Nothing that stops the daemon or switches the tailnet, even for the command's token.
		for (const path of ['/api/daemon/stop', '/api/daemon/tailnet', '/mcp']) {
			const refused = await fromDevice(daemon, {
				method: 'POST',
				path,
				headers: {
					origin: ORIGIN,
					authorization: `Bearer ${path === '/mcp' ? daemon.mcpToken : daemon.token}`,
					'content-type': 'application/json'
				},
				body: '{}'
			});
			expect(refused.status, path).toBe(403);
			expect(JSON.parse(refused.body), path).toMatchObject({ error: { kind: 'Refused' } });
		}
		expect((await clientOf(daemon).daemonInfo()).ok).toBe(true);
	});

	it('refuses what belongs to the machine however its path is spelled', async () => {
		const daemon = await testDaemon({ tailnet: tailnet() });
		const spellings = [
			'/api/x/../daemon/stop',
			'/api/x/%2e%2e/daemon/tailnet',
			'/api/daemon/x/../stop',
			'/api\\daemon\\stop',
			'/api%5cdaemon%5cstop',
			'//api//daemon//stop/',
			'/x/../mcp',
			'/x/%2E%2E/mcp',
			'/./mcp',
			'/mcp/'
		];
		for (const path of spellings) {
			for (const method of ['GET', 'POST']) {
				const refused = await fromDevice(daemon, {
					method,
					path,
					headers: {
						origin: ORIGIN,
						authorization: `Bearer ${path.includes('mcp') ? daemon.mcpToken : daemon.token}`,
						accept: 'application/json, text/event-stream',
						'content-type': 'application/json'
					},
					body: method === 'POST' ? '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' : ''
				});
				expect(refused.status, `${method} ${path}`).toBe(403);
				expect(refused.body, `${method} ${path}`).toContain(
					'This is done only on the computer diff delver runs on'
				);
				expect(refused.body, `${method} ${path}`).not.toContain('jsonrpc');
			}
		}
		// Still running, and still serving the machine.
		expect((await clientOf(daemon).daemonInfo()).ok).toBe(true);
	});

	it('refuses the machine’s own routes by the route the app decided on, whatever the listener read', async () => {
		// An app that reads /as-router-reads/<path> as <path>, as a router that
		// disagreed with the listener's reading of a path would.
		const daemon = await testDaemon({
			tailnet: tailnet(),
			app: (built) => (req, res, next) => {
				req.url = (req.url ?? '/').replace(/^\/as-router-reads/, '');
				built(req, res, next);
			}
		});
		for (const route of ['/api/daemon/stop', '/api/daemon/tailnet']) {
			const refused = await fromDevice(daemon, {
				method: 'POST',
				path: `/as-router-reads${route}`,
				headers: { origin: ORIGIN, 'content-type': 'application/json' },
				body: '{}'
			});
			expect(refused.status, route).toBe(403);
			expect(JSON.parse(refused.body), route).toMatchObject({ error: { kind: 'Refused' } });
			expect(refused.body, route).toContain('only on the computer diff delver runs on');
		}
		// The daemon was not stopped, and the machine's listener serves the same routes as before.
		expect((await clientOf(daemon).daemonInfo()).ok).toBe(true);
		// A switch with nothing to say is answered as one, not refused.
		const machine = await rawRequest(daemon.port, {
			method: 'POST',
			path: '/as-router-reads/api/daemon/tailnet',
			headers: { authorization: `Bearer ${daemon.token}`, 'content-type': 'application/json' },
			body: '{}'
		});
		expect(machine.status).toBe(400);
	});

	it('refuses what did not come through Tailscale from another device', async () => {
		const lines: string[] = [];
		const daemon = await testDaemon({
			tailnet: tailnet(),
			log: (...parts) => lines.push(parts.join(' '))
		});
		const { id, version } = await openedDelve(daemon);
		const path = `/diffs/${id}`;

		const otherHost = await fromDevice(daemon, { path, headers: { host: 'evil.example:12321' } });
		expect(otherHost.status).toBe(421);
		expect(otherHost.body).not.toContain(NAME);
		const otherForwarded = await fromDevice(daemon, {
			path,
			headers: { 'x-forwarded-host': 'evil.example:12321' }
		});
		expect(otherForwarded.status).toBe(421);

		for (const from of [undefined, '127.0.0.1', '192.168.1.20', OWN]) {
			const headers: Record<string, string> = { ...THROUGH_TAILSCALE };
			if (from === undefined) delete headers['x-forwarded-for'];
			else headers['x-forwarded-for'] = from;
			const refused = await rawRequest(portOf(daemon), { path, headers });
			expect(refused.status, String(from)).toBe(403);
			expect(refused.body, String(from)).toContain('http://127.0.0.1:12321');
		}

		for (const origin of [undefined, 'https://evil.example', `http://${HOST}`]) {
			const refused = await fromDevice(daemon, {
				method: 'POST',
				path: `/api/diffs/${id}/comments`,
				headers: {
					'content-type': 'application/json',
					...(origin === undefined ? {} : { origin })
				},
				body: comment(version, 'From another site.')
			});
			expect(refused.status, String(origin)).toBe(403);
		}
		const drafts = await fromDevice(daemon, { path: `/api/diffs/${id}/comments` });
		expect(drafts.body).not.toContain('From another site.');

		// Each kind of refusal is logged, and only once in a while, however many come.
		const refusals = lines.filter((line) => line.includes('refused a request on the tailnet'));
		expect(refusals).toHaveLength(3);
	});

	it('leaves the machine’s own listener as it was', async () => {
		const daemon = await testDaemon({ tailnet: tailnet() });
		const { id } = await openedDelve(daemon);
		const asTailnet = await rawRequest(daemon.port, {
			path: `/diffs/${id}`,
			headers: { 'x-forwarded-for': DEVICE }
		});
		// A forwarded-for header changes nothing there: the page is served as to any browser.
		expect(asTailnet.status).toBe(200);
		const tailnetHost = await rawRequest(daemon.port, {
			path: `/diffs/${id}`,
			headers: THROUGH_TAILSCALE
		});
		expect(tailnetHost.status).toBe(421);
	});

	describe('serves only connections made by the account Tailscale runs as', () => {
		it('and refuses one made by any other account', async () => {
			const daemon = await testDaemon({
				tailnet: tailnet({ account: account(testAccount() + 1) })
			});
			const refused = await fromDevice(daemon, { path: '/' });
			expect(refused.status).toBe(403);
			expect(refused.body).toContain('did not come through Tailscale');
			expect(refused.body).toContain('http://127.0.0.1:12321');
		});

		it('and refuses every connection where the system cannot say who made it', async () => {
			const daemon = await testDaemon({
				tailnet: tailnet({ connectionTables: await tempDirectory() })
			});
			const refused = await fromDevice(daemon, { path: '/' });
			expect(refused.status).toBe(403);
			expect(refused.body).toContain('did not come through Tailscale');
		});

		it('and says once when that account is the person’s own, so it tells nothing apart', async () => {
			const lines: string[] = [];
			const daemon = await testDaemon({
				tailnet: tailnet(),
				log: (...parts) => lines.push(parts.join(' '))
			});
			expect(lines.filter((line) => line === ACCOUNT_CHECK_BLIND)).toHaveLength(1);
			// Served again, as its starter does every minute, it says nothing more.
			value(await daemon.serveOnTailnet(tailnet()));
			value(await daemon.serveOnTailnet(tailnet({ ownAddresses: [ip(OWN)] })));
			expect(lines.filter((line) => line === ACCOUNT_CHECK_BLIND)).toHaveLength(1);
			const other: string[] = [];
			await testDaemon({
				tailnet: tailnet({ account: account(testAccount() + 1) }),
				log: (...parts) => other.push(parts.join(' '))
			});
			expect(other).not.toContain(ACCOUNT_CHECK_BLIND);
		});
	});

	it('starts and stops on a running daemon, and stops with it', async () => {
		const lines: string[] = [];
		const daemon = await testDaemon({ log: (...parts) => lines.push(parts.join(' ')) });
		// Logged once a listener has closed, so a count of them says how many are closed.
		const stopped = (): number =>
			lines.filter((line) => line === 'diff delver stopped serving on the tailnet.').length;
		expect(daemon.tailnetPort()).toBeUndefined();
		const first = value(await daemon.serveOnTailnet(tailnet()));
		expect(daemon.tailnetPort()).toBe(first);
		expect((await fromDevice(daemon, { path: '/' })).status).toBe(200);
		expect(stopped()).toBe(0);

		// Served again with other settings, at another listener; the first is closed.
		const second = value(await daemon.serveOnTailnet(tailnet({ ownAddresses: [ip(DEVICE)] })));
		expect(daemon.tailnetPort()).toBe(second);
		expect(stopped()).toBe(1);
		expect((await fromDevice(daemon, { path: '/' })).status).toBe(403);

		await daemon.stopServingOnTailnet();
		expect(daemon.tailnetPort()).toBeUndefined();
		expect(stopped()).toBe(2);
		// The machine's listener is untouched.
		expect((await clientOf(daemon).daemonInfo()).ok).toBe(true);

		value(await daemon.serveOnTailnet(tailnet()));
		await daemon.stop();
		expect(daemon.tailnetPort()).toBeUndefined();
		expect(stopped()).toBe(3);
		expect((await daemon.serveOnTailnet(tailnet())).ok).toBe(false);
	});

	it('refuses as the tailnet does a request that comes as it stops, on a connection opened before', async () => {
		// The app holds /held until let go, so the connection is busy, and kept, as the listener closes.
		let arrived = (): void => undefined;
		const held = new Promise<void>((resolve) => {
			arrived = resolve;
		});
		let letGo = (): void => undefined;
		const released = new Promise<void>((resolve) => {
			letGo = resolve;
		});
		const daemon = await testDaemon({
			tailnet: tailnet(),
			app: (built) => (req, res, next) => {
				if (req.url !== '/held') {
					built(req, res, next);
					return;
				}
				arrived();
				void released.then(() => {
					res.writeHead(200, { 'content-length': '0' });
					res.end();
				});
			}
		});
		const socket = connect(portOf(daemon), '127.0.0.1');
		socket.on('error', () => undefined);
		const received = answers(socket);
		const request = (path: string): string =>
			[
				`GET ${path} HTTP/1.1`,
				...Object.entries(THROUGH_TAILSCALE).map(([name, text]) => `${name}: ${text}`),
				'',
				''
			].join('\r\n');
		socket.write(request('/held'));
		await held;
		const stopping = daemon.stopServingOnTailnet();
		// Stopping begins with the listener's context taken away, before it waits for connections.
		await new Promise((resolve) => setImmediate(resolve));
		letGo();
		expect(await received.next()).toMatch(/^HTTP\/1\.1 200/);
		socket.write(request('/api/daemon'));
		const refused = await received.next();
		expect(refused).toMatch(/^HTTP\/1\.1 503/);
		expect(refused).toContain('stopped serving on your tailnet');
		expect(refused).not.toContain('without diff delver around it');
		socket.destroy();
		await stopping;
	});
});

/** The answers that come on `socket`, one at a time, each whole once its body has come, chunks and all. */
function answers(socket: Socket): { next(): Promise<string> } {
	let text = '';
	let waiting: (() => void) | undefined;
	socket.setEncoding('utf8');
	socket.on('data', (chunk: string) => {
		text += chunk;
		waiting?.();
	});
	const whole = (): string | undefined => {
		const end = text.indexOf('\r\n\r\n');
		if (end < 0) return undefined;
		const head = text.slice(0, end);
		const length = /content-length: (\d+)/i.exec(head)?.[1];
		// A body sent in chunks ends with an empty chunk.
		const last = /transfer-encoding: chunked/i.test(head) ? text.indexOf('\r\n0\r\n\r\n', end) : -1;
		const size = last >= 0 ? last + 7 : end + 4 + Number(length ?? '0');
		if (/transfer-encoding: chunked/i.test(head) && last < 0) return undefined;
		if (text.length < size) return undefined;
		const answer = text.slice(0, size);
		text = text.slice(size);
		return answer;
	};
	return {
		async next() {
			for (;;) {
				const answer = whole();
				if (answer !== undefined) return answer;
				await new Promise<void>((resolve) => {
					waiting = resolve;
				});
			}
		}
	};
}

const images = defineFixture('tailnet-images', buildImages);

async function openedImages() {
	const repo = await useFixture(images);
	const daemon = await testDaemon({ tailnet: tailnet() });
	const started = value(await clientOf(daemon).start({ directory: repo.dir }));
	if (started.kind !== 'opened') throw new Error(started.kind);
	return { daemon, id: started.diff.id };
}

describe('answers on the tailnet', () => {
	it('are compressed in what the device takes, and vary by it, while the machine’s are not', async () => {
		const { daemon, id } = await openedImages();
		const path = `/api/diffs/${id}`;
		const plain = await fromDevice(daemon, { path });
		expect(plain.status).toBe(200);
		expect(plain.headers['content-encoding']).toBeUndefined();
		expect(plain.headers.vary).toBe('Accept-Encoding');
		expect(plain.bytes.byteLength).toBeGreaterThan(SMALLEST_COMPRESSED_BYTES);

		const br = await fromDevice(daemon, {
			path,
			headers: { 'accept-encoding': 'gzip, deflate, br, zstd' }
		});
		expect(br.status).toBe(200);
		expect(br.headers['content-encoding']).toBe('br');
		expect(br.headers.vary).toBe('Accept-Encoding');
		expect(br.headers['content-length']).toBeUndefined();
		expect(br.bytes.byteLength).toBeLessThan(plain.bytes.byteLength);
		expect(JSON.parse(brotliDecompressSync(br.bytes).toString('utf8'))).toEqual(
			JSON.parse(plain.body)
		);

		const gzip = await fromDevice(daemon, {
			path,
			headers: { 'accept-encoding': 'gzip' }
		});
		expect(gzip.headers['content-encoding']).toBe('gzip');
		expect(JSON.parse(gunzipSync(gzip.bytes).toString('utf8'))).toEqual(JSON.parse(plain.body));

		// A browser that refuses brotli gets gzip; one that refuses both gets neither.
		const noBrotli = await fromDevice(daemon, {
			path,
			headers: { 'accept-encoding': 'br;q=0, gzip' }
		});
		expect(noBrotli.headers['content-encoding']).toBe('gzip');
		const neither = await fromDevice(daemon, {
			path,
			headers: { 'accept-encoding': 'identity' }
		});
		expect(neither.headers['content-encoding']).toBeUndefined();

		const page = await fromDevice(daemon, {
			path: `/diffs/${id}`,
			headers: { 'accept-encoding': 'br' }
		});
		expect(page.status).toBe(200);
		expect(page.headers['content-encoding']).toBe('br');
		expect(page.headers['content-type']).toMatch(/^text\/html/);
		expect(brotliDecompressSync(page.bytes).toString('utf8')).toMatch(/^<!doctype html>/i);

		// A HEAD request has no body to compress.
		const head = await fromDevice(daemon, {
			method: 'HEAD',
			path,
			headers: { 'accept-encoding': 'br' }
		});
		expect(head.status).toBe(200);
		expect(head.headers['content-encoding']).toBeUndefined();

		// On the machine, where nothing crosses a network, the same answer comes as it is.
		const machine = await rawRequest(daemon.port, {
			path,
			headers: { authorization: `Bearer ${daemon.token}`, 'accept-encoding': 'br, gzip' }
		});
		expect(machine.status).toBe(200);
		expect(machine.headers['content-encoding']).toBeUndefined();
		expect(machine.headers.vary).toBeUndefined();
		expect(machine.bytes.byteLength).toBeGreaterThan(SMALLEST_COMPRESSED_BYTES);
	});

	it('compress the app’s own files with a weak tag a device can check again', async () => {
		const { daemon, id } = await openedImages();
		const page = await fromDevice(daemon, { path: `/diffs/${id}` });
		// The largest of the scripts the page names, which is well past the smallest compressed.
		const scripts = [...new Set(page.body.match(/\/_app\/immutable\/[^"]+\.js/g))];
		const read = await Promise.all(
			scripts.map(async (path) => ({
				path,
				answer: await fromDevice(daemon, { path })
			}))
		);
		const largest = read.toSorted(
			(a, b) => b.answer.bytes.byteLength - a.answer.bytes.byteLength
		)[0];
		if (largest === undefined) throw new Error('The page names no script.');
		const { path: script, answer: plain } = largest;
		expect(plain.status).toBe(200);
		expect(plain.headers['content-encoding']).toBeUndefined();
		expect(plain.headers['content-length']).toBe(String(plain.bytes.byteLength));
		const strong = plain.headers.etag;
		expect(strong).toMatch(/^"/);

		const gzip = await fromDevice(daemon, {
			path: script,
			headers: { 'accept-encoding': 'gzip' }
		});
		expect(gzip.status).toBe(200);
		expect(gzip.headers['content-encoding']).toBe('gzip');
		expect(gzip.headers['accept-ranges']).toBeUndefined();
		expect(gzip.headers.etag).toBe(`W/${String(strong)}`);
		expect(gunzipSync(gzip.bytes).equals(plain.bytes)).toBe(true);

		const again = await fromDevice(daemon, {
			path: script,
			headers: { 'accept-encoding': 'gzip', 'if-none-match': `W/${String(strong)}` }
		});
		expect(again.status).toBe(304);
		expect(again.headers['content-encoding']).toBeUndefined();
		expect(again.headers.etag).toBe(`W/${String(strong)}`);
	});

	it('leave images as they are', async () => {
		const { daemon, id } = await openedImages();
		const png = await fromDevice(daemon, {
			path: `/api/diffs/${id}/image?version=1&side=new&path=assets/badge.png`,
			headers: { 'accept-encoding': 'br, gzip' }
		});
		expect(png.status).toBe(200);
		expect(png.headers['content-type']).toBe('image/png');
		expect(png.headers['content-encoding']).toBeUndefined();
		expect(png.headers.vary).toBeUndefined();
		expect(png.headers['content-length']).toBe(String(png.bytes.byteLength));
	});
});
