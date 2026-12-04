import { describe, expect, it } from 'vitest';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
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
