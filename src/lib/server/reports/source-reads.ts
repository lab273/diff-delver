/**
 * What opening and updating (`open-update.ts`) and the report service read
 * of a repository and a snapshot: the folder a repository is reviewed in,
 * and a diff's binary files with their sizes.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import { binaryBlobsOf, binaryFilesOf, type BinaryFiles } from '#lib/core/reports/diff-size.ts';
import { ok, type Result } from '#lib/core/result.ts';
import type { LocalRepository } from '../sources/git/index.ts';
import { readBlobSizes, type Snapshot } from '../store/index.ts';
import type { ReportError } from './report-error.ts';

/** The folder a repository is reviewed in: its working tree, or its git folder when bare. */
export function worktreeOf(repo: LocalRepository): AbsolutePath {
	return repo.workTree ?? repo.gitDir;
}

/** A diff's binary files with their sizes, read from the store in one call. */
export async function binaryOf(
	snapshot: Snapshot,
	diff: Diff
): Promise<Result<BinaryFiles, ReportError>> {
	const sizes = await readBlobSizes(snapshot, binaryBlobsOf(diff));
	return sizes.ok ? ok(binaryFilesOf(diff, sizes.value)) : sizes;
}
