import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * The name of the systemd user service a daemon runs as (DESIGN 3.3), named
 * after its instance: `diff-delver` for the default instance, and
 * `diff-delver-<name>` for a named one. Without the `.service` suffix, which
 * systemd adds.
 */
export type ServiceUnit = Tiny<string, 'ServiceUnit'>;

export interface InvalidServiceUnit {
	readonly kind: 'InvalidServiceUnit';
	readonly text: string;
}

const SERVICE_UNIT = /^diff-delver(?:-[a-z0-9][a-z0-9-]{0,31})?$/;

export function parseServiceUnit(text: string): Result<ServiceUnit, InvalidServiceUnit> {
	return SERVICE_UNIT.test(text)
		? ok(text as ServiceUnit)
		: err({ kind: 'InvalidServiceUnit', text });
}
