/**
 * The changes since a review's routes (DESIGN 6.5) against a real daemon,
 * through the typed client: the files and how the source moved, one file's
 * lines with the current changes they are, and what is refused, with its
 * message.
 */
import { describe, expect, it } from 'vitest';
import { describeApiError } from '#lib/api/client.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import {
	browserClient,
	clientOf,
	rawRequest,
	testDaemon
} from '../../../../tests/support/daemons.ts';
import { emptyRepo } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';

const revision = (n: number): RevisionNumber => value(parseRevisionNumber(n));
const path = (text: string) => escapedRepoPath(value(parseRepoPath(text)));
const from = (n: number): SinceStart => ({ kind: 'version', version: revision(n) });
const lines = (count: number, change: (i: number) => string | undefined = () => undefined) =>
	`${Array.from({ length: count }, (_, i) => change(i + 1) ?? `line ${String(i + 1)}`).join('\n')}\n`;

describe('the changes since routes', () => {
	it('give the files changed since a version and one file’s lines, and a review’s only to the reviewer’s browser', async () => {
		const repo = await emptyRepo();
		await repo.write('src/a.ts', lines(20));
		await repo.commit('first');
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 3 ? 'edit 3' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 3 ? 'edit 3' : i === 15 ? 'edit 15' : undefined))
		);
		value(await client.updateDiff(id));

		const browser = await browserClient(daemon);
		const since = value(await browser.changesSince(id, revision(2), from(1)));
		expect(since).toEqual({
			version: 2,
			from: 1,
			review: null,
			movement: { kind: 'changed' },
			movementWords: 'changed',
			files: [
				{
					path: 'src/a.ts',
					oldPath: null,
					kind: 'author',
					change: 'changed',
					added: 1,
					removed: 1,
					putBack: false,
					inDiff: 'src/a.ts'
				}
			]
		});
		const file = value(await browser.readSinceFile(id, revision(2), from(1), path('src/a.ts')));
		expect(file.tooLarge).toBeNull();
		expect(file.blocks.map((b) => b.kind)).toEqual(['hidden', 'hunk', 'hidden']);
		const hunk = file.blocks.find((b) => b.kind === 'hunk');
		expect(hunk?.kind === 'hunk' ? hunk.lines.filter((l) => l.kind !== 'context') : []).toEqual([
			{
				kind: 'deleted',
				old: 15,
				text: 'line 15',
				noNewlineAtEnd: false,
				unit: { side: 'old', line: 15 }
			},
			{
				kind: 'added',
				new: 15,
				text: 'edit 15',
				noNewlineAtEnd: false,
				unit: { side: 'new', line: 15 }
			}
		]);

		const old = await client.changesSince(id, revision(1), from(1));
		expect(old).toMatchObject({ ok: false, error: { status: 409, reason: 'VersionOutOfDate' } });
		const nothing = await client.changesSince(id, revision(2), from(2));
		expect(nothing).toMatchObject({ ok: false, error: { status: 422, reason: 'NothingSince' } });
		if (!nothing.ok) {
			expect(describeApiError(nothing.error)).toBe(
				"Version 2 is this Delve's current version, so there is nothing to compare it with. Choose an earlier version."
			);
		}
		const unchanged = await client.readSinceFile(id, revision(2), from(1), path('src/b.ts'));
		expect(unchanged).toMatchObject({
			ok: false,
			error: { status: 404, reason: 'FileNotChangedSince' }
		});
		const both = await rawRequest(daemon.port, {
			path: `/api/diffs/${id}/since?version=2&from=1&review=1`,
			headers: { authorization: `Bearer ${daemon.token}` }
		});
		expect(both.status).toBe(400);
		expect(both.body).toContain(
			'give either the version or the review to compare with, and not both'
		);
		const sinceReview: SinceStart = { kind: 'review', review: value(parseReviewNumber(1)) };
		const noReview = await browser.changesSince(id, revision(2), sinceReview);
		expect(noReview).toMatchObject({ ok: false, error: { status: 404, reason: 'ReviewNotFound' } });
		// A finished review is the reviewer's own: nothing but a browser that may
		// read reviews learns whether there is one, as with the Delve's history.
		for (const refused of [
			await client.changesSince(id, revision(2), sinceReview),
			await client.readSinceFile(id, revision(2), sinceReview, path('src/a.ts'))
		]) {
			expect(refused).toMatchObject({
				ok: false,
				error: { status: 403, reason: 'BrowserSessionRequired' }
			});
		}
	});
});
