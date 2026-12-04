/**
 * What reading a Delve's page costs in git processes, once its diff has been
 * read: the frame none, and each read of a file one, its lookup and its bytes
 * in one `cat-file` call, the store and the snapshot opened without git.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import { gitProcessesStarted } from '../git/run-git.ts';
import { ReportService } from './index.ts';

async function counted<T>(read: () => Promise<T>): Promise<{ result: T; git: number }> {
	const before = gitProcessesStarted();
	const result = await read();
	return { result, git: gitProcessesStarted() - before };
}

describe("reading a Delve's page", () => {
	it('runs no git for the frame and one for each file read', async () => {
		const repo = await emptyRepo();
		const lines = Array.from(
			{ length: 300 },
			(_, i) => `export const v${String(i)} = ${String(i)};\n`
		);
		await repo.write('src/a.ts', lines.join(''));
		await repo.commit('first');
		await repo.write('src/a.ts', lines.with(10, 'export const changed = 10;\n').join(''));
		const who = await reviewer();
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: who.gitEnv }
			})
		);
		onTestFinished(() => {
			service.close();
		});
		const opened = value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))));
		if (opened.kind !== 'created') throw new Error('no report');
		const id = opened.report.id;
		const one = value(parseRevisionNumber(1));
		const path = value(parseRepoPath('src/a.ts'));
		const first = lineNumberOf(1);
		const twenty = lineNumberOf(20);
		value(await service.load(id));

		const frame = await counted(() => service.load(id));
		expect(frame.git).toBe(0);
		const part = await counted(() =>
			service.readPart(id, one, 'sections', { kind: 'uncategorised' }, path)
		);
		expect(part.git).toBe(1);
		expect(value(part.result).blocks.length).toBeGreaterThan(0);
		const reader = await counted(() => service.readFile(id, one, 'new', path, first, twenty));
		expect(reader.git).toBe(1);
		expect(value(reader.result)).toMatchObject({ kind: 'text', lineCount: 300 });
		const unchanged = await counted(() => service.readLines(id, one, 'old', path, first, twenty));
		expect(unchanged.git).toBe(1);
		expect(value(unchanged.result).lines).toHaveLength(20);
		const spans = [{ first, last: twenty }];
		const colours = await counted(() =>
			service.readColours(id, one, path, { old: spans, new: spans })
		);
		expect(colours.git).toBe(2);
		expect(value(colours.result).new).toMatchObject({ kind: 'coloured' });
	});
});
