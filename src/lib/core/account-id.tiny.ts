import { err, ok, type Result } from './result.ts';
import type { Tiny } from './tiny.ts';

/**
 * An account of the operating system, by its id (a user id): a whole number
 * from 0, root's, to 2³² − 2, since 2³² − 1 stands for no account at all.
 */
export type AccountId = Tiny<number, 'AccountId'>;

export interface InvalidAccountId {
	readonly kind: 'InvalidAccountId';
	readonly value: number;
}

export function parseAccountId(value: number): Result<AccountId, InvalidAccountId> {
	if (!Number.isInteger(value) || value < 0 || value > 0xfffffffe) {
		return err({ kind: 'InvalidAccountId', value });
	}
	return ok(value as AccountId);
}
