/**
 * The changes since a review (DESIGN 6.5) through the real service, with real
 * repositories: new commits, rebases with and without conflicts, a file put
 * back as it was, a rename, two updates since the review, an image and a
 * binary file, before and after a rebase, and shown apart, and a pull request pushed to and
 * force-pushed on the stand-in GitHub.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { settableClock } from '#lib/core/clock.ts';
import { describeComparisonTooLarge } from '#lib/core/diff/diff-too-large.ts';
import { NO_EDITS } from '#lib/core/edit-count.tiny.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import type { SinceBlock } from '#lib/core/since/since-lines.ts';
import type { UnitSet } from '#lib/core/diff/unit-set.ts';
import { parseSourceSpec } from '#lib/core/sources/source-spec.ts';
import { tempDirectory, emptyRepo } from '../../../../tests/support/fixture-repos.ts';
import { absolutePath, GitRepo } from '../../../../tests/support/git-repo.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import {
	startGitHubStandIn,
	type GitHubStandIn
} from '../../../../tests/support/github-stand-in.ts';
import {
	buildShopUpstream,
	cloneShop,
	DISCOUNT_PULL,
	serveShop,
	SHOP_NAME,
	SHOP_OWNER
} from '../../../../tests/support/pull-request-fixture.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import { BADGE_AFTER, BADGE_BEFORE, STAMP } from '../../../../tests/support/image-fixtures.ts';
import { runGit } from '../git/run-git.ts';
import { ReportService, type ChangesSince, type OpenOutcome } from './index.ts';

const version = (n: number): RevisionNumber => value(parseRevisionNumber(n));
const path = (text: string): RepoPath => value(parseRepoPath(text));
const sinceVersion = (n: number): SinceStart => ({ kind: 'version', version: version(n) });
const lines = (count: number, change: (i: number) => string | undefined = () => undefined) =>
	`${Array.from({ length: count }, (_, i) => change(i + 1) ?? `line ${String(i + 1)}`).join('\n')}\n`;

function created(outcome: OpenOutcome): ReportId {
	if (outcome.kind !== 'created') throw new Error(`expected a new report, got ${outcome.kind}`);
	return outcome.report.id;
}

async function serviceFor(data: AbsolutePath, mostDiffBytes?: ByteSize): Promise<ReportService> {
	const who = await reviewer();
	return value(
		await ReportService.open({
			dataDirectory: data,
			clock: settableClock(at(1_700_000_000_000)),
			ids: sequentialIds(),
			repository: { gitEnv: who.gitEnv },
			...(mostDiffBytes === undefined ? {} : { mostDiffBytes })
		})
	);
}

/** Each file of the changes since as [path, kind, put back]. */
function filesOf(since: ChangesSince): readonly (readonly [string, string, boolean])[] {
	return since.files.map((f) => [f.change.path, f.kind, f.putBack] as const);
}

/** The changed lines of some blocks, each as [kind, text, the current change it is]. */
function changed(blocks: readonly SinceBlock[]): readonly unknown[] {
	return blocks.flatMap((b) =>
		b.kind === 'hunk'
			? b.lines.flatMap((l) =>
					l.kind === 'context'
						? []
						: [
								[
									l.kind,
									l.line.text,
									l.unit === undefined ? null : `${l.unit.side} ${String(l.unit.line)}`
								]
							]
				)
			: []
	);
}

/** A repository with `a.ts` of 30 lines on main, and a branch `feature` that changes line 20. */
async function branched(
	data?: AbsolutePath
): Promise<{ repo: GitRepo; service: ReportService; id: ReportId }> {
	const repo = await emptyRepo();
	await repo.write('a.ts', lines(30));
	await repo.write('b.ts', lines(10));
	await repo.write('other.ts', lines(5));
	await repo.commit('first');
	await repo.git('checkout', '--quiet', '-b', 'feature');
	await repo.write(
		'a.ts',
		lines(30, (i) => (i === 20 ? 'author 20' : undefined))
	);
	await repo.commit('My change');
	const service = await serviceFor(data ?? (await tempDirectory()));
	const id = created(value(await service.open(repo.dir, value(parseSourceSpec('main...feature')))));
	return { repo, service, id };
}

/** Commits on main, then puts the branch back. */
async function onMain(repo: GitRepo, write: () => Promise<void>): Promise<void> {
	await repo.git('checkout', '--quiet', 'main');
	await write();
	await repo.commit('Upstream');
	await repo.git('checkout', '--quiet', 'feature');
}

describe('the changes since a review', () => {
	it('shows only what new commits changed, each changed line tied to its current change', async () => {
		const { repo, service, id } = await branched();
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : i === 25 ? 'author 25' : undefined))
		);
		await repo.write('c.ts', lines(2));
		await repo.commit('More');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since).toMatchObject({
			version: 2,
			from: 1,
			review: undefined,
			movement: { kind: 'new-commits', baseMoved: false },
			base: 'main',
			movementWords: 'new commits'
		});
		expect(filesOf(since)).toEqual([
			['a.ts', 'author', false],
			['c.ts', 'author', false]
		]);
		const a = value(await service.readSinceFile(id, version(2), sinceVersion(1), path('a.ts')));
		expect(changed(a.blocks)).toEqual([
			['deleted', 'line 25', 'old 25'],
			['added', 'author 25', 'new 25']
		]);
		expect(a.blocks.map((b) => b.kind)).toEqual(['hidden', 'hunk', 'hidden']);
		service.close();
	});

	it('leaves out what a rebase brought in other files, and says it was rebased', async () => {
		const { repo, service, id } = await branched();
		await onMain(repo, () =>
			repo.write(
				'other.ts',
				lines(5, (i) => (i === 1 ? 'upstream' : undefined))
			)
		);
		await repo.git('rebase', '--quiet', 'main');
		await repo.write(
			'b.ts',
			lines(10, (i) => (i === 3 ? 'author 3' : undefined))
		);
		await repo.commit('Then this');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movement).toEqual({ kind: 'rebased' });
		expect(since.movementWords).toBe('rebased onto main, then changed');
		expect(filesOf(since)).toEqual([['b.ts', 'author', false]]);
		service.close();
	});

	it('lists apart a file the rebase changed away from the author’s lines', async () => {
		const { repo, service, id } = await branched();
		await onMain(repo, () =>
			repo.write(
				'a.ts',
				lines(30, (i) => (i === 2 ? 'upstream 2' : undefined))
			)
		);
		await repo.git('rebase', '--quiet', 'main');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movementWords).toBe('rebased onto main');
		expect(filesOf(since)).toEqual([['a.ts', 'base-only', false]]);
		const a = value(await service.readSinceFile(id, version(2), sinceVersion(1), path('a.ts')));
		// Head to head: the base's line, which is no change of the current version.
		expect(changed(a.blocks)).toEqual([
			['deleted', 'line 2', null],
			['added', 'upstream 2', null]
		]);
		service.close();
	});

	it('says a comparison too large to read is too large to show, not to choose a smaller part', async () => {
		const data = await tempDirectory();
		const { repo, service, id } = await branched(data);
		// The rebase rewrites the start of a.ts, which head to head is far past 2 KiB.
		await onMain(repo, () =>
			repo.write(
				'a.ts',
				lines(30, (i) => (i < 15 ? `upstream ${String(i)} ${'x'.repeat(200)}` : undefined))
			)
		);
		await repo.git('rebase', '--quiet', 'main');
		value(await service.update(id));
		service.close();

		const limit = value(parseByteSize(2048));
		const small = await serviceFor(data, limit);
		const since = await small.changesSince(id, version(2), sinceVersion(1));
		expect(since.ok ? since.value : since.error).toEqual({
			kind: 'ComparisonTooLarge',
			comparing: 'since',
			limit
		});
		expect(
			describeComparisonTooLarge({ kind: 'ComparisonTooLarge', comparing: 'since', limit })
		).toContain('Show the whole diff');
		small.close();
	});

	it('compares head to head a file whose rebase conflicted, with the author’s resolution', async () => {
		const { repo, service, id } = await branched();
		await onMain(repo, () =>
			repo.write(
				'a.ts',
				lines(30, (i) => (i === 20 ? 'upstream 20' : undefined))
			)
		);
		await expect(repo.git('rebase', '--quiet', 'main')).rejects.toThrow();
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'both 20' : undefined))
		);
		await repo.git('add', 'a.ts');
		await repo.git('-c', 'core.editor=true', 'rebase', '--continue');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(filesOf(since)).toEqual([['a.ts', 'conflicted', false]]);
		const a = value(await service.readSinceFile(id, version(2), sinceVersion(1), path('a.ts')));
		expect(changed(a.blocks)).toEqual([
			['deleted', 'author 20', null],
			['added', 'both 20', 'new 20']
		]);
		service.close();
	});

	it('lists a file put back as it was, with nothing to tick, and follows a rename', async () => {
		const { repo, service, id } = await branched();
		await repo.git('checkout', '--quiet', 'main', '--', 'a.ts');
		await repo.move('b.ts', 'renamed.ts');
		await repo.write(
			'renamed.ts',
			lines(10, (i) => (i === 9 ? 'author 9' : undefined))
		);
		await repo.commit('Put back and rename');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(filesOf(since)).toEqual([
			['a.ts', 'author', true],
			['renamed.ts', 'author', false]
		]);
		const [a, renamed] = since.files;
		expect(a?.inDiff).toBeUndefined();
		expect(renamed?.change.old?.path).toBe('b.ts');
		expect(renamed?.words).toBe('changed, renamed from b.ts');
		const put = value(await service.readSinceFile(id, version(2), sinceVersion(1), path('a.ts')));
		expect(changed(put.blocks)).toEqual([
			['deleted', 'author 20', null],
			['added', 'line 20', null]
		]);
		const moved = value(
			await service.readSinceFile(id, version(2), sinceVersion(1), path('renamed.ts'))
		);
		expect(changed(moved.blocks)).toEqual([
			['deleted', 'line 9', 'old 9'],
			['added', 'author 9', 'new 9']
		]);
		service.close();
	});

	it('starts from a review finished with nothing in it, as from any other', async () => {
		const { repo, service, id } = await branched();
		value(await service.finishReview(id, version(1), { comments: [], overall: NO_EDITS }));
		await repo.write(
			'b.ts',
			lines(10, (i) => (i === 1 ? 'author 1' : undefined))
		);
		await repo.commit('And this');
		value(await service.update(id));

		const review = { kind: 'review', review: value(parseReviewNumber(1)) } as const;
		const since = value(await service.changesSince(id, version(2), review));
		expect(since).toMatchObject({ version: 2, from: 1, review: 1 });
		expect(filesOf(since)).toEqual([['b.ts', 'author', false]]);
		service.close();
	});

	it('starts from a finished review’s version, across two updates, and says when there is nothing since', async () => {
		const { repo, service, id } = await branched();
		const comment = value(
			await service.addDraftComment(
				id,
				version(1),
				{ path: path('a.ts'), side: 'new', first: lineNumberOf(20), last: lineNumberOf(20) },
				'Why 20?'
			)
		);
		value(
			await service.finishReview(id, version(1), {
				comments: [{ id: comment.id, edits: comment.edits }],
				overall: NO_EDITS
			})
		);
		const review = { kind: 'review', review: value(parseReviewNumber(1)) } as const;
		expect(await service.changesSince(id, version(1), review)).toMatchObject({
			ok: false,
			error: { kind: 'NothingSince', from: 1, review: 1 }
		});

		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'fixed 20' : undefined))
		);
		await repo.commit('Fix');
		value(await service.update(id));
		await repo.write(
			'b.ts',
			lines(10, (i) => (i === 1 ? 'author 1' : undefined))
		);
		await repo.commit('And this');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(3), review));
		expect(since).toMatchObject({ version: 3, from: 1, review: 1 });
		expect(filesOf(since)).toEqual([
			['a.ts', 'author', false],
			['b.ts', 'author', false]
		]);
		const a = value(await service.readSinceFile(id, version(3), review, path('a.ts')));
		expect(changed(a.blocks)).toEqual([
			['deleted', 'author 20', null],
			['added', 'fixed 20', 'new 20']
		]);
		// From the version between, only the second update's change.
		const fromTwo = value(await service.changesSince(id, version(3), sinceVersion(2)));
		expect(filesOf(fromTwo)).toEqual([['b.ts', 'author', false]]);

		expect(await service.changesSince(id, version(2), review)).toMatchObject({
			ok: false,
			error: { kind: 'VersionOutOfDate', seen: 2, current: 3 }
		});
		expect(await service.changesSince(id, version(3), sinceVersion(4))).toMatchObject({
			ok: false,
			error: { kind: 'VersionNotFound' }
		});
		expect(
			await service.readSinceFile(id, version(3), sinceVersion(2), path('a.ts'))
		).toMatchObject({ ok: false, error: { kind: 'FileNotChangedSince', path: 'a.ts', from: 2 } });
		service.close();
	});

	it('says only that uncommitted changes changed', async () => {
		const repo = await emptyRepo();
		await repo.write('a.ts', lines(10));
		await repo.commit('first');
		await repo.write(
			'a.ts',
			lines(10, (i) => (i === 2 ? 'edit 2' : undefined))
		);
		const service = await serviceFor(await tempDirectory());
		const id = created(value(await service.open(repo.dir, value(parseSourceSpec('working-tree')))));
		await repo.write(
			'a.ts',
			lines(10, (i) => (i === 2 ? 'edit 2' : i === 8 ? 'edit 8' : undefined))
		);
		value(await service.update(id));
		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movement).toEqual({ kind: 'changed' });
		expect(since.movementWords).toBe('changed');
		expect(filesOf(since)).toEqual([['a.ts', 'author', false]]);
		service.close();
	});

	it('says uncommitted changes are on a newer commit once some of them were committed', async () => {
		const repo = await emptyRepo();
		await repo.write('a.ts', lines(10));
		await repo.write('b.ts', lines(10));
		await repo.commit('first');
		await repo.write(
			'a.ts',
			lines(10, (i) => (i === 2 ? 'edit 2' : undefined))
		);
		await repo.write(
			'b.ts',
			lines(10, (i) => (i === 5 ? 'edit 5' : undefined))
		);
		const service = await serviceFor(await tempDirectory());
		const id = created(value(await service.open(repo.dir, value(parseSourceSpec('working-tree')))));
		await repo.git('add', 'a.ts');
		await repo.git('commit', '--quiet', '-m', 'Some of it');
		await repo.write(
			'b.ts',
			lines(10, (i) => (i === 5 ? 'edit 5' : i === 9 ? 'edit 9' : undefined))
		);
		value(await service.update(id));
		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movement).toEqual({ kind: 'newer-commit' });
		expect(since.movementWords).toBe('on a newer commit, then changed');
		expect(since.base).toBeUndefined();
		// What was committed is in the new base as it was in the earlier head: nothing to show of it.
		expect(filesOf(since)).toEqual([['b.ts', 'author', false]]);
		service.close();
	});

	it('names a base typed bare that reads like a commit id as the branch git took it for', async () => {
		const repo = await emptyRepo();
		await repo.write('a.ts', lines(30));
		await repo.write('other.ts', lines(5));
		await repo.commit('first');
		await repo.git('branch', 'cafe123');
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : undefined))
		);
		await repo.commit('My change');
		const service = await serviceFor(await tempDirectory());
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec('cafe123...feature'))))
		);
		await repo.git('checkout', '--quiet', 'cafe123');
		await repo.write(
			'other.ts',
			lines(5, (i) => (i === 1 ? 'upstream' : undefined))
		);
		await repo.commit('Upstream');
		await repo.git('checkout', '--quiet', 'feature');
		await repo.git('rebase', '--quiet', 'cafe123');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movement).toEqual({ kind: 'rebased' });
		expect(since.base).toBe('cafe123');
		expect(since.movementWords).toBe('rebased onto cafe123');
		service.close();
	});

	it('names no base when the range starts at a commit given by its id', async () => {
		const repo = await emptyRepo();
		await repo.write('a.ts', lines(30));
		await repo.commit('first');
		const first = (await repo.git('rev-parse', 'HEAD')).trim();
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : undefined))
		);
		await repo.commit('My change');
		const service = await serviceFor(await tempDirectory());
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec(`${first.slice(0, 7)}...feature`))))
		);
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : i === 25 ? 'author 25' : undefined))
		);
		await repo.commit('More');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movement).toEqual({ kind: 'new-commits', baseMoved: false });
		expect(since.base).toBeUndefined();
		service.close();
	});

	it('says main was merged in when the branch took it in and then changed', async () => {
		const { repo, service, id } = await branched();
		await onMain(repo, () =>
			repo.write(
				'other.ts',
				lines(5, (i) => (i === 1 ? 'upstream' : undefined))
			)
		);
		await repo.git('merge', '--quiet', '--no-edit', 'main');
		await repo.write(
			'b.ts',
			lines(10, (i) => (i === 3 ? 'author 3' : undefined))
		);
		await repo.commit('Then this');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movement).toEqual({ kind: 'new-commits', baseMoved: true });
		expect(since.movementWords).toBe('main merged in, then changed');
		expect(filesOf(since)).toEqual([['b.ts', 'author', false]]);
		service.close();
	});
});

/** A set of units as [path, old lines, new lines, file-level unit]. */
function unitsOf(units: UnitSet): readonly unknown[] {
	return [...units.files].map(([p, f]) => [p, [...f.old.intervals], [...f.new.intervals], f.file]);
}

describe('the changes since as a view of the Delve', () => {
	it('counts, draws and ticks only the changes since, each where the current version reads it', async () => {
		const { repo, service, id } = await branched();
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : i === 25 ? 'author 25' : undefined))
		);
		await repo.write('c.ts', lines(2));
		await repo.commit('More');
		value(await service.update(id));

		const view = value(await service.sinceView(id, version(2), sinceVersion(1)));
		expect(unitsOf(view.units)).toEqual([
			['a.ts', [{ first: 25, last: 25 }], [{ first: 25, last: 25 }], false],
			['c.ts', [], [{ first: 1, last: 2 }], false]
		]);
		const part = value(
			await service.readSincePart(
				id,
				version(2),
				sinceVersion(1),
				'sections',
				{ kind: 'uncategorised' },
				path('a.ts')
			)
		);
		expect(part.nothingToTick).toBe(0);
		const homes = part.blocks.flatMap((b) =>
			b.kind === 'hunk'
				? b.lines.flatMap((l) => (l.kind === 'context' ? [] : [[l.kind, l.home.kind]]))
				: []
		);
		expect(homes).toEqual([
			['deleted', 'here'],
			['added', 'here']
		]);

		// Ticking a.ts in the view marks its changes since, and not line 20, which was there before.
		const marked = value(
			await service.markReviewed(
				id,
				version(2),
				{ kind: 'slice', group: { kind: 'uncategorised' }, path: path('a.ts') },
				true,
				'sections',
				value(await service.load(id)).sorting,
				view.units
			)
		);
		expect(marked.units).toBe(2);
		const reviewed = value(await service.load(id)).reviewed.files.get(path('a.ts'));
		expect([...(reviewed?.old.intervals ?? [])]).toEqual([{ first: 25, last: 25 }]);
		expect([...(reviewed?.new.intervals ?? [])]).toEqual([{ first: 25, last: 25 }]);
		service.close();
	});

	it('has nothing to tick in a file put back as it was, and counts a rename since', async () => {
		const { repo, service, id } = await branched();
		await repo.git('checkout', '--quiet', 'main', '--', 'a.ts');
		await repo.move('b.ts', 'renamed.ts');
		await repo.write(
			'renamed.ts',
			lines(10, (i) => (i === 9 ? 'author 9' : undefined))
		);
		await repo.commit('Put back and rename');
		value(await service.update(id));

		const view = value(await service.sinceView(id, version(2), sinceVersion(1)));
		expect(unitsOf(view.units)).toEqual([
			['renamed.ts', [{ first: 9, last: 9 }], [{ first: 9, last: 9 }], true]
		]);
		const put = await service.readSincePart(
			id,
			version(2),
			sinceVersion(1),
			'sections',
			{ kind: 'uncategorised' },
			path('a.ts')
		);
		expect(put.ok ? 'read' : put.error.kind).toBe('FileNotChangedSince');
		service.close();
	});
});

/** 4 KiB of bytes git calls binary, the same each run, with one byte changed to `mark`. */
const blob = (mark: number) =>
	Uint8Array.from({ length: 4096 }, (_, i) => (i === 9 ? mark : (i * 37) % 251));

/** An SVG of many lines, its first and last shapes filled as given, so a merge can take one from each side. */
const tallSvg = (top: string, bottom: string): string =>
	[
		'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="96" viewBox="0 0 24 96">',
		`  <rect y="0" width="24" height="8" fill="${top}"/>`,
		...Array.from(
			{ length: 10 },
			(_, i) => `  <rect y="${String(8 * (i + 1))}" width="24" height="8" fill="#ddd"/>`
		),
		`  <rect y="88" width="24" height="8" fill="${bottom}"/>`,
		'</svg>',
		''
	].join('\n');

describe('the changes since a review, of images and binary files', () => {
	const part = (service: ReportService, id: ReportId, file: string) =>
		service.readSincePart(
			id,
			version(2),
			sinceVersion(1),
			'sections',
			{ kind: 'uncategorised' },
			path(file)
		);
	const bytesOf = async (
		service: ReportService,
		id: ReportId,
		side: 'old' | 'new',
		file: string
	): Promise<Uint8Array> =>
		value(await service.readImage(id, version(2), side, path(file), sinceVersion(1))).bytes;

	it('gives an image’s sides and a binary file’s sizes as they were and are, after new commits', async () => {
		const repo = await emptyRepo();
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('data.bin', blob(1));
		await repo.commit('first');
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write('logo.png', BADGE_AFTER);
		await repo.commit('A new badge');
		const service = await serviceFor(await tempDirectory());
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec('main...feature'))))
		);
		await repo.write('logo.png', STAMP);
		await repo.write('data.bin', blob(2).subarray(0, 4000));
		await repo.commit('A stamp, and less data');
		value(await service.update(id));

		const logo = value(await part(service, id, 'logo.png'));
		expect(logo.image).toEqual({
			old: {
				kind: 'image',
				format: 'png',
				size: BADGE_AFTER.byteLength,
				dimensions: { width: 48, height: 32 }
			},
			new: {
				kind: 'image',
				format: 'png',
				size: STAMP.byteLength,
				dimensions: { width: 24, height: 24 }
			},
			sameBytes: false,
			change: 'changed, image'
		});
		expect(logo.sizes).toEqual({ old: BADGE_AFTER.byteLength, new: STAMP.byteLength });
		// The earlier picture is the one the review saw, not the main branch's.
		expect(await bytesOf(service, id, 'old', 'logo.png')).toEqual(BADGE_AFTER);
		expect(await bytesOf(service, id, 'new', 'logo.png')).toEqual(STAMP);
		const data = value(await part(service, id, 'data.bin'));
		expect(data.image).toBeUndefined();
		expect(data.sizes).toEqual({ old: 4096, new: 4000 });
		const notImage = await service.readImage(
			id,
			version(2),
			'old',
			path('data.bin'),
			sinceVersion(1)
		);
		expect(notImage.ok ? 'read' : notImage.error.kind).toBe('NotAnImage');
		// Their file-level changes are what the view ticks.
		const view = value(await service.sinceView(id, version(2), sinceVersion(1)));
		expect(unitsOf(view.units)).toEqual([
			['data.bin', [], [], true],
			['logo.png', [], [], true]
		]);
		service.close();
	});

	it('reads a renamed image by its path now, has no earlier side for one added since, and refuses any other path', async () => {
		const repo = await emptyRepo();
		await repo.write('base.txt', lines(3));
		await repo.commit('first');
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('kept.png', BADGE_AFTER);
		await repo.commit('Pictures');
		const service = await serviceFor(await tempDirectory());
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec('main...feature'))))
		);
		// A picture renamed with its bytes kept: git follows only a binary file that kept them.
		await repo.git('mv', 'logo.png', 'brand.png');
		await repo.write('new.png', BADGE_AFTER);
		await repo.commit('Renamed, and one more');
		value(await service.update(id));

		expect(value(await part(service, id, 'brand.png')).image).toMatchObject({
			old: { kind: 'image', format: 'png' },
			new: { kind: 'image', format: 'png' },
			sameBytes: true
		});
		expect(await bytesOf(service, id, 'old', 'brand.png')).toEqual(BADGE_BEFORE);
		expect(await bytesOf(service, id, 'new', 'brand.png')).toEqual(BADGE_BEFORE);
		const added = value(await part(service, id, 'new.png'));
		expect(added.image?.old).toBeUndefined();
		const noEarlier = await service.readImage(
			id,
			version(2),
			'old',
			path('new.png'),
			sinceVersion(1)
		);
		expect(noEarlier.ok ? 'read' : noEarlier.error.kind).toBe('PathNotFound');
		// Neither the old name nor a picture that did not change since reads anything.
		for (const other of ['logo.png', 'kept.png']) {
			const refused = await service.readImage(id, version(2), 'old', path(other), sinceVersion(1));
			expect(refused.ok ? 'read' : refused.error.kind).toBe('FileNotChangedSince');
		}
		service.close();
	});

	it('reads the earlier picture after a rebase, and again once a merged one was collected', async () => {
		const repo = await emptyRepo();
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('icon.svg', tallSvg('#111', '#222'));
		await repo.write('other.ts', lines(5));
		await repo.commit('first');
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write('logo.png', BADGE_AFTER);
		await repo.write('icon.svg', tallSvg('#111', '#a00'));
		await repo.commit('Mine');
		const data = await tempDirectory();
		const service = await serviceFor(data);
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec('main...feature'))))
		);
		await onMain(repo, async () => {
			await repo.write('icon.svg', tallSvg('#0a0', '#222'));
			await repo.write(
				'other.ts',
				lines(5, (i) => (i === 1 ? 'upstream' : undefined))
			);
		});
		await repo.git('rebase', '--quiet', 'main');
		await repo.write('logo.png', STAMP);
		await repo.write('icon.svg', tallSvg('#0a0', '#00a'));
		await repo.commit('Then this');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(since.movement).toEqual({ kind: 'rebased' });
		expect(filesOf(since)).toEqual([
			['icon.svg', 'author', false],
			['logo.png', 'author', false]
		]);
		// A binary file the base did not change keeps the earlier head's blob in
		// the merged tree, which the earlier version's snapshot pins.
		expect(await bytesOf(service, id, 'old', 'logo.png')).toEqual(BADGE_AFTER);
		// An SVG both changed is merged into a blob of its own: the base's top, the author's bottom.
		const merged = tallSvg('#0a0', '#a00');
		expect(new TextDecoder().decode(await bytesOf(service, id, 'old', 'icon.svg'))).toBe(merged);
		const icon = value(await part(service, id, 'icon.svg'));
		expect(icon.image?.old).toMatchObject({ kind: 'image', format: 'svg', size: merged.length });

		// No ref pins the merged blob, so a collection past its grace period takes it.
		const mergedBlob = since.files.find((f) => f.change.path === 'icon.svg')?.change.old?.blob;
		if (mergedBlob === undefined) throw new Error('no earlier side');
		const [store] = await readdir(join(data, 'stores'));
		if (store === undefined) throw new Error('no store');
		const storeDir = absolutePath(join(data, 'stores', store));
		const prune = await runGit({ cwd: storeDir, args: ['prune', '--expire=now'] });
		expect(prune.ok).toBe(true);
		const gone = await runGit({ cwd: storeDir, args: ['cat-file', '-e', mergedBlob] });
		expect(gone.ok).toBe(false);
		// The comparison is made again, which writes it again.
		expect(new TextDecoder().decode(await bytesOf(service, id, 'old', 'icon.svg'))).toBe(merged);
		expect(value(await part(service, id, 'icon.svg')).image?.old).toMatchObject({ kind: 'image' });
		service.close();
	});

	it('colours the earlier code of a file put back, where the base changed it too, once its merged blob was collected', async () => {
		const repo = await emptyRepo();
		await repo.write('a.ts', lines(30));
		await repo.commit('first');
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : undefined))
		);
		await repo.commit('Mine');
		const data = await tempDirectory();
		const service = await serviceFor(data);
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec('main...feature'))))
		);
		await onMain(repo, async () => {
			await repo.write(
				'a.ts',
				lines(30, (i) => (i === 2 ? 'upstream 2' : undefined))
			);
		});
		await repo.git('rebase', '--quiet', 'main');
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 2 ? 'upstream 2' : undefined))
		);
		await repo.write('b.ts', lines(3));
		await repo.commit('Put a.ts back');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		const file = since.files.find((f) => f.change.path === 'a.ts');
		expect(file).toMatchObject({ kind: 'author', putBack: true, oldTree: 'merged' });
		const twenty = [{ first: lineNumberOf(20), last: lineNumberOf(20) }];
		const colours = async () =>
			value(
				await service.readColours(
					id,
					version(2),
					path('a.ts'),
					{ old: twenty, new: twenty },
					false,
					sinceVersion(1),
					true
				)
			);
		expect((await colours()).old).toMatchObject({ kind: 'coloured', lines: [{ number: 20 }] });

		// No ref pins the merged blob, so a collection past its grace period takes it.
		const mergedBlob = file?.change.old?.blob;
		if (mergedBlob === undefined) throw new Error('no earlier side');
		const [store] = await readdir(join(data, 'stores'));
		if (store === undefined) throw new Error('no store');
		const storeDir = absolutePath(join(data, 'stores', store));
		const prune = await runGit({ cwd: storeDir, args: ['prune', '--expire=now'] });
		expect(prune.ok).toBe(true);
		const gone = await runGit({ cwd: storeDir, args: ['cat-file', '-e', mergedBlob] });
		expect(gone.ok).toBe(false);
		// The comparison is made again, which writes it again, so its earlier code is still coloured.
		const after = await colours();
		expect(after.old).toMatchObject({ kind: 'coloured', lines: [{ number: 20 }] });
		expect(after.new).toMatchObject({ kind: 'coloured', lines: [{ number: 20 }] });
		const back = await runGit({ cwd: storeDir, args: ['cat-file', '-e', mergedBlob] });
		expect(back.ok).toBe(true);
		service.close();
	});

	it('colours the earlier code of a part of the changes since once its merged blob was collected', async () => {
		const repo = await emptyRepo();
		await repo.write('a.ts', lines(30));
		await repo.commit('first');
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : undefined))
		);
		await repo.commit('Mine');
		const data = await tempDirectory();
		const service = await serviceFor(data);
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec('main...feature'))))
		);
		await onMain(repo, async () => {
			await repo.write(
				'a.ts',
				lines(30, (i) => (i === 2 ? 'upstream 2' : undefined))
			);
		});
		await repo.git('rebase', '--quiet', 'main');
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 2 ? 'upstream 2' : i === 20 ? 'author 20 again' : undefined))
		);
		await repo.commit('Again');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		const file = since.files.find((f) => f.change.path === 'a.ts');
		expect(file).toMatchObject({ kind: 'author', putBack: false, oldTree: 'merged' });
		const twenty = [{ first: lineNumberOf(20), last: lineNumberOf(20) }];
		const colours = async () =>
			value(
				await service.readColours(
					id,
					version(2),
					path('a.ts'),
					{ old: twenty, new: twenty },
					false,
					sinceVersion(1)
				)
			);
		expect((await colours()).old).toMatchObject({ kind: 'coloured', lines: [{ number: 20 }] });

		const mergedBlob = file?.change.old?.blob;
		if (mergedBlob === undefined) throw new Error('no earlier side');
		const [store] = await readdir(join(data, 'stores'));
		if (store === undefined) throw new Error('no store');
		const storeDir = absolutePath(join(data, 'stores', store));
		expect((await runGit({ cwd: storeDir, args: ['prune', '--expire=now'] })).ok).toBe(true);
		expect((await runGit({ cwd: storeDir, args: ['cat-file', '-e', mergedBlob] })).ok).toBe(false);
		const after = await colours();
		expect(after.old).toMatchObject({ kind: 'coloured', lines: [{ number: 20 }] });
		expect(after.new).toMatchObject({ kind: 'coloured', lines: [{ number: 20 }] });
		service.close();
	});

	it('gives a file shown apart its pictures, sizes and colours by its path in them, read from them', async () => {
		const repo = await emptyRepo();
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('data.bin', blob(1));
		await repo.write('icon.svg', tallSvg('#111', '#222'));
		await repo.write('a.ts', lines(30));
		await repo.commit('first');
		await repo.git('checkout', '--quiet', '-b', 'feature');
		await repo.write('logo.png', BADGE_AFTER);
		await repo.write('data.bin', blob(2));
		await repo.write('icon.svg', tallSvg('#111', '#a00'));
		await repo.write(
			'a.ts',
			lines(30, (i) => (i === 20 ? 'author 20' : undefined))
		);
		await repo.commit('Mine');
		const service = await serviceFor(await tempDirectory());
		const id = created(
			value(await service.open(repo.dir, value(parseSourceSpec('main...feature'))))
		);
		await onMain(repo, async () => {
			await repo.write('icon.svg', tallSvg('#0a0', '#222'));
			await repo.write(
				'a.ts',
				lines(30, (i) => (i === 2 ? 'upstream 2' : undefined))
			);
		});
		await repo.git('rebase', '--quiet', 'main');
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('data.bin', blob(1));
		await repo.commit('Put the pictures and the data back');
		value(await service.update(id));

		const since = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(filesOf(since)).toEqual([
			['a.ts', 'base-only', false],
			['data.bin', 'author', true],
			['icon.svg', 'base-only', false],
			['logo.png', 'author', true]
		]);
		const apartImage = async (side: 'old' | 'new', file: string): Promise<Uint8Array> =>
			value(await service.readImage(id, version(2), side, path(file), sinceVersion(1), true)).bytes;

		// Put back as it was: no part holds it, so it is read by its path in them, both sides.
		const logo = value(
			await service.readSinceFile(id, version(2), sinceVersion(1), path('logo.png'))
		);
		expect(logo.image).toMatchObject({
			old: { kind: 'image', format: 'png', size: BADGE_AFTER.byteLength },
			new: { kind: 'image', format: 'png', size: BADGE_BEFORE.byteLength },
			sameBytes: false
		});
		expect(logo.sizes).toEqual({ old: BADGE_AFTER.byteLength, new: BADGE_BEFORE.byteLength });
		expect(await apartImage('old', 'logo.png')).toEqual(BADGE_AFTER);
		expect(await apartImage('new', 'logo.png')).toEqual(BADGE_BEFORE);
		// Not as a part's, which only a file of the current diff is.
		const asPart = await service.readImage(
			id,
			version(2),
			'old',
			path('logo.png'),
			sinceVersion(1)
		);
		expect(asPart.ok ? 'read' : asPart.error.kind).toBe('FileNotChangedSince');
		const data = value(
			await service.readSinceFile(id, version(2), sinceVersion(1), path('data.bin'))
		);
		expect(data.image).toBeUndefined();
		expect(data.sizes).toEqual({ old: 4096, new: 4096 });

		// Changed only by the base: the earlier head's picture against the current head's.
		const icon = value(
			await service.readSinceFile(id, version(2), sinceVersion(1), path('icon.svg'))
		);
		expect(icon.image).toMatchObject({
			old: { kind: 'image', format: 'svg' },
			new: { kind: 'image', format: 'svg' }
		});
		const decoded = async (side: 'old' | 'new') =>
			new TextDecoder().decode(await apartImage(side, 'icon.svg'));
		expect(await decoded('old')).toBe(tallSvg('#111', '#a00'));
		expect(await decoded('new')).toBe(tallSvg('#0a0', '#a00'));

		// Its code is coloured on both sides, each from its file in them.
		const two = [{ first: lineNumberOf(2), last: lineNumberOf(2) }];
		const colours = value(
			await service.readColours(
				id,
				version(2),
				path('a.ts'),
				{ old: two, new: two },
				false,
				sinceVersion(1),
				true
			)
		);
		expect(colours.old).toMatchObject({ kind: 'coloured', lines: [{ number: 2 }] });
		expect(colours.new).toMatchObject({ kind: 'coloured', lines: [{ number: 2 }] });
		const none = await service.readColours(
			id,
			version(2),
			path('other.ts'),
			{ old: two, new: two },
			false,
			sinceVersion(1),
			true
		);
		expect(none.ok ? 'read' : none.error.kind).toBe('FileNotChangedSince');
		service.close();
	});
});

const standIns: GitHubStandIn[] = [];
afterEach(async () => {
	await Promise.all(standIns.splice(0).map((s) => s.close()));
});

describe('the changes since a review of a pull request', () => {
	it('says new commits for a push and rebased for a force-push onto a newer main', async () => {
		const root = await tempDirectory();
		const upstream = await GitRepo.init(absolutePath(join(root, 'upstream')));
		await buildShopUpstream(upstream);
		const clone = await cloneShop(upstream, join(root, 'shop'));
		const github = await startGitHubStandIn();
		standIns.push(github);
		await serveShop(github, upstream);
		const who = await reviewer();
		const service = value(
			await ReportService.open({
				dataDirectory: absolutePath(join(root, 'data')),
				clock: settableClock(at(1_700_000_100_000)),
				ids: sequentialIds(),
				repository: { gitEnv: who.gitEnv },
				github: github.access(undefined)
			})
		);
		const spec = value(parseSourceSpec('https://github.com/acme/shop/pull/7'));
		const id = created(value(await service.open(clone.dir, spec)));

		// A commit pushed on top.
		await upstream.git('checkout', '--quiet', 'discount');
		await upstream.write(
			'src/discount.ts',
			lines(4, (i) => (i === 1 ? '/** A rate off. */' : `discount ${String(i)}`))
		);
		await upstream.commit('Say less');
		await github.setPull(SHOP_OWNER, SHOP_NAME, DISCOUNT_PULL);
		value(await service.update(id));
		const pushed = value(await service.changesSince(id, version(2), sinceVersion(1)));
		expect(pushed.movement).toEqual({ kind: 'new-commits', baseMoved: false });
		expect(filesOf(pushed)).toEqual([['src/discount.ts', 'author', false]]);

		// main moves on, and the branch is rebased onto it and force-pushed.
		await upstream.git('checkout', '--quiet', 'main');
		await upstream.write('README.md', '# Shop\n\nPrices, totals and more.\n');
		await upstream.commit('Upstream');
		await upstream.git('checkout', '--quiet', 'discount');
		await upstream.git('rebase', '--quiet', 'main');
		await upstream.git('checkout', '--quiet', 'main');
		await github.setPull(SHOP_OWNER, SHOP_NAME, DISCOUNT_PULL);
		value(await service.update(id));
		const forced = value(await service.changesSince(id, version(3), sinceVersion(2)));
		expect(forced.movement).toEqual({ kind: 'rebased' });
		expect(forced.movementWords).toBe('rebased onto main');
		expect(forced.files).toEqual([]);
		const sinceFirst = value(await service.changesSince(id, version(3), sinceVersion(1)));
		// The base branch GitHub gave is kept with each version, and named.
		expect(sinceFirst.movementWords).toBe('rebased onto main, then changed');
		expect(sinceFirst.base).toBe('main');
		expect(filesOf(sinceFirst)).toEqual([['src/discount.ts', 'author', false]]);
		service.close();
	});
});
