import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * The machine's name on its tailnet, as Tailscale gives it and a browser on
 * another device types it (DESIGN 9.2): a DNS name of two labels or more, such
 * as `laptop.example-tailnet.ts.net`, in lowercase, without the trailing dot
 * Tailscale's own answers end it with.
 */
export type TailnetName = Tiny<string, 'TailnetName'>;

export interface InvalidTailnetName {
	readonly kind: 'InvalidTailnetName';
	readonly value: string;
}

/** One label of a DNS name: letters, digits and hyphens, not at either end. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function parseTailnetName(value: string): Result<TailnetName, InvalidTailnetName> {
	const name = value.toLowerCase().replace(/\.$/, '');
	const labels = name.split('.');
	if (name.length > 253 || labels.length < 2 || !labels.every((label) => LABEL.test(label))) {
		return err({ kind: 'InvalidTailnetName', value });
	}
	return ok(name as TailnetName);
}
