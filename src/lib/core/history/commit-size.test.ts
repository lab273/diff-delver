import { describe, expect, it } from 'vitest';
import { parseBlobId, type BlobId } from '../blob-id.tiny.ts';
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import { NO_BINARY_FILES } from '../reports/diff-size.ts';
import { commitSizeOf, readBlobSizeAnswer, readMeasuredSize } from './commit-size.ts';

const [A = '', B = '', C = ''] = ['a', 'b', 'c'].map((x) => x.repeat(40));
const ZERO = '0'.repeat(40);

function blob(id: string): BlobId {
	const parsed = parseBlobId(id);
	if (!parsed.ok) throw new Error(id);
	return parsed.value;
}

function bytes(n: number): ByteSize {
	const parsed = parseByteSize(n);
	if (!parsed.ok) throw new Error(String(n));
	return parsed.value;
}

/** git's `--raw --no-abbrev --numstat -z` output for one commit, after its header, split at its NULs. */
const TOKENS = [
	`\n:000000 100644 ${ZERO} ${A} A`,
	'logo.png',
	`:100644 100644 ${B} ${C} R087`,
	'old.bin',
	'new.bin',
	`:100644 100755 ${B} ${B} M`,
	'mode.bin',
	`:100644 100644 ${A} ${B} M`,
	'src/cart.test.ts',
	`:100644 000000 ${C} ${ZERO} D`,
	'gone.bin',
	'-\t-\tlogo.png',
	'-\t-\t',
	'old.bin',
	'new.bin',
	'-\t-\tmode.bin',
	'3\t1\tsrc/cart.test.ts',
	'-\t-\tgone.bin',
	`\n${'d'.repeat(40)}`
];

describe('a commit’s size from git’s output', () => {
	it('reads lines, tests and binary files, each binary file with its blobs, and stops at the next commit', () => {
		const { size, next } = readMeasuredSize(TOKENS, 0);
		expect(next).toBe(TOKENS.length - 1);
		expect(size).toEqual({
			files: 5,
			added: 3,
			removed: 1,
			tests: { added: 3, removed: 1 },
			binary: [
				{ old: undefined, new: A },
				{ old: B, new: C },
				{ old: B, new: B },
				{ old: C, new: undefined }
			]
		});
		const sizes = new Map([
			[blob(A), bytes(10)],
			[blob(B), bytes(20)],
			[blob(C), bytes(30)]
		]);
		expect(commitSizeOf(size, sizes).binary).toEqual({
			added: { files: 1, bytes: 10 },
			removed: { files: 1, bytes: 30 },
			// The file only made executable is the same blob on both sides, and counts as none.
			changed: { files: 1, before: 20, after: 30 }
		});
	});

	it('counts no binary files where there are none, and leaves them unknown when a size is missing', () => {
		const text = readMeasuredSize([`\n:100644 100644 ${A} ${B} M`, 'a.txt', '1\t1\ta.txt'], 0);
		expect(commitSizeOf(text.size, new Map()).binary).toEqual(NO_BINARY_FILES);
		const { size } = readMeasuredSize(TOKENS, 0);
		expect(commitSizeOf(size, new Map([[blob(A), bytes(10)]])).binary).toBeUndefined();
	});

	it('leaves binary files unknown when the raw and numstat entries do not pair up', () => {
		const { size } = readMeasuredSize(['-\t-\tlogo.png'], 0);
		expect(size.files).toBe(1);
		expect(size.binary).toBeUndefined();
		expect(commitSizeOf(size, new Map()).binary).toBeUndefined();
	});

	it('reads blob sizes from cat-file’s answer, none for a blob it says is missing', () => {
		const answer = [
			`${A} blob 12`,
			`${B} missing`,
			`${C} tree 40`,
			`${'d'.repeat(40)} blob x`,
			''
		].join('\n');
		expect(readBlobSizeAnswer(answer)).toEqual(new Map([[blob(A), 12]]));
	});
});
