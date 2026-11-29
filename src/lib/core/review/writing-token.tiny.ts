import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * Names what the agent wrote at one place, such as a section's summary and
 * what to look for, so a page can say which words the reviewer read. It is a
 * hash of them, made only by the server; a page keeps and sends it as it is.
 */
export type WritingToken = Tiny<string, 'WritingToken'>;

export interface InvalidWritingToken {
	readonly kind: 'InvalidWritingToken';
	readonly value: string;
}

const PATTERN = /^[0-9a-f]{64}$/;

export function parseWritingToken(value: string): Result<WritingToken, InvalidWritingToken> {
	return PATTERN.test(value)
		? ok(value as WritingToken)
		: err({ kind: 'InvalidWritingToken', value });
}
