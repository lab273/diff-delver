/**
 * The ready files commands leave behind in the data folder (`ready-files.ts`):
 * a daemon removes those older than any command waits for once it starts, and
 * leaves a newer one, which a command may still be waiting on.
 */
import { readdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { START_WITHIN_MS } from './ready-files.ts';

describe('ready files left behind', () => {
	it('are removed by the next daemon to start, once older than a start may take', async () => {
		const dataDirectory = await tempDirectory();
		const old = new Date(Date.now() - START_WITHIN_MS - 60_000);
		for (const name of ['daemon-ready.aa.json', 'daemon-ready.bb.json.pending']) {
			await writeFile(join(dataDirectory, name), '{}');
			await utimes(join(dataDirectory, name), old, old);
		}
		await writeFile(join(dataDirectory, 'daemon-ready.cc.json'), '{}');
		await writeFile(join(dataDirectory, 'notes.json'), '{}');
		await utimes(join(dataDirectory, 'notes.json'), old, old);
		const daemon = await testDaemon({ dataDirectory });
		await daemon.cleaned;
		const left = (await readdir(dataDirectory)).filter(
			(name) => name.startsWith('daemon-ready.') || name === 'notes.json'
		);
		expect(left.toSorted()).toEqual(['daemon-ready.cc.json', 'notes.json']);
	});
});
