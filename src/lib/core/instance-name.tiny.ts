import { err, ok, type Result } from './result.ts';
import type { Tiny } from './tiny.ts';

/**
 * The name of a named instance of diff delver (DESIGN 3.3): lower-case letters,
 * digits and hyphens, at most 32. `default` is no instance's name: it means the
 * default instance.
 */
export type InstanceName = Tiny<string, 'InstanceName'>;

export const MOST_INSTANCE_NAME_LENGTH = 32;

export interface InvalidInstanceName {
	readonly kind: 'InvalidInstanceName';
	readonly given: string;
}

const NAME = /^[a-z0-9-]+$/;

export function parseInstanceName(given: string): Result<InstanceName, InvalidInstanceName> {
	return NAME.test(given) && given.length <= MOST_INSTANCE_NAME_LENGTH && given !== 'default'
		? ok(given as InstanceName)
		: err({ kind: 'InvalidInstanceName', given });
}
