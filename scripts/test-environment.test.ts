/**
 * The tests' guard (DESIGN 3.3): every test runs with `NO_SERVICE_VARIABLE`
 * set, and with it the launcher starts even the machine's default instance in
 * the background, never as a systemd user service, on any machine.
 */
import { describe, expect, it } from 'vitest';
import { NO_SERVICE_VARIABLE } from '../src/lib/core/daemon/user-service.ts';
import { DEFAULT_INSTANCE, parseInstance } from '../src/lib/core/instance.ts';
import { daemonStartFor } from '../src/lib/server/daemon/user-service.ts';
import { machineDataDirectory } from '../src/lib/server/store/index.ts';
import { tempDirectory } from '../tests/support/fixture-repos.ts';

describe('the tests’ environment', () => {
	it('turns starting a daemon as a systemd service off', () => {
		expect(process.env[NO_SERVICE_VARIABLE]).toBe('1');
	});

	it('starts every instance, the default one among them, and any other data folder in the background', async () => {
		const machine = machineDataDirectory();
		if (!machine.ok) throw new Error('no default data folder');
		expect((await daemonStartFor(machine.value, DEFAULT_INSTANCE)).way).toBe('background');
		const named = parseInstance('some-copy');
		if (!named.ok) throw new Error('no instance');
		expect((await daemonStartFor(machine.value, named.value)).way).toBe('background');
		expect((await daemonStartFor(await tempDirectory(), undefined)).way).toBe('background');
	});
});
