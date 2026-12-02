/**
 * The port a daemon listens on (DESIGN 3, 3.3). The daemon of the default
 * instance listens at the same address every time, `127.0.0.1:12321`
 * (`STABLE_PORT`), so a page left open across a restart, or a replacement by
 * another version, reaches the new daemon where it found the old one. A named
 * instance's daemon listens at a port of its own, worked out from its name
 * between 12322 and 12999 (`namedInstancePort`), for the same reason. A
 * daemon of a data folder given by itself takes a free port, as tests,
 * journeys and agent trials do, so it never takes an instance's port.
 *
 * When something else already listens on the stable port, the daemon does not
 * fail: it takes a free port and says so once (`describeStablePortTaken`).
 */
import type { InstanceName } from '../instance-name.tiny.ts';
import type { Instance } from '../instance.ts';
import { parsePortNumber, type PortNumber } from '../port-number.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';

function port(value: number): PortNumber {
	const parsed = parsePortNumber(value);
	if (!parsed.ok) throw new Error(`${String(value)} is not a port.`);
	return parsed.value;
}

/** Where the daemon of the machine's default data folder listens. */
export const STABLE_PORT: PortNumber = port(12321);

/** The first and last ports named instances are given. */
export const FIRST_NAMED_PORT: PortNumber = port(12322);
export const LAST_NAMED_PORT: PortNumber = port(12999);

/**
 * A named instance's port, the same on every machine and every run: its name's
 * FNV-1a hash, among the ports from `FIRST_NAMED_PORT` to `LAST_NAMED_PORT`.
 * Two names may share one; the second to start then takes a free port and says so.
 */
export function namedInstancePort(name: InstanceName): PortNumber {
	let hash = 0x811c9dc5;
	for (let i = 0; i < name.length; i += 1) {
		hash ^= name.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return port(FIRST_NAMED_PORT + (hash % (LAST_NAMED_PORT - FIRST_NAMED_PORT + 1)));
}

/** The port the daemon of an instance tries first, or undefined, for a data folder given by itself, any free one. */
export function preferredPortFor(instance: Instance | undefined): PortNumber | undefined {
	if (instance === undefined) return undefined;
	return instance.kind === 'default' ? STABLE_PORT : namedInstancePort(instance.name);
}

/** Why a daemon could not listen on its preferred port. */
export type PortNotHad =
	/** Something else listens there, perhaps an older diff delver still stopping. */
	| { readonly kind: 'in-use' }
	/** The system refused for another reason, in its own words. */
	| { readonly kind: 'refused'; readonly detail: ReviewerMessage };

/**
 * What a daemon says, once, when it could not listen on its preferred port and
 * listens on another, with why.
 */
export function describeStablePortTaken(
	preferred: PortNumber,
	taken: PortNumber,
	why: PortNotHad
): ReviewerMessage {
	const usual = `diff delver usually listens at http://127.0.0.1:${String(preferred)}`;
	const now = `so it is at http://127.0.0.1:${String(taken)}. Pages opened before it started cannot find it there; run diff-delver to open them again.`;
	switch (why.kind) {
		case 'in-use':
			return reviewerMessage(
				`${usual}, but something else was using that port, perhaps an earlier diff delver still stopping, ${now} To have the usual address back, run diff-delver stop and diff-delver again; if something else still holds port ${String(preferred)}, stop it first.`
			);
		case 'refused':
			return reviewerMessage(
				`${usual}, but the system would not let it listen there (${why.detail}), ${now}`
			);
		default: {
			const unknown: never = why;
			return unknown;
		}
	}
}
