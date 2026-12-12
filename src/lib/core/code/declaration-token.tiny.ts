import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * Names one row of Declarations changed as the reviewer saw it listed, so a
 * panel can be read (DESIGN 8.7): a hash of what the row says and where it
 * is listed (`declarationReadText`), made only by the server; a page keeps
 * and sends it as it is.
 */
export type DeclarationToken = Tiny<string, 'DeclarationToken'>;

export interface InvalidDeclarationToken {
	readonly kind: 'InvalidDeclarationToken';
	readonly value: string;
}

const PATTERN = /^[0-9a-f]{64}$/;

export function parseDeclarationToken(
	value: string
): Result<DeclarationToken, InvalidDeclarationToken> {
	return PATTERN.test(value)
		? ok(value as DeclarationToken)
		: err({ kind: 'InvalidDeclarationToken', value });
}
