import { describe, expect, it } from 'vitest';
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import { describeDiffTooLarge, MOST_DIFF_BYTES } from './diff-too-large.ts';

function byteSize(value: number): ByteSize {
	const parsed = parseByteSize(value);
	if (!parsed.ok) throw new Error(`Not a byte size: ${String(value)}`);
	return parsed.value;
}

describe('a diff too large to read', () => {
	it('is read up to a quarter of a gigabyte, well under the longest string V8 makes', () => {
		expect(MOST_DIFF_BYTES).toBe(256 * 1024 * 1024);
		expect(MOST_DIFF_BYTES).toBeLessThan(2 ** 29);
	});

	it('says what happened and to review a smaller part', () => {
		expect(
			describeDiffTooLarge({
				kind: 'DiffTooLarge',
				limit: MOST_DIFF_BYTES,
				read: byteSize(MOST_DIFF_BYTES + 1)
			})
		).toBe(
			"These changes are too large for diff delver to read as one diff: git's diff of them is more than 256 MB, the most diff delver reads. Review them in smaller parts instead, such as one commit or a few at a time, picked on the page Choose what to review, which diff-delver choose opens."
		);
	});
});
