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
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import { MOST_DIFF_BYTES } from '#lib/core/diff/diff-too-large.ts';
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
import type { UnitSet } from '#lib/core/diff/unit-set.ts';
import type { SinceBlock } from '#lib/core/since/since-lines.ts';
import type { ChangesSince } from './service-types.ts';

/** The two versions compared: their snapshots, in one store, and their diffs. */
export interface ComparedVersions {
	readonly earlier: Snapshot;
	readonly earlierDiff: Diff;
	readonly current: Snapshot;
	readonly currentDiff: Diff;
}

/**
 * The files of the comparison, and how each one's old tree's lines map to the
 * current base, so a deleted line can be told to be a line of the current
 * base, and so a change of the current version.
 */
export interface Compared {
	readonly files: readonly SinceFile[];
	/** Whether the two versions' bases are the same tree. */
	readonly sameBase: boolean;
	/** git's diff from the current base to a file's old tree, as a map of that tree's lines. */
	readonly oldToBase: (file: SinceFile) => TreeLineMap;
}

/**
 * The comparison between two versions, with git's diff from the current base
 * to each old tree, the merged tree's and the earlier head's, limited to the
 * comparison's files and the current diff's paths for them: read once for
 * every file, so a page reading its files one by one compares them once.
 */
export function compareVersions(
	versions: ComparedVersions,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<Compared, StoreError | SnapshotDiffError>> {
	const { earlier, current, earlierDiff, currentDiff } = versions;
	const store = current.store;
	const touched = touchedPaths([
		earlierDiff.files.map((f) => f.file),
		currentDiff.files.map((f) => f.file)
	]);
	/** Every old path of these files, and the current base's path for each that the diff has. */
	const oldPaths = (files: readonly SinceFile[]): ReadonlySet<RepoPath> => {
		const paths = new Set<RepoPath>();
		for (const file of files) {
			const old = file.change.old;
			if (old === undefined) continue;
			paths.add(old.path);
			const basePath =
				file.inDiff === undefined ? undefined : currentDiff.byPath.get(file.inDiff)?.file.old?.path;
			if (basePath !== undefined) paths.add(basePath);
		}
		return paths;
	};
	const mapTo = async (
		tree: TreeId,
		files: readonly SinceFile[]
	): Promise<Result<TreeLineMap, StoreError | SnapshotDiffError>> => {
		const paths = oldPaths(files);
		if (paths.size === 0) return ok(TreeLineMap.of({ kind: 'diff', files: [] }));
		const toOld = await readTreeDiffHeld(store, current.base, tree, paths, limit);
		return andThen(toOld, (diff: readonly FileDiff[]) =>
			ok(TreeLineMap.of({ kind: 'diff', files: diff }))
		);
	};
	return withStoreLock(store.dir, 'shared', async () => {
		if (earlier.base === current.base) {
			const compared = await readTreeDiffHeld(store, earlier.head, current.head, touched, limit);
			if (!compared.ok) return compared;
			const files = sinceFiles({
				compared: compared.value,
				headToHead: undefined,
				conflicted: new Set(),
				current: currentDiff
			});
			const toHead = await mapTo(earlier.head, files);
			return andThen(toHead, (map) => ok({ files, sameBase: true, oldToBase: () => map }));
		}
		const merged = await mergeTreesHeld(store, earlier.base, current.base, earlier.head);
		if (!merged.ok) return merged;
		const compared = await readTreeDiffHeld(store, merged.value.tree, current.head, touched, limit);
		if (!compared.ok) return compared;
		const headToHead = await readTreeDiffHeld(store, earlier.head, current.head, touched, limit);
		if (!headToHead.ok) return headToHead;
		const files = sinceFiles({
			compared: compared.value,
			headToHead: headToHead.value,
			conflicted: merged.value.conflicted,
			current: currentDiff
		});
		const toMerged = await mapTo(
			merged.value.tree,
			files.filter((f) => f.oldTree === 'merged')
		);
		if (!toMerged.ok) return toMerged;
		const toHead = await mapTo(
			earlier.head,
			files.filter((f) => f.oldTree === 'earlier-head')
		);
		if (!toHead.ok) return toHead;
		const byTree = { merged: toMerged.value, earlierHead: toHead.value };
		return ok({
			files,
			sameBase: false,
			oldToBase: (file: SinceFile) =>
				file.oldTree === 'merged' ? byTree.merged : byTree.earlierHead
		});
	});
}

/** Whether the author changed anything beyond what the base brought. */
export function authorChanged(files: readonly SinceFile[]): boolean {
	return files.some((f) => f.kind !== 'base-only');
}

/**
 * The comparison between two versions that `changesSince`, `readSinceFile`
 * and the view of it share (DESIGN 6.5), kept for each pair of versions, as a
 * diff search's index is: the two versions' snapshots never change.
 */
export interface Comparison {
	readonly since: Omit<ChangesSince, 'files'>;
	readonly files: readonly SinceFile[];
	/** Each file's blocks, by its path in the comparison, without the unchanged lines below its last hunk. */
	readonly blocks: ReadonlyMap<RepoPath, readonly SinceBlock[]>;
	readonly oldToBase: Compared['oldToBase'];
	/** The current version's changes the comparison shows (`sinceUnits`). */
	readonly units: UnitSet;
	readonly current: Snapshot;
	readonly currentDiff: Diff;
}
