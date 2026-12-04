import { describe, expect, it } from 'vitest';
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import {
	comparisonTooLarge,
	describeComparisonTooLarge,
	describeDiffTooLarge,
	MOST_DIFF_BYTES,
	type DiffTooLarge
} from './diff-too-large.ts';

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

	it('says, for a comparison of two versions, where it was wanted, and never to choose a smaller part', () => {
		const tooLarge: DiffTooLarge = {
			kind: 'DiffTooLarge',
			limit: byteSize(2048),
			read: byteSize(2049)
		};
		const words = (['update', 'since', 'thread'] as const).map((comparing) =>
			describeComparisonTooLarge(comparisonTooLarge(tooLarge, comparing))
		);
		expect(words).toEqual([
			"diff delver could not bring this Delve up to date: git's diff between its last version and the changes as they are now is more than 2 KB, the most diff delver reads. The Delve still shows its last version, which can still be read and reviewed. To review the changes as they are now, delete this Delve from Your Delves and open them again: they open as a new Delve, without this one's sorting, ticks, comments and earlier reviews, so finish and copy your review first if you mean to keep it.",
			"The changes since then are too large to show: git's diff between the two versions compared is more than 2 KB, the most diff delver reads. Show the whole diff to read this version's changes.",
			"This comment's change is too large to show: git's diff between the version it was last spoken to on and this one is more than 2 KB, the most diff delver reads. The comment, and the code it is on in this version, can still be read."
		]);
	});
});
