import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BINARY_PROBE_BYTES, LineTally, linesOf, looksBinary } from './file-text.ts';
import { lineNumberOf } from './line-number.tiny.ts';
import { encodePathText } from './path-codec.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('looksBinary', () => {
	it('is true only for a NUL in the first 8000 bytes, as in git', () => {
		expect(looksBinary(bytes('plain text\n'))).toBe(false);
		expect(looksBinary(Uint8Array.of(0x50, 0x00, 0x41))).toBe(true);
		const late = new Uint8Array(9000).fill(0x61);
		late[8500] = 0;
		expect(looksBinary(late)).toBe(false);
		late[7999] = 0;
		expect(looksBinary(late)).toBe(true);
	});
});

describe('linesOf', () => {
	it('splits on newlines only, keeps carriage returns, and counts a last line with no newline', () => {
		expect(linesOf(bytes(''))).toEqual([]);
		expect(linesOf(bytes('\n'))).toEqual(['']);
		expect(linesOf(bytes('a\r\nb\n'))).toEqual(['a\r', 'b']);
		expect(linesOf(bytes('a\nb'))).toEqual(['a', 'b']);
		expect(linesOf(bytes('a\u2028b\n'))).toEqual(['a\u2028b']);
	});

	it('keeps each byte that is not UTF-8 as U+DC80 to U+DCFF, as a path does', () => {
		expect(linesOf(Uint8Array.of(0x61, 0xff, 0x0a))).toEqual(['a\udcff']);
		// Latin-1 "café" and "cafè" are two lines, and neither is the replacement character.
		expect(linesOf(Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x0a, 0x63, 0x61, 0x66, 0xe8))).toEqual([
			'caf\udce9',
			'caf\udce8'
		]);
		expect(linesOf(bytes('caf\ufffd'))).toEqual(['caf\ufffd']);
	});

	it('gives back the exact bytes of every file, lines and newlines', () => {
		fc.assert(
			fc.property(fileBytes(60), (file) => {
				const joined = linesOf(file).join('\n');
				const lastEnds = file.at(-1) === 0x0a;
				expect([...encodePathText(lastEnds ? `${joined}\n` : joined)]).toEqual([...file]);
			})
		);
	});
});

/** Bytes that make files of every awkward kind: newlines, carriage returns, NULs, broken UTF-8. */
const fileBytes = (length: number) =>
	fc
		.uint8Array({ minLength: 0, maxLength: length })
		.map((raw) => raw.map((byte) => [0x0a, 0x0d, 0x00, 0xff, 0xe2, 0x61][byte % 6] ?? 0x61));

/** The bytes cut into chunks at the given places, as a pipe might deliver them. */
function chunked(bytes: Uint8Array, cuts: readonly number[]): Uint8Array[] {
	const places = [...new Set(cuts.map((cut) => cut % (bytes.length + 1)))].sort((a, b) => a - b);
	const chunks: Uint8Array[] = [];
	let from = 0;
	for (const place of [...places, bytes.length]) {
		chunks.push(bytes.subarray(from, place));
		from = place;
	}
	return chunks;
}

describe('LineTally', () => {
	it('counts lines as linesOf and tells binary as looksBinary, however the bytes are chunked', () => {
		fc.assert(
			fc.property(fileBytes(40), fc.array(fc.nat(), { maxLength: 6 }), (bytes, cuts) => {
				const tally = new LineTally();
				for (const chunk of chunked(bytes, cuts)) tally.add(chunk);
				expect(tally.binary).toBe(looksBinary(bytes));
				expect(tally.lineCount).toBe(linesOf(bytes).length);
				expect(tally.read).toBe(bytes.length);
				for (let line = 1; line <= linesOf(bytes).length + 1; line += 1)
					expect(tally.reaches(lineNumberOf(line))).toBe(line <= linesOf(bytes).length);
			})
		);
	});

	it('says a line has begun at the first byte after the newline before it', () => {
		fc.assert(
			fc.property(fileBytes(40), fc.array(fc.nat(), { maxLength: 6 }), (bytes, cuts) => {
				const tally = new LineTally();
				let read = 0;
				for (const chunk of chunked(bytes, cuts)) {
					tally.add(chunk);
					read += chunk.length;
					const lines = linesOf(bytes.subarray(0, read)).length;
					expect(tally.reaches(lineNumberOf(lines + 1))).toBe(false);
					if (lines > 0) expect(tally.reaches(lineNumberOf(lines))).toBe(true);
				}
			})
		);
	});

	it('looks for a NUL only in the first 8000 bytes, across chunks', () => {
		const late = new Uint8Array(BINARY_PROBE_BYTES + 10).fill(0x61);
		late[BINARY_PROBE_BYTES] = 0;
		const text = new LineTally();
		text.add(late.subarray(0, BINARY_PROBE_BYTES - 1));
		expect(text.probed(late.length)).toBe(false);
		text.add(late.subarray(BINARY_PROBE_BYTES - 1));
		expect(text.probed(late.length)).toBe(true);
		expect(text.binary).toBe(false);
		late[BINARY_PROBE_BYTES - 1] = 0;
		const binary = new LineTally();
		binary.add(late.subarray(0, BINARY_PROBE_BYTES - 1));
		binary.add(late.subarray(BINARY_PROBE_BYTES - 1));
		expect(binary.binary).toBe(true);
		const short = new LineTally();
		short.add(Uint8Array.of(0x61, 0x0a));
		expect(short.probed(2)).toBe(true);
	});
});
