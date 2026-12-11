import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * A hash of a declaration's text, made by the code worker, so two
 * declarations' texts can be compared without keeping them (DESIGN 8.7).
 */
export type TextHash = Tiny<string, 'TextHash'>;

export interface InvalidTextHash {
	readonly kind: 'InvalidTextHash';
	readonly value: string;
}

/** Accepts lowercase hexadecimal of 16 to 64 digits. */
export function parseTextHash(value: string): Result<TextHash, InvalidTextHash> {
	if (!/^[0-9a-f]{16,64}$/.test(value)) return err({ kind: 'InvalidTextHash', value });
	return ok(value as TextHash);
}
