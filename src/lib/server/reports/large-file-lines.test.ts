/**
 * Comments, flags and questions on a file larger than the page reads whole
 * (`MOST_FILE_BYTES`): checking where they are placed counts the file's lines
 * only as far as the last one asked about, so they are taken however large the
 * file is, and lines past its end are still refused with their message.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { MOST_FILE_BYTES } from '#lib/core/viewer/file-reader.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import { describeReportError, ReportService } from './index.ts';

const LINES = 400_000;

function text(changed: boolean): string {
	const lines = Array.from({ length: LINES }, (_, i) => `line ${String(i + 1)}\n`);
	if (changed) {
		lines[2] = 'line three\n';
		lines[LINES - 1] = 'the last line\n';
	}
	return lines.join('');
}

describe('placing comments and questions on a very large file', () => {
	it('takes them on any of its lines, and refuses lines past its end as before', async () => {
		const repo = await emptyRepo();
		const before = text(false);
		expect(before.length).toBeGreaterThan(MOST_FILE_BYTES);
		await repo.write('data.txt', before);
		await repo.commit('first');
		await repo.write('data.txt', text(true));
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
		const path = value(parseRepoPath('data.txt'));
		const lines = (first: number, last: number, side: 'old' | 'new' = 'new') => ({
			path,
			side,
			first: lineNumberOf(first),
			last: lineNumberOf(last)
		});

		const early = value(await service.addDraftComment(id, one, lines(3, 3), 'Why three?'));
		expect(early.anchor).toMatchObject({ first: 3, last: 3 });
		value(await service.addDraftComment(id, one, lines(LINES, LINES), '', 'flag'));
		value(await service.addDraftComment(id, one, lines(LINES, LINES, 'old'), 'Was the end.'));
		value(await service.askAgent(id, one, { kind: 'lines', ...lines(1, 3) }, 'What is it?'));
		value(await service.askAgent(id, one, { kind: 'lines', ...lines(LINES, LINES) }, 'And this?'));

		const past = await service.addDraftComment(id, one, lines(LINES, LINES + 1), 'Past it');
		expect(past.ok ? 'saved' : describeReportError(past.error)).toBe(
			describeReportError({ kind: 'InvalidCommentRange' })
		);
		const asked = await service.askAgent(
			id,
			one,
			{ kind: 'lines', ...lines(LINES + 1, LINES + 1, 'old') },
			'Past it?'
		);
		expect(asked.ok ? 'asked' : describeReportError(asked.error)).toBe(
			describeReportError({ kind: 'InvalidRequest', reason: 'anchor' })
		);
		expect(value(service.draftComments(id))).toHaveLength(3);
	});
});
