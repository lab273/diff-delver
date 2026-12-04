/**
 * A thread's change (DESIGN 6.5) through its route, against a real daemon and
 * a real repository: a finished review's comment whose line the next version
 * rewrote, drawn as it was against what replaced it, only for a browser that
 * may read reviews, and never kept by a cache.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseReviewNumber, type ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseThreadId } from '#lib/core/thread-id.tiny.ts';
import {
	browserClient,
	browserCookie,
	clientOf,
	rawRequest,
	testDaemon
} from '../../../../tests/support/daemons.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { absolutePath, GitRepo } from '../../../../tests/support/git-repo.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';

const revision = (n: number): RevisionNumber => value(parseRevisionNumber(n));
const reviewNumber = (n: number): ReviewNumber => value(parseReviewNumber(n));
const onA = (first: number) => ({
	path: escapedRepoPath(value(parseRepoPath('src/a.ts'))),
	side: 'new' as const,
	first: lineNumberOf(first),
	last: lineNumberOf(first)
});
const lines = (count: number, change: (i: number) => string | undefined = () => undefined) =>
	`${Array.from({ length: count }, (_, i) => change(i + 1) ?? `line ${String(i + 1)}`).join('\n')}\n`;

describe("a thread's change route", () => {
	it('draws a commented line as it was against what replaced it, only for the reviewer’s browser', async () => {
		const repo = await emptyRepo();
		await repo.write('src/a.ts', lines(20));
		await repo.commit('first');
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 10 ? 'edit 10' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		const browser = await browserClient(daemon);
		const comment = value(
			await browser.addDraftComment(id, {
				kind: 'comment',
				version: revision(1),
				anchor: {
					path: escapedRepoPath(value(parseRepoPath('src/a.ts'))),
					side: 'new',
					first: lineNumberOf(10),
					last: lineNumberOf(10)
				},
				body: 'Is this the right edit?'
			})
		);
		value(
			await browser.finishReview(id, {
				version: revision(1),
				comments: [{ id: comment.id, edits: comment.edits }],
				overall: value(await browser.draftComments(id)).overall.edits
			})
		);
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 10 ? 'edit 10, again' : undefined))
		);
		value(await client.updateDiff(id));

		const frame = value(await browser.loadDiff(id, 'sections', revision(2)));
		const [thread] = frame.threads ?? [];
		expect(thread?.status).toBe('changed');
		if (thread === undefined) throw new Error('no thread');
		const change = value(await browser.readThreadChange(id, revision(2), thread.id));
		expect(change).toEqual({
			from: 1,
			earlier: { path: 'src/a.ts', side: 'new', first: 10, last: 10 },
			change: {
				kind: 'changed',
				blocks: [
					{
						kind: 'lines',
						lines: [
							{ kind: 'context', old: 7, new: 7, text: 'line 7' },
							{ kind: 'context', old: 8, new: 8, text: 'line 8' },
							{ kind: 'context', old: 9, new: 9, text: 'line 9' },
							{ kind: 'deleted', old: 10, text: 'edit 10' },
							{ kind: 'added', new: 10, text: 'edit 10, again' },
							{ kind: 'context', old: 11, new: 11, text: 'line 11' },
							{ kind: 'context', old: 12, new: 12, text: 'line 12' },
							{ kind: 'context', old: 13, new: 13, text: 'line 13' }
						]
					}
				]
			}
		});

		const address = `/api/diffs/${id}/threads/change?version=2&thread=${String(thread.id)}`;
		const read = await rawRequest(daemon.port, {
			path: address,
			headers: { cookie: await browserCookie(daemon) }
		});
		expect(read.status).toBe(200);
		expect(read.headers['cache-control']).toBe('no-store');
		// A thread is the reviewer's own, as their reviews are.
		expect(await client.readThreadChange(id, revision(2), thread.id)).toMatchObject({
			ok: false,
			error: { status: 403, reason: 'BrowserSessionRequired' }
		});
		expect(
			await browser.readThreadChange(id, revision(2), value(parseThreadId(thread.id + 1)))
		).toMatchObject({ ok: false, error: { status: 404, reason: 'ThreadNotFound' } });
		expect(await browser.readThreadChange(id, revision(3), thread.id)).toMatchObject({
			ok: false,
			error: { status: 409, reason: 'VersionNotFound' }
		});
	});

	it('draws the change as of a finished review from what was said by then, never from later', async () => {
		const repo = await emptyRepo();
		await repo.write('src/a.ts', lines(20));
		await repo.commit('first');
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 10 ? 'edit 10' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		const browser = await browserClient(daemon);
		/** Finishes the draft on version `at`, with a comment of `words` on line 1 added first, if any. */
		const finish = async (at: number, words?: string): Promise<void> => {
			if (words !== undefined) {
				value(
					await browser.addDraftComment(id, {
						kind: 'comment',
						version: revision(at),
						anchor: onA(1),
						body: words
					})
				);
			}
			const draft = value(await browser.draftComments(id));
			value(
				await browser.finishReview(id, {
					version: revision(at),
					comments: draft.comments.map((c) => ({ id: c.id, edits: c.edits })),
					overall: draft.overall.edits
				})
			);
		};
		value(
			await browser.addDraftComment(id, {
				kind: 'comment',
				version: revision(1),
				anchor: onA(10),
				body: 'Is this the right edit?'
			})
		);
		await finish(1);
		// Version 2 rewrites the line; review 2 says nothing on the thread.
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 10 ? 'edit 10, again' : undefined))
		);
		value(await client.updateDiff(id));
		await finish(2, 'Another thing.');
		// Version 3 rewrites it again, and review 3 replies to the thread there.
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 10 ? 'edit 10, third' : undefined))
		);
		value(await client.updateDiff(id));
		const now = value(await browser.loadDiff(id, 'sections', revision(3)));
		const thread = (now.threads ?? []).find((t) => t.messages.length === 1 && t.at?.first === 10);
		if (thread === undefined) throw new Error('no thread');
		value(
			await browser.changeThread(id, {
				action: 'reply',
				version: revision(3),
				thread: thread.id,
				body: 'Still unsure.'
			})
		);
		await finish(3);

		// As of review 2, the thread had only review 1's comment, on version 1.
		const then = value(await browser.loadDiff(id, 'sections', revision(2), reviewNumber(2)));
		expect(then.threads?.find((t) => t.id === thread.id)?.status).toBe('changed');
		const change = value(
			await browser.readThreadChange(id, revision(2), thread.id, reviewNumber(2))
		);
		expect(change.from).toBe(1);
		const drawn = change.change.kind === 'changed' ? change.change.blocks : [];
		expect(drawn.flatMap((b) => (b.kind === 'lines' ? b.lines : []))).toEqual(
			expect.arrayContaining([
				{ kind: 'deleted', old: 10, text: 'edit 10' },
				{ kind: 'added', new: 10, text: 'edit 10, again' }
			])
		);
		// Without the review, it was last spoken to in version 3, after the one asked for.
		expect(value(await browser.readThreadChange(id, revision(2), thread.id))).toEqual({
			from: 3,
			earlier: null,
			change: { kind: 'later' }
		});
	});

	it('says when its lines were already gone where it was last spoken to', async () => {
		const repo = await emptyRepo();
		await repo.write('src/a.ts', lines(20));
		await repo.write('src/b.ts', lines(2));
		await repo.commit('first');
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 10 ? 'edit 10' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		const browser = await browserClient(daemon);
		const comment = value(
			await browser.addDraftComment(id, {
				kind: 'comment',
				version: revision(1),
				anchor: onA(10),
				body: 'Is this the right edit?'
			})
		);
		value(
			await browser.finishReview(id, {
				version: revision(1),
				comments: [{ id: comment.id, edits: comment.edits }],
				overall: value(await browser.draftComments(id)).overall.edits
			})
		);
		// Version 2 deletes the file; review 2 replies to the thread there.
		await repo.remove('src/a.ts');
		value(await client.updateDiff(id));
		const frame = value(await browser.loadDiff(id, 'sections', revision(2)));
		const [thread] = frame.threads ?? [];
		if (thread === undefined) throw new Error('no thread');
		expect(thread.at).toBeNull();
		const replied = value(
			await browser.changeThread(id, {
				action: 'reply',
				version: revision(2),
				thread: thread.id,
				body: 'Gone now.'
			})
		);
		if (replied.comment === null) throw new Error('no reply');
		value(
			await browser.finishReview(id, {
				version: revision(2),
				comments: [{ id: replied.comment.id, edits: replied.comment.edits }],
				overall: value(await browser.draftComments(id)).overall.edits
			})
		);
		expect(value(await browser.readThreadChange(id, revision(2), thread.id))).toEqual({
			from: 2,
			earlier: null,
			change: { kind: 'gone' }
		});
	});

	describe('on lines the change removes', () => {
		const removing = (keep: readonly number[]) => (i: number) =>
			i >= 9 && i <= 11 && !keep.includes(i) ? null : undefined;
		/** `count` lines, each `line N`, or what `change` gives it, or left out where it gives null. */
		const without = (count: number, change: (i: number) => string | null | undefined) =>
			`${Array.from({ length: count }, (_, at) => {
				const replaced = change(at + 1);
				return replaced === null ? [] : [replaced ?? `line ${String(at + 1)}`];
			})
				.flat()
				.join('\n')}\n`;
		const onBefore = {
			path: escapedRepoPath(value(parseRepoPath('src/a.ts'))),
			side: 'old' as const,
			first: lineNumberOf(9),
			last: lineNumberOf(11)
		};

		it('draws them against what this version has in their place, as of a review too', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			await repo.write('src/a.ts', without(20, removing([])));
			const daemon = await testDaemon();
			const client = clientOf(daemon);
			const started = value(await client.start({ directory: repo.dir }));
			if (started.kind !== 'opened') throw new Error(started.kind);
			const id = started.diff.id;
			const browser = await browserClient(daemon);
			const finish = async (
				at: number,
				body: string,
				anchor: typeof onBefore | ReturnType<typeof onA> = onBefore
			): Promise<void> => {
				value(
					await browser.addDraftComment(id, {
						kind: 'comment',
						version: revision(at),
						anchor,
						body
					})
				);
				const draft = value(await browser.draftComments(id));
				value(
					await browser.finishReview(id, {
						version: revision(at),
						comments: draft.comments.map((c) => ({ id: c.id, edits: c.edits })),
						overall: draft.overall.edits
					})
				);
			};
			await finish(1, 'Why remove these?');
			// Version 2 keeps line 10 and still removes lines 9 and 11.
			await repo.write('src/a.ts', without(20, removing([10])));
			value(await client.updateDiff(id));
			const frame = value(await browser.loadDiff(id, 'sections', revision(2)));
			const thread = (frame.threads ?? []).find((t) => t.at?.side === 'old');
			if (thread === undefined) throw new Error('no thread');
			expect(thread.status).toBe('changed');
			const partly = {
				from: 1,
				earlier: { path: 'src/a.ts', side: 'old', first: 9, last: 11 },
				change: {
					kind: 'now',
					lines: { kept: 1, changed: 0, removed: 2 },
					blocks: [
						{
							kind: 'lines',
							lines: [
								{ kind: 'context', old: 6, new: 6, text: 'line 6' },
								{ kind: 'context', old: 7, new: 7, text: 'line 7' },
								{ kind: 'context', old: 8, new: 8, text: 'line 8' },
								{ kind: 'deleted', old: 9, text: 'line 9' },
								{ kind: 'context', old: 10, new: 9, text: 'line 10' },
								{ kind: 'deleted', old: 11, text: 'line 11' },
								{ kind: 'context', old: 12, new: 10, text: 'line 12' },
								{ kind: 'context', old: 13, new: 11, text: 'line 13' },
								{ kind: 'context', old: 14, new: 12, text: 'line 14' }
							]
						}
					]
				}
			};
			expect(value(await browser.readThreadChange(id, revision(2), thread.id))).toEqual(partly);
			await finish(2, 'Another thing.', onA(1));
			// Version 3 puts every line back.
			await repo.write('src/a.ts', `${lines(20)}extra\n`);
			value(await client.updateDiff(id));
			expect(value(await browser.readThreadChange(id, revision(3), thread.id))).toEqual({
				from: 1,
				earlier: { path: 'src/a.ts', side: 'old', first: 9, last: 11 },
				change: { kind: 'kept' }
			});
			// As of review 2, as version 2 had it.
			expect(
				value(await browser.readThreadChange(id, revision(2), thread.id, reviewNumber(2)))
			).toEqual(partly);
		});

		it('draws them before the change when main changed under lines still removed, else against now', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			await repo.git('checkout', '--quiet', '-b', 'feature');
			await repo.write('src/a.ts', without(20, removing([])));
			await repo.commit('Remove 9 to 11');
			const daemon = await testDaemon();
			const client = clientOf(daemon);
			const opened = value(await client.open({ directory: repo.dir, source: 'main...feature' }));
			if (opened.kind !== 'opened') throw new Error(opened.kind);
			const id = opened.diff.id;
			const browser = await browserClient(daemon);
			const comment = value(
				await browser.addDraftComment(id, {
					kind: 'comment',
					version: revision(1),
					anchor: onBefore,
					body: 'Why remove these?'
				})
			);
			value(
				await browser.finishReview(id, {
					version: revision(1),
					comments: [{ id: comment.id, edits: comment.edits }],
					overall: value(await browser.draftComments(id)).overall.edits
				})
			);
			// Main rewrites line 10, and the branch, made again on it, still removes 9 to 11.
			await repo.git('checkout', '--quiet', 'main');
			await repo.write(
				'src/a.ts',
				lines(20, (i) => (i === 10 ? 'line 10, on main' : undefined))
			);
			await repo.commit('Upstream');
			// Rebased as a person resolving the conflict would: the branch made again on main.
			await repo.git('checkout', '--quiet', '-B', 'feature', 'main');
			await repo.write('src/a.ts', without(20, removing([])));
			await repo.commit('Remove 9 to 11');
			value(await client.updateDiff(id));
			const frame = value(await browser.loadDiff(id, 'sections', revision(2)));
			const thread = (frame.threads ?? []).find((t) => t.at?.side === 'old');
			if (thread === undefined) throw new Error('no thread');
			expect(thread.status).toBe('changed');
			const before = value(await browser.readThreadChange(id, revision(2), thread.id));
			expect(before.change).toMatchObject({ kind: 'before', why: 'still-removed' });
			const drawnBefore = before.change.kind === 'before' ? before.change.blocks : [];
			expect(drawnBefore.flatMap((b) => (b.kind === 'lines' ? b.lines : []))).toEqual(
				expect.arrayContaining([
					{ kind: 'deleted', old: 10, text: 'line 10' },
					{ kind: 'added', new: 10, text: 'line 10, on main' }
				])
			);
			// The branch then keeps main's line 10: against what stands there now, which git
			// draws as the three earlier lines replaced by main's one.
			await repo.write(
				'src/a.ts',
				without(20, (i) => (i === 10 ? 'line 10, on main' : removing([])(i)))
			);
			await repo.commit('Keep 10');
			value(await client.updateDiff(id));
			const now = value(await browser.readThreadChange(id, revision(3), thread.id));
			expect(now.change).toMatchObject({
				kind: 'now',
				lines: { kept: 0, changed: 3, removed: 0 }
			});
			const drawnNow = now.change.kind === 'now' ? now.change.blocks : [];
			expect(drawnNow.flatMap((b) => (b.kind === 'lines' ? b.lines : []))).toEqual(
				expect.arrayContaining([
					{ kind: 'deleted', old: 10, text: 'line 10' },
					{ kind: 'added', new: 9, text: 'line 10, on main' }
				])
			);
		});

		/** The anchor of old lines `first` to `last` of `file`. */
		const onOld = (first: number, last: number, file = 'src/a.ts') => ({
			path: escapedRepoPath(value(parseRepoPath(file))),
			side: 'old' as const,
			first: lineNumberOf(first),
			last: lineNumberOf(last)
		});
		/**
		 * A Delve whose version 1 is opened from `repo` (its uncommitted
		 * changes, or `source`), with review 1 finished on a comment on each of
		 * `anchors`; its daemon, browser and threads, in the order of `anchors`.
		 */
		async function reviewed(
			repo: Awaited<ReturnType<typeof emptyRepo>>,
			anchors: readonly ReturnType<typeof onOld>[],
			options: { readonly source?: string; readonly log?: string[] } = {}
		) {
			const dataDirectory = await tempDirectory();
			const { log } = options;
			const daemon = await testDaemon({
				dataDirectory,
				...(log === undefined ? {} : { log: (...parts) => log.push(parts.map(String).join(' ')) })
			});
			const client = clientOf(daemon);
			const opened =
				options.source === undefined
					? value(await client.start({ directory: repo.dir }))
					: value(await client.open({ directory: repo.dir, source: options.source }));
			if (opened.kind !== 'opened') throw new Error(opened.kind);
			const id = opened.diff.id;
			const browser = await browserClient(daemon);
			for (const [i, anchor] of anchors.entries()) {
				value(
					await browser.addDraftComment(id, {
						kind: 'comment',
						version: revision(1),
						anchor,
						body: `Why remove these? (${String(i + 1)})`
					})
				);
			}
			const draft = value(await browser.draftComments(id));
			value(
				await browser.finishReview(id, {
					version: revision(1),
					comments: draft.comments.map((c) => ({ id: c.id, edits: c.edits })),
					overall: draft.overall.edits
				})
			);
			const threads = async (at: number) => {
				const frame = value(await browser.loadDiff(id, 'sections', revision(at)));
				return anchors.map((_, i) => {
					const thread = (frame.threads ?? []).find((t) =>
						t.messages.some((m) => m.body === `Why remove these? (${String(i + 1)})`)
					);
					if (thread === undefined) throw new Error('no thread');
					return thread.id;
				});
			};
			const update = async (): Promise<void> => {
				value(await client.updateDiff(id));
			};
			const change = async (at: number, thread: number) =>
				value(await browser.readThreadChange(id, revision(at), value(parseThreadId(thread))));
			/** Lets version 1's saved snapshot go, its trees' objects staying in the store. */
			const letGoOfVersion1 = async (): Promise<void> => {
				const stores = join(dataDirectory, 'stores');
				const [store] = await readdir(stores);
				if (store === undefined) throw new Error('no store');
				const storeGit = GitRepo.open(absolutePath(join(stores, store)));
				const refs = await storeGit.git(
					'for-each-ref',
					'--format=%(refname)',
					'refs/diff-delver/snapshots/'
				);
				// Snapshot ids count up, so version 1's is the first.
				const [first] = refs
					.split('\n')
					.filter((ref) => ref !== '')
					.sort();
				if (first === undefined) throw new Error('no snapshot');
				await storeGit.git('update-ref', '-d', first);
			};
			return { update, threads, change, letGoOfVersion1 };
		}

		it('follows its file renamed in the version shown', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			await repo.write('src/a.ts', without(20, removing([])));
			const delve = await reviewed(repo, [onOld(9, 11)]);
			// Version 2 moves the file to b.ts and keeps line 10 there.
			await repo.remove('src/a.ts');
			await repo.write('src/b.ts', without(20, removing([10])));
			await delve.update();
			const [thread] = await delve.threads(2);
			if (thread === undefined) throw new Error('no thread');
			const change = await delve.change(2, thread);
			expect(change.change).toMatchObject({
				kind: 'now',
				lines: { kept: 1, changed: 0, removed: 2 }
			});
		});

		it('follows its file renamed and edited on main to the head shown', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			await repo.git('checkout', '--quiet', '-b', 'feature');
			await repo.write('src/a.ts', without(20, removing([])));
			await repo.commit('Remove 9 to 11');
			const delve = await reviewed(repo, [onOld(9, 11)], { source: 'main...feature' });
			// Main moves the file to c.ts and rewrites its first line; the branch, made
			// again on main, then keeps line 10.
			await repo.git('checkout', '--quiet', 'main');
			await repo.remove('src/a.ts');
			await repo.write(
				'src/c.ts',
				lines(20, (i) => (i === 1 ? 'line 1, on main' : undefined))
			);
			await repo.commit('Move a to c');
			await repo.git('checkout', '--quiet', '-B', 'feature', 'main');
			await repo.write(
				'src/c.ts',
				without(20, (i) => (i === 1 ? 'line 1, on main' : removing([10])(i)))
			);
			await repo.commit('Remove 9 and 11');
			await delve.update();
			const [thread] = await delve.threads(2);
			if (thread === undefined) throw new Error('no thread');
			const change = await delve.change(2, thread);
			expect(change.change).toMatchObject({
				kind: 'now',
				lines: { kept: 1, changed: 0, removed: 2 }
			});
			const drawn = change.change.kind === 'now' ? change.change.blocks : [];
			expect(drawn.flatMap((b) => (b.kind === 'lines' ? b.lines : []))).toEqual(
				expect.arrayContaining([
					{ kind: 'deleted', old: 9, text: 'line 9' },
					{ kind: 'context', old: 10, new: 9, text: 'line 10' },
					{ kind: 'deleted', old: 11, text: 'line 11' }
				])
			);
		});

		it('draws them as still removed when the version shown deletes the file, without reading the earlier version', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			await repo.write('src/a.ts', without(20, removing([])));
			const log: string[] = [];
			const delve = await reviewed(repo, [onOld(9, 11)], { log });
			await repo.remove('src/a.ts');
			await delve.update();
			const [thread] = await delve.threads(2);
			if (thread === undefined) throw new Error('no thread');
			// The bases are the same, so version 1's diff is never needed.
			await delve.letGoOfVersion1();
			expect((await delve.change(2, thread)).change).toMatchObject({
				kind: 'now',
				lines: { kept: 0, changed: 0, removed: 3 }
			});
			expect(log.filter((line) => line.includes('could not read version'))).toEqual([]);
		});

		it('says the version no longer removes them when a deleted file is back', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.write('src/b.ts', lines(2));
			await repo.commit('first');
			await repo.remove('src/a.ts');
			const delve = await reviewed(repo, [onOld(9, 11)]);
			await repo.write('src/a.ts', lines(20));
			await repo.write('src/b.ts', lines(3));
			await delve.update();
			const [thread] = await delve.threads(2);
			if (thread === undefined) throw new Error('no thread');
			expect((await delve.change(2, thread)).change).toEqual({ kind: 'kept' });
		});

		it('draws lines at the very start and end of the file', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			const edges = (keep: readonly number[]) => (i: number) =>
				(i <= 2 || i >= 19) && !keep.includes(i) ? null : undefined;
			await repo.write('src/a.ts', without(20, edges([])));
			const delve = await reviewed(repo, [onOld(1, 2), onOld(19, 20)]);
			// Version 2 keeps lines 1 and 20.
			await repo.write('src/a.ts', without(20, edges([1, 20])));
			await delve.update();
			const [start, end] = await delve.threads(2);
			if (start === undefined || end === undefined) throw new Error('no threads');
			const first = await delve.change(2, start);
			expect(first.change).toMatchObject({
				kind: 'now',
				lines: { kept: 1, changed: 0, removed: 1 }
			});
			const drawnFirst = first.change.kind === 'now' ? first.change.blocks : [];
			expect(drawnFirst.flatMap((b) => (b.kind === 'lines' ? b.lines : []))).toEqual([
				{ kind: 'context', old: 1, new: 1, text: 'line 1' },
				{ kind: 'deleted', old: 2, text: 'line 2' },
				{ kind: 'context', old: 3, new: 2, text: 'line 3' },
				{ kind: 'context', old: 4, new: 3, text: 'line 4' },
				{ kind: 'context', old: 5, new: 4, text: 'line 5' }
			]);
			const last = await delve.change(2, end);
			expect(last.change).toMatchObject({
				kind: 'now',
				lines: { kept: 1, changed: 0, removed: 1 }
			});
			const drawnLast = last.change.kind === 'now' ? last.change.blocks : [];
			expect(drawnLast.flatMap((b) => (b.kind === 'lines' ? b.lines : []))).toEqual([
				{ kind: 'context', old: 16, new: 15, text: 'line 16' },
				{ kind: 'context', old: 17, new: 16, text: 'line 17' },
				{ kind: 'context', old: 18, new: 17, text: 'line 18' },
				{ kind: 'deleted', old: 19, text: 'line 19' },
				{ kind: 'context', old: 20, new: 18, text: 'line 20' }
			]);
		});

		it('claims nothing about removing them when the earlier version cannot be read, and logs it', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			await repo.git('checkout', '--quiet', '-b', 'feature');
			await repo.write('src/a.ts', without(20, removing([])));
			await repo.commit('Remove 9 to 11');
			const log: string[] = [];
			const delve = await reviewed(repo, [onOld(9, 11)], { source: 'main...feature', log });
			await repo.git('checkout', '--quiet', 'main');
			await repo.write(
				'src/a.ts',
				lines(20, (i) => (i === 10 ? 'line 10, on main' : undefined))
			);
			await repo.commit('Upstream');
			await repo.git('checkout', '--quiet', '-B', 'feature', 'main');
			await repo.write('src/a.ts', without(20, removing([])));
			await repo.commit('Remove 9 to 11');
			await delve.update();
			const [thread] = await delve.threads(2);
			if (thread === undefined) throw new Error('no thread');
			await delve.letGoOfVersion1();
			const change = await delve.change(2, thread);
			expect(change.change).toMatchObject({ kind: 'before', why: 'unconfirmed' });
			expect(
				log.filter((line) => line.includes('still removes the lines of a thread'))
			).toHaveLength(1);
		});

		it('says the main branch removed them', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.write('src/b.ts', lines(2));
			await repo.commit('first');
			await repo.git('checkout', '--quiet', '-b', 'feature');
			await repo.write('src/a.ts', without(20, removing([])));
			await repo.commit('Remove 9 to 11');
			const delve = await reviewed(repo, [onOld(9, 11)], { source: 'main...feature' });
			// Main removes them itself; the branch, made again on main, changes only b.ts.
			await repo.git('checkout', '--quiet', 'main');
			await repo.write('src/a.ts', without(20, removing([])));
			await repo.commit('Remove 9 to 11 on main');
			await repo.git('checkout', '--quiet', '-B', 'feature', 'main');
			await repo.write('src/b.ts', lines(3));
			await repo.commit('Grow b');
			await delve.update();
			const [thread] = await delve.threads(2);
			if (thread === undefined) throw new Error('no thread');
			const change = await delve.change(2, thread);
			expect(change.change).toMatchObject({ kind: 'before', why: 'removed-on-main' });
			const drawn = change.change.kind === 'before' ? change.change.blocks : [];
			expect(drawn.flatMap((b) => (b.kind === 'lines' ? b.lines : []))).toEqual(
				expect.arrayContaining([{ kind: 'deleted', old: 10, text: 'line 10' }])
			);
		});

		it('draws them as still removed when a later version removes them again', async () => {
			const repo = await emptyRepo();
			await repo.write('src/a.ts', lines(20));
			await repo.commit('first');
			await repo.write('src/a.ts', without(20, removing([])));
			const delve = await reviewed(repo, [onOld(9, 11)]);
			// Version 2 keeps them all; version 3 removes them again.
			await repo.write('src/a.ts', `${lines(20)}extra\n`);
			await delve.update();
			const [thread] = await delve.threads(2);
			if (thread === undefined) throw new Error('no thread');
			expect((await delve.change(2, thread)).change).toEqual({ kind: 'kept' });
			await repo.write('src/a.ts', without(20, removing([])));
			await delve.update();
			expect((await delve.change(3, thread)).change).toMatchObject({
				kind: 'now',
				lines: { kept: 0, changed: 0, removed: 3 }
			});
		});
	});
});
