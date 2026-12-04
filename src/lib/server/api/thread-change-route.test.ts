/**
 * A thread's change (DESIGN 6.5) through its route, against a real daemon and
 * a real repository: a finished review's comment whose line the next version
 * rewrote, drawn as it was against what replaced it, only for a browser that
 * may read reviews, and never kept by a cache.
 */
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
import { emptyRepo } from '../../../../tests/support/fixture-repos.ts';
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
			expect(before.change.kind).toBe('changed');
			const drawnBefore = before.change.kind === 'changed' ? before.change.blocks : [];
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
	});
});
