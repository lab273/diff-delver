import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * A declaration's header (DESIGN 8.7): its own text up to its body, with its
 * annotations, modifiers, parameters and supertypes, and its comments taken
 * out, as the file writes it, perhaps over several lines. A declaration with
 * no body is all header.
 */
export type CodeHeader = Tiny<string, 'CodeHeader'>;

export interface InvalidCodeHeader {
	readonly kind: 'InvalidCodeHeader';
	readonly value: string;
}

/** Accepts any text but an empty one. */
export function parseCodeHeader(value: string): Result<CodeHeader, InvalidCodeHeader> {
	if (value.trim() === '') return err({ kind: 'InvalidCodeHeader', value });
	return ok(value as CodeHeader);
}
