import { describe, expect, it } from 'vitest';
import { parsePortNumber } from '../port-number.tiny.ts';
import { reviewerMessage } from '../reviewer-message.tiny.ts';
import { parseInstanceName, type InstanceName } from '../instance-name.tiny.ts';
import {
	describeStablePortTaken,
	namedInstancePort,
	preferredPortFor,
	STABLE_PORT
} from './stable-port.ts';

function named(text: string): InstanceName {
	const parsed = parseInstanceName(text);
	if (!parsed.ok) throw new Error('not a name');
	return parsed.value;
}

describe('the port a daemon tries first', () => {
	it('is 12321 for the default instance', () => {
		expect(STABLE_PORT).toBe(12321);
		expect(preferredPortFor({ kind: 'default' })).toBe(STABLE_PORT);
	});

	it('is any free one for a data folder given by itself', () => {
		expect(preferredPortFor(undefined)).toBeUndefined();
	});

	it('is one of its own for a named instance, from its name, the same every time', () => {
		expect(preferredPortFor({ kind: 'named', name: named('my-copy') })).toBe(
			namedInstancePort(named('my-copy'))
		);
		expect(namedInstancePort(named('my-copy'))).toBe(namedInstancePort(named('my-copy')));
		expect(namedInstancePort(named('my-copy'))).not.toBe(namedInstancePort(named('other')));
		const ports = new Set<number>();
		for (const name of ['a', 'b', 'main', 'feature-x', 'x'.repeat(32), '0', 'my-copy']) {
			const taken = namedInstancePort(named(name));
			expect(taken).toBeGreaterThanOrEqual(12322);
			expect(taken).toBeLessThanOrEqual(12999);
			ports.add(taken);
		}
		expect(ports.size).toBeGreaterThan(1);
	});

	it('says which port it took instead, and why', () => {
		const taken = parsePortNumber(40123);
		if (!taken.ok) throw new Error('not a port');
		expect(describeStablePortTaken(STABLE_PORT, taken.value, { kind: 'in-use' })).toBe(
			'diff delver usually listens at http://127.0.0.1:12321, but something else was using that port, perhaps an earlier diff delver still stopping, so it is at http://127.0.0.1:40123. Pages opened before it started cannot find it there; run diff-delver to open them again. To have the usual address back, run diff-delver stop and diff-delver again; if something else still holds port 12321, stop it first.'
		);
	});

	it('says what the system said when it refused for another reason, without blaming another program', () => {
		const taken = parsePortNumber(40123);
		if (!taken.ok) throw new Error('not a port');
		expect(
			describeStablePortTaken(STABLE_PORT, taken.value, {
				kind: 'refused',
				detail: reviewerMessage('listen EACCES: permission denied 127.0.0.1:12321')
			})
		).toBe(
			'diff delver usually listens at http://127.0.0.1:12321, but the system would not let it listen there (listen EACCES: permission denied 127.0.0.1:12321), so it is at http://127.0.0.1:40123. Pages opened before it started cannot find it there; run diff-delver to open them again.'
		);
	});
});
