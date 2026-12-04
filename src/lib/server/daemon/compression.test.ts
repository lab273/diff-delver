/**
 * Answers compressed as the tailnet listener compresses them: a body sent in
 * pieces compressed as it comes, never held back, a large one at the pace
 * the browser reads it, and a tiny one, or one of a type not worth it, as it
 * is. What the daemon's own answers are is in `tailnet-listener.test.ts`.
 */
import { once } from 'node:events';
import { createServer, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { brotliDecompressSync, createGunzip } from 'node:zlib';
import { describe, expect, it, onTestFinished } from 'vitest';
import { rawRequest } from '../../../../tests/support/daemons.ts';
import type { AppHandler } from './app-handler.ts';
import { compressAnswers } from './compression.ts';

async function serving(app: AppHandler): Promise<{ server: Server; port: number }> {
	const server = createServer((req, res) => {
		compressAnswers(app)(req, res, () => {
			res.writeHead(404).end();
		});
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	onTestFinished(() => {
		server.closeAllConnections();
		server.close();
	});
	const address: AddressInfo | string | null = server.address();
	if (address === null || typeof address === 'string') throw new Error('no port');
	return { server, port: address.port };
}

describe('a body sent in pieces', () => {
	it('reaches the browser piece by piece, compressed, while the rest is still to come', async () => {
		let sendRest: () => void = () => undefined;
		const rest = new Promise<void>((resolve) => {
			sendRest = resolve;
		});
		const first = `<p>${'first piece '.repeat(200)}</p>`;
		const second = `<p>${'second piece '.repeat(200)}</p>`;
		const { port } = await serving((_req, res) => {
			res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
			res.write(first);
			void rest.then(() => res.end(second));
		});

		const response = await new Promise<IncomingMessage>((resolve, reject) => {
			const req = httpRequest(
				{ host: '127.0.0.1', port, path: '/', headers: { 'accept-encoding': 'gzip' } },
				resolve
			);
			req.on('error', reject);
			req.end();
		});
		expect(response.headers['content-encoding']).toBe('gzip');
		const text: string[] = [];
		const unzipped = response.pipe(createGunzip());
		unzipped.setEncoding('utf8');
		unzipped.on('data', (piece: string) => text.push(piece));
		// The first piece comes whole before the app has sent the rest.
		await expect.poll(() => text.join('')).toBe(first);
		sendRest();
		await once(unzipped, 'end');
		expect(text.join('')).toBe(first + second);
	});

	it('comes whole however large, at the pace the browser reads it', async () => {
		const piece = Buffer.from(
			Array.from({ length: 64 * 1024 }, (_, i) => String.fromCharCode(97 + ((i * 7) % 26))).join('')
		);
		const pieces = 160;
		const { port } = await serving((_req, res) => {
			res.writeHead(200, { 'content-type': 'text/plain' });
			let sent = 0;
			const more = (): void => {
				while (sent < pieces) {
					sent += 1;
					if (!res.write(piece)) {
						res.once('drain', more);
						return;
					}
				}
				res.end();
			};
			more();
		});
		const answer = await rawRequest(port, { path: '/', headers: { 'accept-encoding': 'br' } });
		expect(answer.headers['content-encoding']).toBe('br');
		const body = brotliDecompressSync(answer.bytes);
		expect(body.byteLength).toBe(piece.byteLength * pieces);
		expect(body.subarray(0, piece.byteLength).equals(piece)).toBe(true);
	});

	it('sends a tiny body, and one with no type worth compressing, as it is', async () => {
		const { port } = await serving((req, res) => {
			if (req.url === '/tiny') {
				res.setHeader('content-type', 'application/json');
				res.end('{"ok":true}');
				return;
			}
			res.writeHead(200, { 'content-type': 'font/woff2' });
			res.end(Buffer.alloc(4096));
		});
		const tiny = await rawRequest(port, { path: '/tiny', headers: { 'accept-encoding': 'br' } });
		expect(tiny.headers['content-encoding']).toBeUndefined();
		expect(tiny.headers.vary).toBe('Accept-Encoding');
		expect(tiny.body).toBe('{"ok":true}');
		const font = await rawRequest(port, { path: '/font', headers: { 'accept-encoding': 'br' } });
		expect(font.headers['content-encoding']).toBeUndefined();
		expect(font.bytes.byteLength).toBe(4096);
	});

	it('finishes the answer as it was when the app ends it twice or writes after its end', async () => {
		const text = 'all of it '.repeat(500);
		let refused: Error | null | undefined;
		const { port } = await serving((_req, res) => {
			res.writeHead(200, { 'content-type': 'text/plain' });
			res.write(text);
			res.end('.');
			res.write('more', (error) => {
				refused = error;
			});
			res.end('and more');
		});
		const answer = await rawRequest(port, { path: '/', headers: { 'accept-encoding': 'br' } });
		expect(answer.headers['content-encoding']).toBe('br');
		expect(brotliDecompressSync(answer.bytes).toString('utf8')).toBe(`${text}.`);
		await expect.poll(() => refused).toBeInstanceOf(Error);
	});
});
