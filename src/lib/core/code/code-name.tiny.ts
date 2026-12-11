import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * A name in code as its file writes it, such as a class's or a function's
 * (DESIGN 8.7): never empty and on one line. A Kotlin name in backticks may
 * hold spaces, so it is not limited further.
 */
export type CodeName = Tiny<string, 'CodeName'>;

export interface InvalidCodeName {
	readonly kind: 'InvalidCodeName';
	readonly value: string;
}

export function parseCodeName(value: string): Result<CodeName, InvalidCodeName> {
	if (value === '' || value.includes('\n')) return err({ kind: 'InvalidCodeName', value });
	return ok(value as CodeName);
}
