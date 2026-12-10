/**
 * Opening the browser from a daemon running as a systemd user service (DESIGN
 * 3.3): in a scope of its own, with the stand-in systemd, so a browser it
 * starts is not ended with the service; and as it is when systemd will not
 * make the scope, or is not there; never twice. The opener is a stand-in too, which only
 * writes down what it was given.
 */
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { systemdStandIn } from '../../../../tests/support/systemd-stand-in.ts';
import { browserOpener, type Opener } from './open-browser.ts';

const ADDRESS = 'http://127.0.0.1:12321/diffs/r_0123456789abcdef';

/** An opener that writes each address it is given on a line of its own, and then fails if told to. */
async function standInOpener(fails = false): Promise<{
	readonly how: Opener;
	readonly opened: () => Promise<string[]>;
}> {
	const folder = await tempDirectory();
	const script = join(folder, 'opener');
	const written = join(folder, 'opened');
	await writeFile(
		script,
		`#!/bin/sh\nprintf '%s\\n' "$1" >> '${written}'\nexit ${fails ? '1' : '0'}\n`
	);
	await chmod(script, 0o755);
	return {
		how: { command: script, args: [ADDRESS] },
		opened: async () =>
			(await readFile(written, 'utf8').catch(() => '')).split('\n').filter((line) => line !== '')
	};
}

const SCOPE_CHECK = ['--user', '--scope', '--collect', '--quiet', '--', 'true'];

describe('the browser of a daemon running as a service', () => {
	it('is opened by its opener in a scope of its own, once systemd is seen to make one', async () => {
		const systemd = await systemdStandIn();
		const opener = await standInOpener();
		expect(await browserOpener(systemd.commands.run)(opener.how)).toBe(true);
		await expect.poll(() => opener.opened()).toEqual([ADDRESS]);
		expect(await systemd.calls()).toEqual([
			{ which: 'run', args: SCOPE_CHECK },
			{
				which: 'run',
				args: ['--user', '--scope', '--collect', '--quiet', '--', opener.how.command, ADDRESS]
			}
		]);
	});

	it('is opened once by an opener that fails in its scope, never again outside it', async () => {
		const systemd = await systemdStandIn();
		const opener = await standInOpener(true);
		const open = browserOpener(systemd.commands.run);
		expect(await open(opener.how)).toBe(true);
		expect(await open(opener.how)).toBe(true);
		await expect.poll(() => opener.opened()).toEqual([ADDRESS, ADDRESS]);
		// Its scopes ended with the opener's failure; whether one can be made was asked once.
		await expect
			.poll(async () => (await systemd.calls()).map((call) => call.args.at(-1)))
			.toEqual(['true', ADDRESS, ADDRESS]);
	});

	it('is opened as it is, once, when systemd will not make the scope', async () => {
		const systemd = await systemdStandIn();
		await systemd.set({ refuseScope: true });
		const opener = await standInOpener();
		const open = browserOpener(systemd.commands.run);
		expect(await open(opener.how)).toBe(true);
		expect(await open(opener.how)).toBe(true);
		// The opener ran on its own each time; systemd was asked once, and never given it.
		await expect.poll(() => opener.opened()).toEqual([ADDRESS, ADDRESS]);
		expect(await systemd.calls()).toEqual([{ which: 'run', args: SCOPE_CHECK }]);
	});

	it('is opened as it is when there is no systemd-run', async () => {
		const opener = await standInOpener();
		const nowhere = join(await tempDirectory(), 'systemd-run');
		expect(await browserOpener(nowhere)(opener.how)).toBe(true);
		await expect.poll(() => opener.opened()).toEqual([ADDRESS]);
	});
});
