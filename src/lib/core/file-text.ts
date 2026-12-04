/**
 * Reading a file's bytes as people see them: whether it is binary, and its lines.
 * Both follow git, so a file shown whole agrees with its diff.
 */
import { parseByteSize, type ByteSize } from './byte-size.tiny.ts';
import { lineCountOf, type LineCount } from './line-count.tiny.ts';
import type { LineNumber } from './line-number.tiny.ts';
import { parseLineText, type LineText } from './line-text.tiny.ts';
import { decodePathBytes } from './path-codec.ts';

/** How far into a file git looks for a NUL byte to decide that it is binary. */
export const BINARY_PROBE_BYTES = 8000;

/**
 * Whether git would treat the content as binary: a NUL byte in its first 8000
 * bytes (git's `buffer_is_binary`). Attributes are not consulted, as in the diff.
 */
export function looksBinary(bytes: Uint8Array): boolean {
	return bytes.subarray(0, BINARY_PROBE_BYTES).includes(0);
}

/**
 * The lines of a file as text, without their `\n`; a carriage return before it is
 * kept, as in the diff. Decoded as the diff text is, by the rule for paths
 * (`path-codec.ts`): UTF-8, with each byte that is not as U+DC80 to U+DCFF, so
 * no byte is lost and two lines that differ in one are two texts. A last line
 * with no newline after it is still a line, and an empty file has none.
 */
export function linesOf(bytes: Uint8Array): readonly LineText[] {
	if (bytes.length === 0) return [];
	const text = decodePathBytes(bytes);
	const parts = text.split('\n');
	if (text.endsWith('\n')) parts.pop();
	return parts.map((part) => {
		const line = parseLineText(part);
		if (!line.ok) throw new Error('A line split on newlines holds a newline');
		return line.value;
	});
}

/**
 * A file's bytes tallied as they come, none of them kept: its lines counted as
 * `linesOf` counts them and binary told from text as `looksBinary` tells it, so
 * a check that a file reaches a line need read it only that far. Every newline
 * byte is a newline of the decoded text, since a newline is always a whole
 * UTF-8 sequence of its own.
 */
export class LineTally {
	#newlines = 0;
	#read = 0;
	#binary = false;
	#lastByte: number | undefined = undefined;

	/** Tallies the next bytes of the file. */
	add(chunk: Uint8Array): void {
		const probe = chunk.subarray(0, Math.max(0, BINARY_PROBE_BYTES - this.#read));
		if (probe.includes(0)) this.#binary = true;
		this.#read += chunk.byteLength;
		if (chunk.byteLength > 0) this.#lastByte = chunk.at(-1);
		for (let at = chunk.indexOf(0x0a); at !== -1; at = chunk.indexOf(0x0a, at + 1))
			this.#newlines += 1;
	}

	/** Whether the bytes so far look binary, as `looksBinary` decides. */
	get binary(): boolean {
		return this.#binary;
	}

	/** How many bytes have been tallied. */
	get read(): ByteSize {
		const size = parseByteSize(this.#read);
		if (!size.ok) throw new RangeError('A count of bytes read is a byte size');
		return size.value;
	}

	/** Whether all of git's binary probe has been read, of a file of `size` bytes. */
	probed(size: number): boolean {
		return this.#read >= Math.min(size, BINARY_PROBE_BYTES);
	}

	/** Whether line `line` has begun: a byte follows the newline that ends the line before it. */
	reaches(line: LineNumber): boolean {
		const endsLine = this.#lastByte === undefined || this.#lastByte === 0x0a;
		return this.#newlines >= line || (this.#newlines === line - 1 && !endsLine);
	}

	/** How many lines the bytes so far make, as `linesOf(bytes).length`. */
	get lineCount(): LineCount {
		const endsLine = this.#lastByte === undefined || this.#lastByte === 0x0a;
		return lineCountOf(this.#newlines + (endsLine ? 0 : 1));
	}
}
