/**
 * Opening the browser from a daemon running as a systemd user service (DESIGN
 * 3.3): in a scope of its own, with the stand-in systemd, so a browser it
 * starts is not ended with the service; and as it is when systemd will not
 * make the scope, or is not there. The opener is a stand-in too, which only
 * writes down what it was given.
 */
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { systemdStandIn } from '../../../../tests/support/systemd-stand-in.ts';
import { openWith, type Opener } from './open-browser.ts';

const ADDRESS = 'http://127.0.0.1:12321/?entry=abc';

/** An opener that writes each address it is given on a line of its own. */
async function standInOpener(): Promise<{
	readonly how: Opener;
	readonly opened: () => Promise<string[]>;
}> {
	const folder = await tempDirectory();
	const script = join(folder, 'opener');
	const written = join(folder, 'opened');
	await writeFile(script, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${written}'\n`);
	await chmod(script, 0o755);
	return {
		how: { command: script, args: [ADDRESS] },
		opened: async () =>
			(await readFile(written, 'utf8').catch(() => '')).split('\n').filter((line) => line !== '')
	};
}

describe('the browser of a daemon running as a service', () => {
	it('is opened by its opener in a scope of its own', async () => {
		const systemd = await systemdStandIn();
		const opener = await standInOpener();
		expect(await openWith(opener.how, systemd.commands.run)).toBe(true);
		expect(await opener.opened()).toEqual([ADDRESS]);
		expect(await systemd.calls()).toEqual([
			{
				which: 'run',
				args: ['--user', '--scope', '--collect', '--quiet', '--', opener.how.command, ADDRESS]
			}
		]);
	});

	it('is opened as it is, once, when systemd will not make the scope', async () => {
		const systemd = await systemdStandIn();
		await systemd.set({ refuseScope: true });
		const opener = await standInOpener();
		expect(await openWith(opener.how, systemd.commands.run)).toBe(true);
		// The opener ran once, on its own, after the scope was refused.
		await expect.poll(() => opener.opened()).toEqual([ADDRESS]);
		expect((await systemd.calls()).length).toBe(1);
	});

	it('is opened as it is when there is no systemd-run', async () => {
		const opener = await standInOpener();
		const nowhere = join(await tempDirectory(), 'systemd-run');
		expect(await openWith(opener.how, nowhere)).toBe(true);
		await expect.poll(() => opener.opened()).toEqual([ADDRESS]);
	});
});
