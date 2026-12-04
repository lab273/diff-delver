/**
 * The changes since a review (DESIGN 6.5), read from the store: which files
 * the author changed between an earlier version and the current one, and one
 * file's lines as they were against as they are now. Pure rules are in
 * `#lib/core/since/`; this runs git for them, in the store alone, never in the
 * reviewed repository.
 *
 * Everything is limited to the files either version's diff touches. When the
 * two versions' bases are the same tree, the comparison is head against head.
 * When the base moved, the base's change is first applied to the earlier head
 * (`mergeTreesHeld`) and the result compared with the current head, so what is
 * left is the author's change; head against head is read too, for the files
 * whose merge conflicted and those the base alone changed. The store is held
 * from the merge to the last diff that reads the merged tree, so a collection
 * never removes it midway.
 */
import type { FileDiff } from '#lib/core/diff/file-diff.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { andThen, ok, type Result } from '#lib/core/result.ts';
import { sinceFiles, touchedPaths, type SinceFile } from '#lib/core/since/since-files.ts';
import type { TreeId } from '#lib/core/tree-id.tiny.ts';
import { TreeLineMap } from '#lib/core/update/line-map.ts';
import {
	mergeTreesHeld,
	readTreeDiffHeld,
	withStoreLock,
	type Snapshot,
	type SnapshotDiffError,
	type StoreError
} from '../store/index.ts';

/** The two versions compared: their snapshots, in one store, and their diffs. */
export interface ComparedVersions {
	readonly earlier: Snapshot;
	readonly earlierDiff: Diff;
	readonly current: Snapshot;
	readonly currentDiff: Diff;
}

/** The files of the comparison, and for one asked for, how its old tree's lines map to the current base. */
export interface Compared {
	readonly files: readonly SinceFile[];
	/** Whether the two versions' bases are the same tree. */
	readonly sameBase: boolean;
	/** For the file `withLinesOf` named, when the comparison has it. */
	readonly lines: { readonly file: SinceFile; readonly oldToBase: TreeLineMap } | undefined;
}

/**
 * The comparison between two versions, and, when `withLinesOf` names one of its
 * files (by its path in the comparison), git's diff from the current base to
 * that file's old tree, as a map of its lines: so a deleted line can be told to
 * be a line of the current base, and so a change of the current version.
 */
export function compareVersions(
	versions: ComparedVersions,
	withLinesOf?: RepoPath
): Promise<Result<Compared, StoreError | SnapshotDiffError>> {
	const { earlier, current, earlierDiff, currentDiff } = versions;
	const store = current.store;
	const touched = touchedPaths([
		earlierDiff.files.map((f) => f.file),
		currentDiff.files.map((f) => f.file)
	]);
	const linesOf = async (
		files: readonly SinceFile[],
		trees: { readonly merged: TreeId | undefined }
	): Promise<Result<Compared['lines'], StoreError | SnapshotDiffError>> => {
		const file = files.find((f) => f.change.path === withLinesOf);
		if (file === undefined) return ok(undefined);
		const old = file.change.old;
		if (old === undefined)
			return ok({ file, oldToBase: TreeLineMap.of({ kind: 'diff', files: [] }) });
		const oldTree =
			file.oldTree === 'merged' && trees.merged !== undefined ? trees.merged : earlier.head;
		const basePath =
			file.inDiff === undefined ? undefined : currentDiff.byPath.get(file.inDiff)?.file.old?.path;
		const paths = new Set<RepoPath>([old.path, ...(basePath === undefined ? [] : [basePath])]);
		const toOld = await readTreeDiffHeld(store, current.base, oldTree, paths);
		return andThen(toOld, (files: readonly FileDiff[]) =>
			ok({ file, oldToBase: TreeLineMap.of({ kind: 'diff', files }) })
		);
	};
	return withStoreLock(store.dir, 'shared', async () => {
		if (earlier.base === current.base) {
			const compared = await readTreeDiffHeld(store, earlier.head, current.head, touched);
			if (!compared.ok) return compared;
			const files = sinceFiles({
				compared: compared.value,
				headToHead: undefined,
				conflicted: new Set(),
				current: currentDiff
			});
			const lines = await linesOf(files, { merged: undefined });
			return andThen(lines, (l) => ok({ files, sameBase: true, lines: l }));
		}
		const merged = await mergeTreesHeld(store, earlier.base, current.base, earlier.head);
		if (!merged.ok) return merged;
		const compared = await readTreeDiffHeld(store, merged.value.tree, current.head, touched);
		if (!compared.ok) return compared;
		const headToHead = await readTreeDiffHeld(store, earlier.head, current.head, touched);
		if (!headToHead.ok) return headToHead;
		const files = sinceFiles({
			compared: compared.value,
			headToHead: headToHead.value,
			conflicted: merged.value.conflicted,
			current: currentDiff
		});
		const lines = await linesOf(files, { merged: merged.value.tree });
		return andThen(lines, (l) => ok({ files, sameBase: false, lines: l }));
	});
}

/** Whether the author changed anything beyond what the base brought. */
export function authorChanged(files: readonly SinceFile[]): boolean {
	return files.some((f) => f.kind !== 'base-only');
}
