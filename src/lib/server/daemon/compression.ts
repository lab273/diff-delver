/**
 * The app's answers compressed when the browser takes it (DESIGN 9.2), by the
 * rule in `#lib/core/daemon/compression.ts`, with `node:zlib`. Only the
 * tailnet listener serves the app through it, since its answers cross a
 * network: on the machine's own listener, compressing saves nothing, and in
 * two runs of `tests/speed/` ticking a group and putting tests apart on a
 * diff of 2,000 files came out slower with it. `/mcp` and refusals never
 * pass it.
 *
 * It wraps the response the app is handed: the decision is made when the
 * app's headers are written, explicitly or by its first piece of body, and
 * then the body goes through the compressor as it comes, never gathered
 * whole. What the compressor holds is flushed out on the next turn of the
 * event loop, so a body sent in pieces with pauses between them, such as a
 * page SvelteKit streams, reaches the browser as each piece is written. The
 * compressor's back-pressure is the response's, so a large file read from
 * disk is not read faster than the socket takes it.
 */
import type { OutgoingHttpHeader, ServerResponse } from 'node:http';
import {
	constants,
	createBrotliCompress,
	createGzip,
	type BrotliCompress,
	type Gzip
} from 'node:zlib';
import {
	BROTLI_QUALITY,
	decideCompression,
	GZIP_LEVEL,
	notModifiedTag,
	varyingByEncoding,
	weakenedTag,
	type Encoding
} from '#lib/core/daemon/compression.ts';
import type { AppHandler } from './app-handler.ts';
import { header } from './http-server.ts';

type Compressor = BrotliCompress | Gzip;

function compressor(encoding: Encoding, length: number | undefined): Compressor {
	switch (encoding) {
		case 'br':
			return createBrotliCompress({
				params: {
					[constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
					...(length === undefined ? {} : { [constants.BROTLI_PARAM_SIZE_HINT]: length })
				}
			});
		case 'gzip':
			return createGzip({ level: GZIP_LEVEL });
	}
}

/** What empties a compressor of what it holds, without ending the stream. */
function flushKind(encoding: Encoding): number {
	switch (encoding) {
		case 'br':
			return constants.BROTLI_OPERATION_FLUSH;
		case 'gzip':
			return constants.Z_SYNC_FLUSH;
	}
}

function headerText(value: OutgoingHttpHeader | undefined): string | undefined {
	if (value === undefined) return undefined;
	return Array.isArray(value) ? value.join(', ') : String(value);
}

function headerValue(value: unknown): string | number | readonly string[] | undefined {
	if (typeof value === 'string' || typeof value === 'number') return value;
	if (Array.isArray(value)) return value.map(String);
	return undefined;
}

/** Headers given to `writeHead` as a list: `[name, value]` pairs, or names and values in turn. */
function headerPairs(list: readonly unknown[]): readonly (readonly unknown[])[] {
	const pairs: (readonly unknown[])[] = [];
	if (list.every((item) => Array.isArray(item))) {
		for (const item of list) if (Array.isArray(item)) pairs.push(Array.from<unknown>(item));
		return pairs;
	}
	for (let i = 0; i + 1 < list.length; i += 2) pairs.push([list[i], list[i + 1]]);
	return pairs;
}

/** The headers given to `writeHead`, as an object or a list, set on the response. */
function setGivenHeaders(res: ServerResponse, given: unknown): void {
	if (Array.isArray(given)) {
		for (const [name, value] of headerPairs(given)) {
			const set = headerValue(value);
			if (typeof name === 'string' && set !== undefined) res.setHeader(name, set);
		}
		return;
	}
	if (typeof given !== 'object' || given === null) return;
	for (const [name, value] of Object.entries(given)) {
		const set = headerValue(value);
		if (set !== undefined) res.setHeader(name, set);
	}
}

/** A piece of body as bytes, as `write` and `end` take it. */
function bytesOf(chunk: unknown, encoding: unknown): Uint8Array | undefined {
	if (typeof chunk === 'string') {
		return Buffer.from(
			chunk,
			typeof encoding === 'string' && Buffer.isEncoding(encoding) ? encoding : 'utf8'
		);
	}
	if (chunk instanceof Uint8Array) return chunk;
	return undefined;
}

/** The callback among `write`'s or `end`'s arguments, if any. */
function callbackOf(...given: unknown[]): ((error?: Error | null) => void) | undefined {
	const found = given.find((item) => typeof item === 'function');
	if (found === undefined) return undefined;
	return (error) => {
		Reflect.apply(found, undefined, error === undefined ? [] : [error]);
	};
}

/**
 * Has `res` compress its body when the request's browser takes an encoding
 * and the answer is worth compressing, and say it varies by
 * `Accept-Encoding` whenever that could change it.
 */
function compressResponse(acceptEncoding: string | undefined, res: ServerResponse): void {
	const writeHead = res.writeHead.bind(res);
	const write = res.write.bind(res);
	const end = res.end.bind(res);
	let decided = false;
	let active: { readonly stream: Compressor; readonly encoding: Encoding } | undefined;
	let flushing = false;
	let ending = false;

	const decide = (status: number, length: number | undefined): void => {
		decided = true;
		const known = res.getHeader('content-length');
		const size = known === undefined ? length : Number(headerText(known));
		const decision = decideCompression(acceptEncoding, {
			method: res.req.method ?? 'GET',
			status,
			contentType: headerText(res.getHeader('content-type')),
			contentEncoding: headerText(res.getHeader('content-encoding')),
			cacheControl: headerText(res.getHeader('cache-control')),
			contentRange: headerText(res.getHeader('content-range')),
			length: size
		});
		if (decision.vary) {
			res.setHeader('vary', varyingByEncoding(headerText(res.getHeader('vary'))));
		}
		const tag = headerText(res.getHeader('etag'));
		const encoding = decision.encoding;
		if (tag !== undefined && encoding !== undefined) res.setHeader('etag', weakenedTag(tag));
		if (tag !== undefined && status === 304) {
			res.setHeader('etag', notModifiedTag(tag, header(res.req, 'if-none-match')));
		}
		if (encoding === undefined) return;
		res.setHeader('content-encoding', encoding);
		res.removeHeader('content-length');
		res.removeHeader('accept-ranges');
		const compressing = compressor(encoding, size);
		active = { stream: compressing, encoding };
		compressing.on('data', (piece: Buffer) => {
			if (!write(piece)) compressing.pause();
		});
		res.on('drain', () => compressing.resume());
		compressing.on('drain', () => res.emit('drain'));
		compressing.on('end', () => {
			end();
		});
		compressing.on('error', (error) => res.destroy(error));
		res.on('close', () => {
			if (!compressing.writableFinished) compressing.destroy();
		});
	};

	const flushSoon = (compressing: Compressor, encoding: Encoding): void => {
		if (flushing) return;
		flushing = true;
		setImmediate(() => {
			flushing = false;
			if (!ending && !compressing.destroyed) compressing.flush(flushKind(encoding));
		});
	};

	const patched = {
		writeHead(status: number, first?: unknown, second?: unknown): ServerResponse {
			// Node refuses headers written twice, and says so.
			if (decided || res.headersSent) return writeHead(status);
			setGivenHeaders(res, typeof first === 'string' ? second : first);
			decide(status, undefined);
			return typeof first === 'string' ? writeHead(status, first) : writeHead(status);
		},
		write(chunk: unknown, encodingOrCallback?: unknown, callback?: unknown): boolean {
			const bytes = bytesOf(chunk, encodingOrCallback);
			const done = callbackOf(encodingOrCallback, callback);
			if (bytes === undefined) throw new TypeError('A body is written as text or bytes.');
			if (!decided && !res.headersSent) res.writeHead(res.statusCode);
			if (active === undefined) return done === undefined ? write(bytes) : write(bytes, done);
			if (ending) {
				// Too late: the answer is ending as it was, and only this piece is refused.
				if (done !== undefined) process.nextTick(done, new Error('Written after the end.'));
				return false;
			}
			const { stream, encoding } = active;
			const more = done === undefined ? stream.write(bytes) : stream.write(bytes, done);
			flushSoon(stream, encoding);
			return more;
		},
		end(chunk?: unknown, encodingOrCallback?: unknown, callback?: unknown): ServerResponse {
			const bytes = typeof chunk === 'function' ? undefined : bytesOf(chunk, encodingOrCallback);
			const done = callbackOf(chunk, encodingOrCallback, callback);
			if (!decided && !res.headersSent) {
				// Node would count the one piece itself; the decision needs to know it is tiny.
				if (bytes !== undefined && !res.hasHeader('content-length')) {
					res.setHeader('content-length', bytes.byteLength);
				}
				res.writeHead(res.statusCode);
			}
			if (active === undefined) {
				if (bytes === undefined) return done === undefined ? end() : end(done);
				return done === undefined ? end(bytes) : end(bytes, done);
			}
			if (ending) {
				// Ended already: the answer finishes as it was, and the callback with it.
				if (done !== undefined) {
					if (res.writableFinished) process.nextTick(done);
					else
						res.once('finish', () => {
							done();
						});
				}
				return res;
			}
			ending = true;
			if (done !== undefined) {
				res.once('finish', () => {
					done();
				});
			}
			if (bytes === undefined) active.stream.end();
			else active.stream.end(bytes);
			return res;
		}
	};
	Object.assign(res, patched);
}

/** The app, with its answers compressed as `compressResponse` says. */
export function compressAnswers(app: AppHandler): AppHandler {
	return (req, res, next) => {
		compressResponse(header(req, 'accept-encoding'), res);
		app(req, res, next);
	};
}
