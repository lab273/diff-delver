import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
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
