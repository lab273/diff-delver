import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { NO_EDITS } from '#lib/core/edit-count.tiny.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import type { DraftComment } from '#lib/core/review/draft-comment.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import { DATABASE_FILE } from '../db/index.ts';
import { ReportService } from './index.ts';

const path = (text: string): RepoPath => value(parseRepoPath(text));
const version = (n: number): RevisionNumber => value(parseRevisionNumber(n));
const lines = (count: number, change: (i: number) => string | undefined = () => undefined) =>
	`${Array.from({ length: count }, (_, i) => change(i + 1) ?? `line ${String(i + 1)}`).join('\n')}\n`;

function shown(comments: readonly DraftComment[]) {
	return comments.map((c) => ({ id: c.id, edits: c.edits }));
}

describe('threads of earlier reviews', () => {
	it('follows each to the next version, says whose code changed, and finishes replies and resolutions', async () => {
		const repo = await emptyRepo();
		await repo.write('src/cart.ts', lines(20));
		await repo.write('src/gone.ts', lines(3));
		await repo.commit('first');
		// Every line of the cart is new on the working tree, so both comments are on changes.
		await repo.write(
			'src/cart.ts',
			lines(20, (i) => `cart ${String(i)}`)
		);
		await repo.write(
			'src/gone.ts',
			lines(3, (i) => `gone ${String(i)}`)
		);
		const who = await reviewer();
		const clock = settableClock(at(1_700_000_000_000));
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock,
				ids: sequentialIds(),
				repository: { gitEnv: who.gitEnv }
			})
		);
		try {
			const opened = value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))));
			if (opened.kind !== 'created') throw new Error(opened.kind);
			const id = opened.report.id;
			const on = (file: string, first: number, last = first) => ({
				path: path(file),
				side: 'new' as const,
				first: lineNumberOf(first),
				last: lineNumberOf(last)
			});
			const rewritten = value(
				await service.addDraftComment(id, version(1), on('src/cart.ts', 3), 'Three?')
			);
			const kept = value(
				await service.addDraftComment(id, version(1), on('src/cart.ts', 10, 11), 'Ten and eleven.')
			);
			const lost = value(
				await service.addDraftComment(id, version(1), on('src/gone.ts', 2), 'Gone?')
			);
			value(
				await service.finishReview(id, version(1), {
					comments: shown([rewritten, kept, lost]),
					overall: NO_EDITS
				})
			);
			const first = value(await service.load(id));
			expect(first.threads.map((t) => ({ status: t.status, at: t.at }))).toEqual([
				{ status: 'open', at: on('src/cart.ts', 3) },
				{ status: 'open', at: on('src/cart.ts', 10, 11) },
				{ status: 'open', at: on('src/gone.ts', 2) }
			]);

			// The agent rewrites line 3, puts two lines on top, and deletes the other file.
			await repo.write(
				'src/cart.ts',
				`top\nmore\n${lines(20, (i) => (i === 3 ? 'cart three, fixed' : `cart ${String(i)}`))}`
			);
			await repo.remove('src/gone.ts');
			const updated = value(await service.update(id));
			expect(updated.kind).toBe('updated');
			const second = value(await service.load(id));
			expect(second.revision.number).toBe(2);
			const [changed, open, gone] = second.threads;
			expect(changed).toMatchObject({ status: 'changed', at: on('src/cart.ts', 5) });
			expect(open).toMatchObject({ status: 'open', at: on('src/cart.ts', 12, 13) });
			expect(gone).toMatchObject({ status: 'changed', at: undefined, quoted: ['gone 2'] });
			if (changed === undefined || open === undefined || gone === undefined) return;

			const reply = value(await service.replyToThread(id, version(2), open.id, 'Still wrong.'));
			expect(reply).toMatchObject({
				replyTo: open.id,
				anchor: on('src/cart.ts', 12, 13),
				version: 2
			});
			expect(value(await service.resolveThread(id, version(2), changed.id, true))).toEqual([
				{ thread: changed.id, resolved: true }
			]);
			// Resolving it again leaves one; taking it back leaves none.
			value(await service.resolveThread(id, version(2), gone.id, true));
			expect(value(await service.resolveThread(id, version(2), gone.id, undefined))).toEqual([
				{ thread: changed.id, resolved: true }
			]);
			const preview = value(await service.previewReview(id, version(2)));
			expect(preview.text).toContain(
				[
					'## Still open from earlier reviews',
					'',
					'### src/cart.ts:12-13 (new), from review 1, unchanged',
					'> Ten and eleven.',
					'Reply in this review:',
					'> Still wrong.',
					'',
					'### src/gone.ts:2 (new, version 1), from review 1, its lines are gone',
					'```typescript',
					'gone 2',
					'```',
					'> Gone?',
					'',
					'## Resolved in this review',
					'',
					'### src/cart.ts:5 (new), from review 1, changed since',
					'> Three?'
				].join('\n')
			);
			// The draft changed since the page read it: resolutions are part of it.
			expect(
				(
					await service.finishReview(id, version(2), {
						comments: shown([reply]),
						overall: NO_EDITS
					})
				).ok
			).toBe(false);
			const review = value(
				await service.finishReview(id, version(2), {
					comments: shown([reply]),
					overall: NO_EDITS,
					resolutions: preview.resolutions
				})
			);
			expect(review).toMatchObject({ number: 2, comments: 1 });
			expect(value(service.draftComments(id))).toEqual([]);
			expect(value(service.draftResolutions(id))).toEqual([]);

			const after = value(await service.load(id));
			expect(after.threads.map((t) => [t.status, t.messages.map((m) => m.body)])).toEqual([
				['resolved', ['Three?']],
				['open', ['Ten and eleven.', 'Still wrong.']],
				['changed', ['Gone?']]
			]);

			// Resolved on version 2; then two updates that no page shows, the second
			// rewriting the lines it is on; the draft is finished on version 4.
			value(await service.resolveThread(id, version(2), open.id, true));
			const cart = (change: (i: number) => string | undefined) =>
				`top\nmore\n${lines(20, (i) => change(i) ?? (i === 3 ? 'cart three, fixed' : `cart ${String(i)}`))}`;
			await repo.write(
				'src/cart.ts',
				cart((i) => (i === 18 ? 'cart eighteen' : undefined))
			);
			expect(value(await service.update(id)).kind).toBe('updated');
			await repo.write(
				'src/cart.ts',
				cart((i) => (i === 18 ? 'cart eighteen' : i === 11 ? 'cart eleven' : undefined))
			);
			expect(value(await service.update(id)).kind).toBe('updated');
			// A reply to the thread whose lines are gone, on version 4, counts from there.
			const answer = value(
				await service.replyToThread(id, version(4), gone.id, 'Fine that it went.')
			);
			expect(answer).toMatchObject({ version: 4, replyTo: gone.id });
			const fourth = value(await service.load(id));
			expect(fourth.revision.number).toBe(4);
			expect(fourth.threads.map((t) => [t.status, t.at?.first])).toEqual([
				['resolved', 5],
				['changed', 12],
				['changed', undefined]
			]);
			const last = value(await service.previewReview(id, version(4)));
			expect(last.resolutions).toEqual([{ thread: open.id, resolved: true }]);
			value(
				await service.finishReview(id, version(4), {
					comments: shown([answer]),
					overall: NO_EDITS,
					resolutions: last.resolutions
				})
			);
			const done = value(await service.load(id));
			expect(done.threads.map((t) => t.status)).toEqual(['resolved', 'resolved', 'open']);
		} finally {
			service.close();
		}
	});

	it('takes comments on a file the diff does not change, keeps them in place while it stays so, and follows them once it changes', async () => {
		const repo = await emptyRepo();
		await repo.write('src/cart.ts', lines(4));
		await repo.write('src/money.ts', lines(12));
		await symlink('money.ts', join(repo.dir, 'src/money-link.ts'));
		await repo.commit('first');
		await repo.write(
			'src/cart.ts',
			lines(4, (i) => (i === 2 ? 'cart two' : undefined))
		);
		const who = await reviewer();
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: who.gitEnv }
			})
		);
		try {
			const opened = value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))));
			if (opened.kind !== 'created') throw new Error(opened.kind);
			const id = opened.report.id;
			const on = (file: string, first: number, last = first, side: 'old' | 'new' = 'new') => ({
				path: path(file),
				side,
				first: lineNumberOf(first),
				last: lineNumberOf(last)
			});
			const money = value(
				await service.addDraftComment(id, version(1), on('src/money.ts', 7, 9), 'Rounds down.')
			);
			expect(money).toMatchObject({ fileInDiff: false, anchor: on('src/money.ts', 7, 9) });
			const flag = value(
				await service.addDraftComment(id, version(1), on('src/money.ts', 12), '', 'flag')
			);
			const cart = value(
				await service.addDraftComment(id, version(1), on('src/cart.ts', 4), 'Unchanged line.')
			);
			expect(cart.fileInDiff).toBe(true);
			// Lines past its end, the old side of a file outside the diff, and a symlink are not taken.
			expect(
				await service.addDraftComment(id, version(1), on('src/money.ts', 13), 'Past the end.')
			).toMatchObject({ ok: false, error: { kind: 'InvalidCommentRange' } });
			expect(
				await service.addDraftComment(id, version(1), on('src/money.ts', 1, 1, 'old'), 'Old side.')
			).toMatchObject({ ok: false, error: { kind: 'InvalidCommentRange' } });
			expect(
				await service.addDraftComment(id, version(1), on('src/money-link.ts', 1), 'A link.')
			).toMatchObject({ ok: false, error: { kind: 'InvalidCommentRange' } });

			const finished = value(
				await service.finishReview(id, version(1), {
					comments: shown([money, flag, cart]),
					overall: NO_EDITS
				})
			);
			expect(finished.text).toContain(
				'### src/money.ts:7-9 (new, file not in the diff)\n```typescript\nline 7\nline 8\nline 9\n```'
			);
			expect(finished.text).toContain('- src/money.ts:12 (new, file not in the diff)');
			expect(finished.text).toContain('### src/cart.ts:4 (new)\n');

			// A later version that leaves the file alone keeps its comments where they were.
			await repo.write(
				'src/cart.ts',
				lines(4, (i) => (i === 2 ? 'cart two, again' : undefined))
			);
			expect(value(await service.update(id)).kind).toBe('updated');
			const second = value(await service.load(id));
			expect(second.threads.map((t) => ({ status: t.status, at: t.at }))).toEqual([
				{ status: 'open', at: on('src/money.ts', 7, 9) },
				{ status: 'open', at: on('src/money.ts', 12) },
				{ status: 'open', at: on('src/cart.ts', 4) }
			]);

			// Once a version changes it, they follow their lines, and one whose line is gone is kept;
			// cart.ts, put back as it was, is no longer in the diff.
			await repo.write('src/money.ts', `import x\n\n${lines(11)}`);
			await repo.write('src/cart.ts', lines(4));
			expect(value(await service.update(id)).kind).toBe('updated');
			const third = value(await service.load(id));
			const [moved, gone, cartThread] = third.threads;
			expect(moved).toMatchObject({ status: 'open', at: on('src/money.ts', 9, 11) });
			expect(gone).toMatchObject({ status: 'changed', at: undefined });
			if (moved === undefined || cartThread === undefined) throw new Error('two threads');
			// A reply is on a file of the diff, or not, as its lines are in the version it is written on.
			const intoDiff = value(
				await service.replyToThread(id, version(3), moved.id, 'Now it changed.')
			);
			expect(intoDiff.fileInDiff).toBe(true);
			const outOfDiff = value(
				await service.replyToThread(id, version(3), cartThread.id, 'Put back.')
			);
			expect(outOfDiff).toMatchObject({ fileInDiff: false, anchor: on('src/cart.ts', 4) });
			const preview = value(await service.previewReview(id, version(3)));
			expect(preview.text).toContain('### src/money.ts:9-11 (new), from review 1, unchanged');
			// The flag whose line is gone is still named as on a file the diff did not change then.
			expect(preview.text).toContain(
				'### src/money.ts:12 (new, version 1, file not in the diff), flagged in review 1, its lines are gone'
			);
		} finally {
			service.close();
		}
	});

	it('follows threads left behind once the daemon starts following them', async () => {
		const repo = await emptyRepo();
		await repo.write('src/cart.ts', lines(10));
		await repo.commit('first');
		await repo.write(
			'src/cart.ts',
			lines(10, (i) => `cart ${String(i)}`)
		);
		const who = await reviewer();
		const data = await tempDirectory();
		const service = value(
			await ReportService.open({
				dataDirectory: data,
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: who.gitEnv }
			})
		);
		try {
			const opened = value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))));
			if (opened.kind !== 'created') throw new Error(opened.kind);
			const id = opened.report.id;
			const comment = value(
				await service.addDraftComment(
					id,
					version(1),
					{ path: path('src/cart.ts'), side: 'new', first: lineNumberOf(4), last: lineNumberOf(4) },
					'Four?'
				)
			);
			value(
				await service.finishReview(id, version(1), {
					comments: shown([comment]),
					overall: NO_EDITS
				})
			);
			await repo.write('src/cart.ts', `top\n${lines(10, (i) => `cart ${String(i)}`)}`);
			expect(value(await service.update(id)).kind).toBe('updated');
			// As a daemon stopped before following it, or an earlier diff delver, left it.
			const raw = new DatabaseSync(join(data, DATABASE_FILE));
			const places = () =>
				raw
					.prepare('SELECT first_line AS first FROM thread_places ORDER BY first_line')
					.all()
					.map((r) => r['first']);
			raw.prepare('DELETE FROM thread_places WHERE first_line = 5').run();
			expect(places()).toEqual([4]);
			await service.followAllThreads();
			expect(places()).toEqual([4, 5]);
			raw.close();
			expect(value(await service.load(id)).threads).toMatchObject([
				{ status: 'open', at: { first: 5 } }
			]);
		} finally {
			service.close();
		}
	});
});
