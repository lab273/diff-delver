/**
 * Instances side by side (DESIGN 3.3): the default instance and two named ones,
 * each a daemon of its own on its own data folder, the named ones' inside the
 * default one's, as the command makes them. None lets in a browser another let
 * in, takes another's entry codes, or touches another's files, and each page
 * names its instance.
 */
import { readdir, readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { instanceDataDirectory } from '#lib/core/instance.ts';
import { parseInstanceName, type InstanceName } from '#lib/core/instance-name.tiny.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { browserCookie, rawRequest, testDaemon } from '../../../../tests/support/daemons.ts';
import { join } from 'node:path';
import { BROWSER_ACCESS_FILE } from './browser-access.ts';
import { readLockfile } from './lockfile.ts';

function name(text: string): InstanceName {
	const parsed = parseInstanceName(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function path(text: string): AbsolutePath {
	const parsed = parseAbsolutePath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

describe('instances side by side', () => {
	it('keep their browsers, entry codes and files apart, and each page names its own', async () => {
		const machine = path(join(await tempDirectory(), 'diff-delver'));
		const facts = { defaultDataDirectory: machine };
		const usual = await testDaemon({ dataDirectory: machine, machine: facts });
		const [a, b] = await Promise.all(
			['copy-a', 'copy-b'].map((text) =>
				testDaemon({
					dataDirectory: instanceDataDirectory({ kind: 'named', name: name(text) }, machine),
					instance: name(text),
					machine: facts
				})
			)
		);
		if (a === undefined || b === undefined) throw new Error('no daemons');
		const all = [usual, a, b];

		// Ports, tokens and cookie names are each their own.
		expect(new Set(all.map((daemon) => daemon.port)).size).toBe(3);
		expect(new Set(all.map((daemon) => daemon.token)).size).toBe(3);
		expect(new Set(all.map((daemon) => daemon.reviewCookie)).size).toBe(3);
		expect(await readdir(join(machine, 'instances'))).toEqual(['copy-a', 'copy-b']);
		const folders = [
			machine,
			...['copy-a', 'copy-b'].map((text) => join(machine, 'instances', text))
		];
		const access = await Promise.all(
			folders.map((folder) => readFile(join(folder, BROWSER_ACCESS_FILE), 'utf8'))
		);
		expect(new Set(access).size).toBe(3);
		const locks = await Promise.all(folders.map((folder) => readLockfile(path(folder))));
		expect(locks.map((read) => (read.kind === 'lock' ? read.lock.token : undefined))).toEqual(
			all.map((daemon) => daemon.token)
		);

		// A browser one let in is let in by none of the others, under any cookie's name.
		const cookie = await browserCookie(a);
		const value = cookie.split('=', 2)[1] ?? '';
		expect((await rawRequest(a.port, { path: '/', headers: { cookie } })).status).toBe(200);
		for (const other of [usual, b]) {
			for (const sent of [cookie, `${other.reviewCookie}=${value}`]) {
				expect(
					(await rawRequest(other.port, { path: '/', headers: { cookie: sent } })).status
				).toBe(403);
			}
			// Nor does another's entry code let a browser in.
			expect((await rawRequest(other.port, { path: `/?entry=${a.entryCode()}` })).status).toBe(403);
		}

		// Each page names its named instance; the default one's names none.
		const page = async (daemon: typeof a): Promise<string> =>
			(
				await rawRequest(daemon.port, {
					path: '/',
					headers: { cookie: await browserCookie(daemon) }
				})
			).body;
		expect(await page(a)).toContain('instance copy-a');
		expect(await page(b)).toContain('instance copy-b');
		expect(await page(usual)).not.toContain('instance copy-');
	});
});
