import { describe, expect, it } from 'vitest';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { describeReportError, type ReportError } from '../reports/index.ts';
import { describeForAgent } from './agent-errors.ts';

function byteSize(size: number): ByteSize {
	const parsed = parseByteSize(size);
	if (!parsed.ok) throw new Error(`Not a byte size: ${String(size)}`);
	return parsed.value;
}

function repoPath(path: string): RepoPath {
	const parsed = parseRepoPath(path);
	if (!parsed.ok) throw new Error(`Not a path: ${path}`);
	return parsed.value;
}

describe('describeForAgent', () => {
	it('tells an agent to ask for a smaller source only when the diff was too large', () => {
		const tooLarge: ReportError = {
			kind: 'DiffTooLarge',
			limit: byteSize(2048),
			read: byteSize(2049)
		};
		expect(describeForAgent(tooLarge)).toBe(
			`${describeReportError(tooLarge)} No report was made or changed. Call create_report with a smaller "source" instead, such as one commit ("abc1234") or a short range of commits ("abc1234..def5678"), or ask the person which part to review.`
		);
	});

	it('tells an agent whose report could not be updated that it keeps its last version, and what to do', () => {
		const report = parseReportId('r_7f3a9c01');
		if (!report.ok) throw new Error('Not a report id');
		const update: ReportError = {
			kind: 'ComparisonTooLarge',
			comparing: 'update',
			limit: byteSize(2048),
			report: report.value
		};
		expect(describeForAgent(update)).toBe(
			`Report r_7f3a9c01 could not be brought up to date with its changes as they are now: git's diff between its last version and them is more than 2 KB, the most diff delver reads. Nothing was changed. The report keeps its last version, which you can still read and sort as before, with "report": "r_7f3a9c01"; what changed since is not in it. Tell the person. To review the changes as they are now, they can delete the report from Your Delves, after which create_report makes a new one, which starts unsorted, without its ticks, comments or earlier reviews; or call create_report with a smaller "source", such as one commit ("abc1234") or a short range of commits ("abc1234..def5678").`
		);
		const since: ReportError = {
			kind: 'ComparisonTooLarge',
			comparing: 'since',
			limit: byteSize(2048)
		};
		expect(describeForAgent(since)).toBe(describeReportError(since));
	});

	it('says only the reviewer message for the errors listed beside it', () => {
		const others: readonly ReportError[] = [
			{ kind: 'FileNotInDiff', path: repoPath('src/app.ts') },
			{ kind: 'NothingToFinish' }
		];
		for (const error of others) {
			expect(describeForAgent(error)).toBe(describeReportError(error));
		}
	});
});
