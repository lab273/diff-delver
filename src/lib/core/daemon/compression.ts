/**
 * Which of the daemon's answers are compressed, and how (DESIGN 9.2): pure,
 * from the request's `Accept-Encoding` and the answer's status and headers as
 * the app set them. `#lib/server/daemon/compression.ts` does the compressing.
 *
 * Brotli at quality 4 when the browser takes it, else gzip at level 4: on a
 * Delve's frame of 2,000 files (about 1 MB of JSON) brotli made 7 KB in under
 * a millisecond and gzip 16 KB in about two, so both cost the daemon little.
 */

/** An encoding the daemon compresses with, as `Content-Encoding` names it. */
export type Encoding = 'br' | 'gzip';

/** Brotli's quality and gzip's level: low, so the first screen never waits on the compressor. */
export const BROTLI_QUALITY = 4;
export const GZIP_LEVEL = 4;

/** A body known to be smaller than this is sent as it is: compressing it would save next to nothing. */
export const SMALLEST_COMPRESSED_BYTES = 1024;

/** The weight a browser gives each coding in `Accept-Encoding`, by name in lowercase. */
function weights(header: string): ReadonlyMap<string, number> {
	const found = new Map<string, number>();
	for (const part of header.toLowerCase().split(',')) {
		const [coding = '', ...parameters] = part.split(';');
		let weight = 1;
		for (const parameter of parameters) {
			const [name = '', value = ''] = parameter.split('=');
			if (name.trim() !== 'q') continue;
			const number = Number(value.trim());
			weight = Number.isFinite(number) && value.trim() !== '' ? number : 0;
		}
		const name = coding.trim();
		if (name !== '') found.set(name, weight);
	}
	return found;
}

/**
 * The encoding a browser takes, by its `Accept-Encoding`: brotli unless it
 * prefers gzip, and none when it takes neither, or sent no header.
 */
export function chooseEncoding(acceptEncoding: string | undefined): Encoding | undefined {
	if (acceptEncoding === undefined) return undefined;
	const given = weights(acceptEncoding);
	const weight = (coding: string): number => given.get(coding) ?? given.get('*') ?? 0;
	const br = weight('br');
	const gzip = Math.max(weight('gzip'), given.has('gzip') ? 0 : weight('x-gzip'));
	if (br > 0 && br >= gzip) return 'br';
	if (gzip > 0) return 'gzip';
	return undefined;
}

/** Content types worth compressing: text, JSON, JavaScript, XML and SVG; never PNG, JPEG, GIF, WebP or fonts. */
export function isCompressibleType(contentType: string | undefined): boolean {
	if (contentType === undefined) return false;
	const type = (contentType.split(';')[0] ?? '').trim().toLowerCase();
	// An event stream is read as it comes; nothing of it may wait in a compressor.
	if (type === 'text/event-stream') return false;
	if (type.startsWith('text/')) return true;
	if (type === 'image/svg+xml') return true;
	return /^application\/(json|javascript|ecmascript|xml|[a-z0-9.+-]*\+(json|xml))$/.test(type);
}

/** What the decision reads of an answer, as the app set it. */
export interface AnswerHead {
	readonly method: string;
	readonly status: number;
	readonly contentType: string | undefined;
	readonly contentEncoding: string | undefined;
	readonly cacheControl: string | undefined;
	readonly contentRange: string | undefined;
	/** The body's length when known, from `Content-Length` or the one piece it was ended with. */
	readonly length: number | undefined;
}

/** What to do with an answer: whether it varies by `Accept-Encoding`, and the encoding to send it in, if any. */
export interface CompressionDecision {
	readonly vary: boolean;
	readonly encoding: Encoding | undefined;
}

/**
 * Whether an answer is compressed. An answer whose type is worth compressing
 * varies by `Accept-Encoding`, whether this browser takes an encoding or not,
 * unless it is already encoded, asks not to be transformed or is a range of
 * its body. It is compressed only when it has a body, which a HEAD request,
 * a 204 or a 304 has not, a body not known to be tiny.
 */
export function decideCompression(
	acceptEncoding: string | undefined,
	answer: AnswerHead
): CompressionDecision {
	const varies =
		isCompressibleType(answer.contentType) &&
		answer.contentEncoding === undefined &&
		answer.contentRange === undefined &&
		answer.status !== 206 &&
		!/(^|,)\s*no-transform\s*(,|$)/i.test(answer.cacheControl ?? '');
	if (!varies) return { vary: false, encoding: undefined };
	const hasBody =
		answer.method.toUpperCase() !== 'HEAD' &&
		answer.status >= 200 &&
		answer.status !== 204 &&
		answer.status !== 304;
	const large = answer.length === undefined || answer.length >= SMALLEST_COMPRESSED_BYTES;
	return {
		vary: true,
		encoding: hasBody && large ? chooseEncoding(acceptEncoding) : undefined
	};
}

/**
 * An entity tag for a compressed body: weak, since its bytes are not the
 * uncompressed body's, so a strong comparison never takes one for the other
 * and a browser's `If-None-Match` still finds it.
 */
export function weakenedTag(tag: string): string {
	const trimmed = tag.trim();
	return trimmed.startsWith('W/') ? trimmed : `W/${trimmed}`;
}

/**
 * The tag a 304 answers with: weak when the browser asked with the weak tag
 * of a compressed body, which it holds, so it keeps that tag; as it is
 * otherwise. A 304 has no type to tell whether its body would be compressed.
 */
export function notModifiedTag(tag: string, ifNoneMatch: string | undefined): string {
	const weak = weakenedTag(tag);
	if (weak === tag.trim() || ifNoneMatch === undefined) return tag;
	const asked = ifNoneMatch.split(',').map((given) => given.trim());
	return asked.includes(weak) ? weak : tag;
}

/** `Vary` with `Accept-Encoding` among its names, once. */
export function varyingByEncoding(vary: string | undefined): string {
	if (vary === undefined || vary.trim() === '') return 'Accept-Encoding';
	const names = vary.split(',').map((name) => name.trim().toLowerCase());
	if (names.includes('accept-encoding') || names.includes('*')) return vary;
	return `${vary}, Accept-Encoding`;
}
