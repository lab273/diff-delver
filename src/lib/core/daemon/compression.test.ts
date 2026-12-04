import { describe, expect, it } from 'vitest';
import {
	chooseEncoding,
	decideCompression,
	isCompressibleType,
	notModifiedTag,
	SMALLEST_COMPRESSED_BYTES,
	varyingByEncoding,
	weakenedTag,
	type AnswerHead
} from './compression.ts';

const JSON_ANSWER: AnswerHead = {
	method: 'GET',
	status: 200,
	contentType: 'application/json',
	contentEncoding: undefined,
	cacheControl: undefined,
	contentRange: undefined,
	length: 50_000
};

describe('the encoding chosen', () => {
	it('is brotli when the browser takes it, else gzip, else none', () => {
		expect(chooseEncoding('gzip, deflate, br, zstd')).toBe('br');
		expect(chooseEncoding('gzip, deflate')).toBe('gzip');
		expect(chooseEncoding('x-gzip')).toBe('gzip');
		expect(chooseEncoding('deflate')).toBeUndefined();
		expect(chooseEncoding('identity')).toBeUndefined();
		expect(chooseEncoding('')).toBeUndefined();
		expect(chooseEncoding(undefined)).toBeUndefined();
	});

	it('follows the weights the browser gives', () => {
		expect(chooseEncoding('br;q=0.5, gzip;q=0.9')).toBe('gzip');
		expect(chooseEncoding('br;q=0, gzip')).toBe('gzip');
		expect(chooseEncoding('BR;Q=1, GZIP;Q=1')).toBe('br');
		expect(chooseEncoding('gzip;q=0, br;q=0')).toBeUndefined();
		expect(chooseEncoding('*')).toBe('br');
		expect(chooseEncoding('*;q=0')).toBeUndefined();
		expect(chooseEncoding('gzip, *;q=0')).toBe('gzip');
		expect(chooseEncoding('br;q=')).toBeUndefined();
		expect(chooseEncoding('br;q=nonsense, gzip')).toBe('gzip');
	});
});

describe('the types compressed', () => {
	it('are text, JSON, JavaScript, XML and SVG', () => {
		for (const type of [
			'text/html; charset=utf-8',
			'text/css',
			'text/javascript',
			'text/plain',
			'application/json',
			'application/javascript',
			'application/manifest+json',
			'application/xml',
			'image/svg+xml'
		]) {
			expect(isCompressibleType(type), type).toBe(true);
		}
	});

	it('are never images already compressed, fonts, event streams or no type at all', () => {
		for (const type of [
			'image/png',
			'image/jpeg',
			'image/gif',
			'image/webp',
			'font/woff2',
			'application/octet-stream',
			'text/event-stream',
			undefined
		]) {
			expect(isCompressibleType(type), String(type)).toBe(false);
		}
	});
});

describe('whether an answer is compressed', () => {
	it('compresses a large body and says it varies by encoding', () => {
		expect(decideCompression('br', JSON_ANSWER)).toEqual({ vary: true, encoding: 'br' });
		expect(decideCompression(undefined, JSON_ANSWER)).toEqual({ vary: true, encoding: undefined });
		// A body sent in pieces, of no length known yet, is compressed as it comes.
		expect(decideCompression('gzip', { ...JSON_ANSWER, length: undefined })).toEqual({
			vary: true,
			encoding: 'gzip'
		});
	});

	it('sends a tiny body, and one with no body, as it is', () => {
		expect(
			decideCompression('br', { ...JSON_ANSWER, length: SMALLEST_COMPRESSED_BYTES - 1 })
		).toEqual({ vary: true, encoding: undefined });
		expect(decideCompression('br', { ...JSON_ANSWER, length: SMALLEST_COMPRESSED_BYTES })).toEqual({
			vary: true,
			encoding: 'br'
		});
		for (const answer of [
			{ ...JSON_ANSWER, method: 'HEAD' },
			{ ...JSON_ANSWER, status: 204 },
			{ ...JSON_ANSWER, status: 304 },
			{ ...JSON_ANSWER, status: 101 }
		]) {
			expect(decideCompression('br', answer)).toEqual({ vary: true, encoding: undefined });
		}
	});

	it('never touches a body already encoded, a range of one, or one that asks not to be', () => {
		for (const answer of [
			{ ...JSON_ANSWER, contentEncoding: 'gzip' },
			{ ...JSON_ANSWER, status: 206, contentRange: 'bytes 0-99/50000' },
			{ ...JSON_ANSWER, cacheControl: 'private, no-transform' },
			{ ...JSON_ANSWER, contentType: 'image/png' }
		]) {
			expect(decideCompression('br', answer)).toEqual({ vary: false, encoding: undefined });
		}
	});
});

describe('the headers kept right', () => {
	it('weakens a compressed body’s tag, once', () => {
		expect(weakenedTag('"abc"')).toBe('W/"abc"');
		expect(weakenedTag('W/"abc"')).toBe('W/"abc"');
	});

	it('answers a 304 with the tag the browser holds', () => {
		expect(notModifiedTag('"abc"', 'W/"abc"')).toBe('W/"abc"');
		expect(notModifiedTag('"abc"', '"other", W/"abc"')).toBe('W/"abc"');
		expect(notModifiedTag('"abc"', '"abc"')).toBe('"abc"');
		expect(notModifiedTag('"abc"', undefined)).toBe('"abc"');
		expect(notModifiedTag('W/"abc"', 'W/"abc"')).toBe('W/"abc"');
	});

	it('adds Accept-Encoding to Vary once', () => {
		expect(varyingByEncoding(undefined)).toBe('Accept-Encoding');
		expect(varyingByEncoding('')).toBe('Accept-Encoding');
		expect(varyingByEncoding('Origin')).toBe('Origin, Accept-Encoding');
		expect(varyingByEncoding('origin, accept-encoding')).toBe('origin, accept-encoding');
		expect(varyingByEncoding('*')).toBe('*');
	});
});
