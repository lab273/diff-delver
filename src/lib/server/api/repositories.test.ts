import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { knownRepositories } from '#lib/core/reports/switch-delves.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { absolutePath } from '../../../../tests/support/git-repo.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { withFolders } from './repositories.ts';

function known(...directories: AbsolutePath[]) {
	return knownRepositories(
		directories.map((directory) => ({ repository: reviewerMessage('shop'), directory }))
	);
}

describe('withFolders', () => {
	it('says whether each repository’s folder is there', async () => {
		const dir = await tempDirectory();
		const there = absolutePath(join(dir, 'there'));
		await mkdir(there);
		const gone = absolutePath(join(dir, 'gone'));
		const listed = await withFolders(known(there, gone));
		expect(listed.map((r) => [r.directory, r.there])).toEqual([
			[there, true],
			[gone, false]
		]);
	});

	it('counts a folder that does not answer in time as there, and checks it once while it hangs', async () => {
		const dir = await tempDirectory();
		const hung = absolutePath(join(dir, 'hung'));
		const gone = absolutePath(join(dir, 'gone'));
		const asked: AbsolutePath[] = [];
		let answer: (there: boolean) => void = () => undefined;
		const check = (path: AbsolutePath): Promise<boolean> => {
			asked.push(path);
			if (path !== hung) return Promise.resolve(false);
			return new Promise((resolve) => {
				answer = resolve;
			});
		};
		const first = await withFolders(known(hung, gone), { check, waitMs: 10 });
		expect(first.map((r) => r.there)).toEqual([true, false]);
		// A list that waited the whole time already: the next does not wait again.
		const second = await withFolders(known(hung), { check, waitMs: 60_000 });
		expect(second.map((r) => r.there)).toEqual([true]);
		expect(asked).toEqual([hung, gone]);

		// Once it answers, the next list asks again and says what it found.
		answer(false);
		await new Promise((resolve) => setImmediate(resolve));
		const third = await withFolders(known(hung), { check: () => Promise.resolve(false) });
		expect(third.map((r) => r.there)).toEqual([false]);
	});
});
