/**
 * Merging trees and asking about history in the store, for the changes since
 * a review (DESIGN 6.5).
 *
 * `mergeTreesHeld` applies one tree's change to another, as git would merge
 * it: `git merge-tree --write-tree --merge-base=<tree>`, which takes trees for
 * all three of its arguments (on git 2.45, the oldest diff delver runs on, as
 * on later ones: given a merge base, `real_merge` reads each with
 * `repo_get_oid_treeish` and `parse_tree_indirect`). It writes the merged
 * tree, and the blobs of files merged within, into the store, and nothing into
 * any repository. Those objects belong to no snapshot, so the store's garbage
 * collection keeps them for its grace period (`GRACE_PERIOD`, an hour) and
 * then removes them; a caller holds the store (`withStoreLock`) from the merge
 * to its last read of the tree, which a collection waits for, so the tree is
 * never collected under it. The same three trees always give the same tree.
 *
 * `ancestryIn` asks whether one commit is in another's history, in the store,
 * with a repository's objects borrowed read-only, since a local source's
 * commits are kept only there; it writes nothing.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import { EMPTY_TREE } from '#lib/core/object-format.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { readMergeTreeOutput, type MergedTree } from '#lib/core/since/merge-tree-output.ts';
import type { Ancestry } from '#lib/core/since/since-files.ts';
import type { TreeId } from '#lib/core/tree-id.tiny.ts';
import { borrowObjects } from '../git/alternates.ts';
import { runGit } from '../git/run-git.ts';
import type { StoreError } from './store-error.ts';
import { withStoreLock } from './store-lock.ts';
import type { Store } from './store.ts';

/**
 * `theirs` with the change from `base` to `ours` applied, and the paths where
 * it did not apply cleanly, which the tree holds with conflict markers. No
 * attributes apply, so no merge driver of the reviewed repository's runs, and
 * only the store's own settings: it is diff delver's.
 */
export async function mergeTreesHeld(
	store: Store,
	base: TreeId,
	ours: TreeId,
	theirs: TreeId
): Promise<Result<MergedTree, StoreError>> {
	const merged = await runGit({
		cwd: store.dir,
		args: [
			`--attr-source=${EMPTY_TREE[store.objectFormat]}`,
			'-c',
			'core.attributesFile=',
			'-c',
			'merge.conflictStyle=merge',
			'merge-tree',
			'--write-tree',
			'--name-only',
			'-z',
			'--no-messages',
			`--merge-base=${base}`,
			'--end-of-options',
			ours,
			theirs
		],
		// 1: the merge has conflicts, and the output says which.
		acceptExit: [1]
	});
	if (!merged.ok) return merged;
	const read = readMergeTreeOutput(merged.value.stdout);
	if (!read.ok) {
		return err({ kind: 'StoreDamaged', store: store.id, detail: read.error.detail });
	}
	return ok(read.value);
}

/** `mergeTreesHeld` with the store held, for a caller that does not hold it already. */
export function mergeTrees(
	store: Store,
	base: TreeId,
	ours: TreeId,
	theirs: TreeId
): Promise<Result<MergedTree, StoreError>> {
	return withStoreLock(store.dir, 'shared', () => mergeTreesHeld(store, base, ours, theirs));
}

/**
 * How `earlier` is related to `later`: the same commit, an ancestor of it, or
 * not; `unknown` when git cannot tell, as when either commit, or the history
 * between them, is in neither the store nor `borrow`, a repository's object
 * folder read without writing to it.
 */
export async function ancestryIn(
	store: Store,
	earlier: CommitId,
	later: CommitId,
	borrow: AbsolutePath | undefined
): Promise<Ancestry> {
	if (earlier === later) return 'same';
	const asked = await withStoreLock(store.dir, 'shared', () =>
		runGit({
			cwd: store.dir,
			args: ['merge-base', '--is-ancestor', '--end-of-options', earlier, later],
			acceptExit: [1],
			...(borrow === undefined ? {} : { env: borrowObjects(borrow) })
		})
	);
	if (!asked.ok) return 'unknown';
	return asked.value.exitCode === undefined ? 'descends' : 'other';
}
