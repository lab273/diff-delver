/**
 * Searching the whole repository in the report service, with real git in the
 * store: every file of the version shown and the files its diff deletes, not
 * binary files; match case; text that starts with `-`; paths that are not
 * UTF-8; the most lines it gives, and the time it may take; and a Delve
 * whose store is gone.
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { MOST_MATCHING_LINES, SHOWN_LINE_CHARACTERS } from '#lib/core/search/repository-search.ts';
import { parseSearchText, type SearchText } from '#lib/core/search/search-text.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import type { GitRepo } from '../../../../tests/support/git-repo.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import { ReportService } from './index.ts';

const FIRST = value(parseRevisionNumber(1));

function text(t: string): SearchText {
	return value(parseSearchText(t));
}

/** A service with the repository's uncommitted changes opened as a Delve. */
async function opened(
	repo: GitRepo
): Promise<{ service: ReportService; id: ReportId; data: string }> {
	const who = await reviewer();
	const data = await tempDirectory();
	const service = value(
		await ReportService.open({
			dataDirectory: data,
			clock: settableClock(at(1_700_000_000_000)),
			ids: sequentialIds(''),
			repository: { gitEnv: who.gitEnv },
			log: () => undefined
		})
	);
	const report = value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))));
	if (report.kind !== 'created') throw new Error(report.kind);
	return { service, id: report.report.id, data };
}

describe('searching the whole repository', () => {
	it('finds lines in every file of the version shown and in deleted files, never binary ones', async () => {
		const repo = await emptyRepo();
		await repo.write('src/unchanged.ts', 'export const Greeting = "hello";\n');
		await repo.write('src/changed.ts', 'const greeting = 1;\n');
		await repo.write('gone/old.ts', 'line one\nthe greeting that was\n');
		await repo.write('image.bin', Buffer.from('greeting\0greeting\n'));
		await repo.writeRaw(
			Buffer.from([...Buffer.from('odd'), 0xff, ...Buffer.from('.txt')]),
			'a greeting\n'
		);
		await repo.commit('first');
		await repo.write('src/changed.ts', 'const greeting = 2;\nconst other = -greeting;\n');
		await repo.remove('gone/old.ts');
		const { service, id } = await opened(repo);
		try {
			const found = value(await service.searchRepository(id, FIRST, text('greeting'), false));
			expect(found.stopped).toBeUndefined();
			const files = found.files.map((f) => [
				escapedRepoPath(f.path),
				f.side,
				f.lines.map((l) => [l.number, l.text])
			]);
			expect(files).toEqual([
				['odd\\xFF.txt', 'new', [[1, 'a greeting']]],
				[
					'src/changed.ts',
					'new',
					[
						[1, 'const greeting = 2;'],
						[2, 'const other = -greeting;']
					]
				],
				['src/unchanged.ts', 'new', [[1, 'export const Greeting = "hello";']]],
				['gone/old.ts', 'old', [[2, 'the greeting that was']]]
			]);
			expect(found.lines).toBe(5);
			expect(found.files[3]?.lines[0]?.marks).toEqual([{ start: 4, length: 8 }]);

			// Match case: "Greeting" is only in one file.
			const cased = value(await service.searchRepository(id, FIRST, text('Greeting'), true));
			expect(cased.files.map((f) => escapedRepoPath(f.path))).toEqual(['src/unchanged.ts']);

			// Text that starts with "-" is text to find, never an option of git's.
			const dash = value(await service.searchRepository(id, FIRST, text('-greeting'), true));
			expect(dash.files.map((f) => [escapedRepoPath(f.path), f.lines[0]?.number])).toEqual([
				['src/changed.ts', 2]
			]);
			const none = value(await service.searchRepository(id, FIRST, text('--version'), false));
			expect(none).toEqual({ files: [], lines: 0, stopped: undefined });
		} finally {
			service.close();
		}
	});

	it('gives at most the most lines, saying so, and shortens a long line around its match', async () => {
		const repo = await emptyRepo();
		const many = Array.from({ length: MOST_MATCHING_LINES + 20 }, (_, i) => `match ${String(i)}`);
		await repo.write('a.txt', `${many.slice(0, 300).join('\n')}\n`);
		await repo.write('b.txt', `${many.slice(300).join('\n')}\n`);
		await repo.write('long.txt', `${'x'.repeat(5000)}needle${'y'.repeat(5000)}\n`);
		await repo.write('exact.txt', 'exact\n'.repeat(MOST_MATCHING_LINES));
		await repo.commit('first');
		await repo.write('c.txt', 'a change\n');
		const { service, id } = await opened(repo);
		try {
			const found = value(await service.searchRepository(id, FIRST, text('match'), false));
			expect(found.stopped).toBe('lines');
			expect(found.lines).toBe(MOST_MATCHING_LINES);
			expect(found.files.flatMap((f) => f.lines)).toHaveLength(MOST_MATCHING_LINES);

			// Exactly as many as the most is all of them.
			const exact = value(await service.searchRepository(id, FIRST, text('exact'), false));
			expect(exact.stopped).toBeUndefined();
			expect(exact.lines).toBe(MOST_MATCHING_LINES);

			const long = value(await service.searchRepository(id, FIRST, text('needle'), false));
			const [line] = long.files[0]?.lines ?? [];
			expect(line?.text).toHaveLength(SHOWN_LINE_CHARACTERS);
			expect(line?.cutBefore).toBe(true);
			expect(line?.cutAfter).toBe(true);
			expect(line?.text.slice(line.marks[0]?.start, (line.marks[0]?.start ?? 0) + 6)).toBe(
				'needle'
			);

			// Out of time at once: git is stopped, and the answer says so.
			const late = value(
				await service.searchRepository(id, FIRST, text('match'), false, { timeLimitMs: 0 })
			);
			expect(late.stopped).toBe('time');
		} finally {
			service.close();
		}
	});

	it('searches the files of a large deleted folder a batch at a time, whatever their names', async () => {
		const repo = await emptyRepo();
		const count = 3000;
		const names = Array.from(
			{ length: count },
			(_, i) => `vendor/some-library/dist/module-${String(i).padStart(4, '0')}.js`
		);
		await Promise.all(names.map((name, i) => repo.write(name, `module ${String(i)}\n`)));
		await repo.write(names[count - 1] ?? '', 'the last needle\n');
		await repo.write('vendor/a*b[1]\\c?.txt', 'a needle in a glob\n');
		await repo.writeRaw(
			Buffer.from([...Buffer.from('vendor/odd'), 0xff, ...Buffer.from('.txt')]),
			'a needle in odd bytes\n'
		);
		await repo.write('kept.txt', 'a needle kept\n');
		await repo.commit('first');
		await repo.remove('vendor');
		const { service, id } = await opened(repo);
		try {
			const found = value(await service.searchRepository(id, FIRST, text('needle'), false));
			expect(found.stopped).toBeUndefined();
			expect(found.files.map((f) => [escapedRepoPath(f.path), f.side, f.lines.length])).toEqual([
				['kept.txt', 'new', 1],
				['vendor/a*b[1]\\\\c?.txt', 'old', 1],
				['vendor/odd\\xFF.txt', 'old', 1],
				[names[count - 1], 'old', 1]
			]);
		} finally {
			service.close();
		}
	});

	it('says the saved copy is gone when the store is', async () => {
		const repo = await emptyRepo();
		await repo.write('a.txt', 'one\n');
		await repo.commit('first');
		await repo.write('a.txt', 'two\n');
		const { service, id, data } = await opened(repo);
		try {
			await rm(join(data, 'stores'), { recursive: true, force: true });
			const found = await service.searchRepository(id, FIRST, text('two'), false);
			expect(found.ok ? 'found' : found.error.kind).toBe('SnapshotGone');
		} finally {
			service.close();
		}
	});
});
