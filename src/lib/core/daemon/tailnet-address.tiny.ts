import { STABLE_PORT } from './stable-port.ts';
import { parseTailnetName, type TailnetName } from './tailnet-name.tiny.ts';
import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * diff delver's address on the person's tailnet (DESIGN 9.2), and the one
 * origin its pages there have: `https://<the machine's tailnet name>:12321`.
 */
export type TailnetAddress = Tiny<string, 'TailnetAddress'>;

export interface InvalidTailnetAddress {
	readonly kind: 'InvalidTailnetAddress';
	readonly value: string;
}

/** The address of the machine named `name` on its tailnet. */
export function tailnetAddressOf(name: TailnetName): TailnetAddress {
	return `https://${name}:${String(STABLE_PORT)}` as TailnetAddress;
}

export function parseTailnetAddress(value: string): Result<TailnetAddress, InvalidTailnetAddress> {
	const match = /^https:\/\/([^/:]+):([0-9]+)$/.exec(value);
	const name = parseTailnetName(match?.[1] ?? '');
	if (match === null || match[2] !== String(STABLE_PORT) || !name.ok || name.value !== match[1]) {
		return err({ kind: 'InvalidTailnetAddress', value });
	}
	return ok(tailnetAddressOf(name.value));
}
