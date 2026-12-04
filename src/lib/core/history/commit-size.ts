/**
 * A commit's or a run's size on the choose page, read from git's own output
 * (DESIGN 3.1, 4.4): its files and lines, the lines of files whose paths say
 * they are tests counted apart, and its binary files with their sizes in
 * bytes, counted as a Delve counts them (`core/reports/diff-size.ts`).
 *
 * git gives the lines and which files are binary with `--numstat`, which
 * writes `-` for a binary file's lines, and the blobs of each file with
 * `--raw`, both with `-z`, from one call: the raw entries first, then the
 * numstat entries, in the same order. The blobs' sizes come from one
 * `cat-file --batch-check` for every commit of a page.
 */
import { parseBlobId, type BlobId } from '../blob-id.tiny.ts';
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import { fileCountOf, type FileCount } from '../file-count.tiny.ts';
import { lineCountOf, type LineCount } from '../line-count.tiny.ts';
import { parseRepoPath } from '../repo-path.tiny.ts';
import {
	countBinaryChanges,
	isTestPath,
	type BinaryChange,
	type BinaryFiles,
	type LineTally
} from '../reports/diff-size.ts';

export interface CommitSize {
	readonly files: FileCount;
	readonly added: LineCount;
	readonly removed: LineCount;
	/** Of those, the lines of files whose path says they are tests, as a first version would guess. */
	readonly tests: LineTally;
	/** Its binary files with their sizes; undefined when they could not be told or a size read. */
	readonly binary: BinaryFiles | undefined;
}

/** A size as git's output gives it: the binary files still as blobs, whose sizes are read after. */
export interface MeasuredSize {
	readonly files: FileCount;
	readonly added: LineCount;
	readonly removed: LineCount;
	readonly tests: LineTally;
	/** The binary files, or undefined when the raw and numstat entries did not pair up. */
	readonly binary: readonly BinaryChange[] | undefined;
}

/** Whether git's path names a test, by the rule a Delve's first version uses. */
function namesTest(path: string): boolean {
	const parsed = parseRepoPath(path);
	return parsed.ok && isTestPath(parsed.value);
}

const NUMSTAT = /^\n?([0-9]+|-)\t([0-9]+|-)\t/;

/** `:<old mode> <new mode> <old blob> <new blob> <status>`, as `--raw --no-abbrev` writes it. */
const RAW = /^\n?:[0-7]+ [0-7]+ ([0-9a-f]+) ([0-9a-f]+) ([A-Z])[0-9]*$/;

/** A side's blob, or undefined for a side the file does not have, which git writes as zeros. */
function blobOf(id: string): BlobId | undefined {
	if (/^0+$/.test(id)) return undefined;
	const parsed = parseBlobId(id);
	return parsed.ok ? parsed.value : undefined;
}

/**
 * Reads one diff's entries from `tokens`, git's output split at its NULs,
 * starting at `at`: first its raw entries, a token and then one path token,
 * or two for a rename or copy (`R`, `C`); then its numstat entries, one token
 * per file, `added\tremoved\tpath`, or `added\tremoved\t` and two path tokens
 * for a rename or copy. Stops at the first token that is neither, and says
 * where.
 */
export function readMeasuredSize(
	tokens: readonly string[],
	at: number
): { readonly size: MeasuredSize; readonly next: number } {
	const blobs: { readonly old: BlobId | undefined; readonly new: BlobId | undefined }[] = [];
	let i = at;
	for (;;) {
		const raw = RAW.exec(tokens[i] ?? '');
		if (raw === null) break;
		blobs.push({ old: blobOf(raw[1] ?? ''), new: blobOf(raw[2] ?? '') });
		i += raw[3] === 'R' || raw[3] === 'C' ? 3 : 2;
	}
	let files = 0;
	let added = 0;
	let removed = 0;
	let testAdded = 0;
	let testRemoved = 0;
	const binary: BinaryChange[] = [];
	let paired = true;
	for (;;) {
		const token = tokens[i];
		const match = token === undefined ? null : NUMSTAT.exec(token);
		if (token === undefined || match === null) break;
		if (match[1] === '-' && match[2] === '-') {
			const sides = blobs[files];
			if (sides === undefined) paired = false;
			else binary.push(sides);
		}
		files += 1;
		const plus = match[1] === '-' ? 0 : Number(match[1]);
		const minus = match[2] === '-' ? 0 : Number(match[2]);
		added += plus;
		removed += minus;
		// A rename's two paths follow in tokens of their own; its new path is the one it is known by.
		const own = token.slice(match[0].length);
		const path = own === '' ? (tokens[i + 2] ?? '') : own;
		if (namesTest(path)) {
			testAdded += plus;
			testRemoved += minus;
		}
		i += own === '' ? 3 : 1;
	}
	return {
		size: {
			files: fileCountOf(files),
			added: lineCountOf(added),
			removed: lineCountOf(removed),
			tests: { added: lineCountOf(testAdded), removed: lineCountOf(testRemoved) },
			binary: paired && blobs.length === files ? binary : undefined
		},
		next: i
	};
}

/**
 * The sizes in `cat-file --batch-check='%(objectname) %(objecttype)
 * %(objectsize)'`'s answer: each blob's, and none for one it says is missing,
 * as a partial clone's may be, or for any line it cannot be read from.
 */
export function readBlobSizeAnswer(answer: string): ReadonlyMap<BlobId, ByteSize> {
	const sizes = new Map<BlobId, ByteSize>();
	for (const line of answer.split('\n')) {
		const [id = '', type, sizeText = '', ...rest] = line.split(' ');
		const blob = parseBlobId(id);
		const size = parseByteSize(/^[0-9]+$/.test(sizeText) ? Number(sizeText) : -1);
		if (type === 'blob' && rest.length === 0 && blob.ok && size.ok)
			sizes.set(blob.value, size.value);
	}
	return sizes;
}

/** A measured size with its binary files counted, or said unknown when a size is missing. */
export function commitSizeOf(
	measured: MeasuredSize,
	sizes: ReadonlyMap<BlobId, ByteSize>
): CommitSize {
	const counted =
		measured.binary === undefined ? undefined : countBinaryChanges(measured.binary, sizes);
	return {
		files: measured.files,
		added: measured.added,
		removed: measured.removed,
		tests: measured.tests,
		binary: counted?.ok === true ? counted.value : undefined
	};
}
