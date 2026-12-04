import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import type { ReportId } from '../report-id.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import { describeByteSize } from '../viewer/words.ts';

/**
 * The most bytes of git's diff output diff delver reads for one diff. The
 * whole output is held in memory and its patch text read as one string, and
 * V8 refuses a string longer than about 2^29 UTF-16 units (512 Mi), each byte
 * of git's output being at most one of them; a quarter of a gigabyte is half
 * of that, so the string never comes near the limit, while a diff that large
 * is millions of changed lines, far past what anyone reviews in one sitting.
 */
export const MOST_DIFF_BYTES: ByteSize = byteSize(256 * 1024 * 1024);

function byteSize(value: number): ByteSize {
	const parsed = parseByteSize(value);
	if (!parsed.ok) throw new RangeError(`Not a byte size: ${String(value)}`);
	return parsed.value;
}

/** git's diff output was longer than diff delver reads (`MOST_DIFF_BYTES`), so git was stopped. */
export interface DiffTooLarge {
	readonly kind: 'DiffTooLarge';
	/** The most bytes read. */
	readonly limit: ByteSize;
	/** How many bytes were read before git was stopped: past the limit, which is all that says. */
	readonly read: ByteSize;
}

/** What happened and what to do next, for the reviewer. */
export function describeDiffTooLarge(error: DiffTooLarge): ReviewerMessage {
	return reviewerMessage(
		`These changes are too large for diff delver to read as one diff: git's diff of them is more than ${describeByteSize(error.limit)}, the most diff delver reads. Review them in smaller parts instead, such as one commit or a few at a time, picked on the page Choose what to review, which diff-delver choose opens.`
	);
}

/**
 * What a comparison between two versions of a Delve was for: bringing it up
 * to date, the changes since an earlier version or review (DESIGN 6.5), or a
 * thread's change since it was last spoken to.
 */
export type ComparedFor = 'update' | 'since' | 'thread';

/**
 * git's diff between two versions of a Delve, as an update, the changes since
 * or a thread's change compares them, was longer than diff delver reads, so
 * the comparison was not made. The Delve's own diff is not too large: it can
 * still be read, so its words never say to choose a smaller part.
 */
export interface ComparisonTooLarge {
	readonly kind: 'ComparisonTooLarge';
	readonly comparing: ComparedFor;
	/** The most bytes read. */
	readonly limit: ByteSize;
	/** For an update, the Delve that was not brought up to date and keeps its last version. */
	readonly report?: ReportId;
}

/** A diff too large read for a comparison, as that comparison's error. */
export function comparisonTooLarge(
	error: DiffTooLarge,
	comparing: ComparedFor,
	report?: ReportId
): ComparisonTooLarge {
	return {
		kind: 'ComparisonTooLarge',
		comparing,
		limit: error.limit,
		...(report === undefined ? {} : { report })
	};
}

/** What happened and what to do next, for the reviewer, in the place the comparison was for. */
export function describeComparisonTooLarge(error: ComparisonTooLarge): ReviewerMessage {
	const most = `more than ${describeByteSize(error.limit)}, the most diff delver reads`;
	switch (error.comparing) {
		case 'update':
			return reviewerMessage(
				`diff delver could not bring this Delve up to date: git's diff between its last version and the changes as they are now is ${most}. The Delve still shows its last version, which can still be read and reviewed. To review the changes as they are now, delete this Delve from Your Delves and open them again: they open as a new Delve, without this one's sorting, ticks, comments and earlier reviews, so finish and copy your review first if you mean to keep it.`
			);
		case 'since':
			return reviewerMessage(
				`The changes since then are too large to show: git's diff between the two versions compared is ${most}. Show the whole diff to read this version's changes.`
			);
		case 'thread':
			return reviewerMessage(
				`This comment's change is too large to show: git's diff between the version it was last spoken to on and this one is ${most}. The comment, and the code it is on in this version, can still be read.`
			);
	}
}
