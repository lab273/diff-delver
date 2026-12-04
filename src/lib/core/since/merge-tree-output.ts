/**
 * What `git merge-tree --write-tree --name-only -z --no-messages` says
 * (DESIGN 6.5): the tree it wrote, then the paths whose merge conflicts, each
 * once and in git's order. It is run to apply the main branch's change to the
 * reviewed version's head, so that what is left between that tree and the new
 * head is the author's change alone.
 *
 * The output is the tree's id and a NUL, then each conflicted path and a NUL;
 * git exits with 1 when there are any and 0 when there are none. A conflicted
 * file is written into the tree with conflict markers, so its content there is
 * never compared: the caller compares it head to head instead.
 */
import { repoPathFromBytes } from '../path-bytes.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { err, ok, type Result } from '../result.ts';
import { parseTreeId, type TreeId } from '../tree-id.tiny.ts';

export interface MergedTree {
	readonly tree: TreeId;
	/** The paths whose merge did not apply cleanly; empty when it did. */
	readonly conflicted: ReadonlySet<RepoPath>;
}

/** merge-tree's output did not have the shape asked for, which is a bug to report. */
export interface MergeTreeOutputInvalid {
	readonly kind: 'MergeTreeOutputInvalid';
	readonly detail: string;
}

/** The merged tree and its conflicted paths, from merge-tree's output as asked for above. */
export function readMergeTreeOutput(
	output: Uint8Array
): Result<MergedTree, MergeTreeOutputInvalid> {
	const fields: Uint8Array[] = [];
	let start = 0;
	for (let i = 0; i < output.length; i++) {
		if (output[i] !== 0) continue;
		fields.push(output.subarray(start, i));
		start = i + 1;
	}
	if (start !== output.length) {
		return err({ kind: 'MergeTreeOutputInvalid', detail: 'it does not end with a NUL' });
	}
	const [first, ...rest] = fields;
	if (first === undefined) {
		return err({ kind: 'MergeTreeOutputInvalid', detail: 'it gave no tree' });
	}
	const tree = parseTreeId(new TextDecoder().decode(first));
	if (!tree.ok) {
		return err({ kind: 'MergeTreeOutputInvalid', detail: 'its first field is not a tree id' });
	}
	const conflicted = new Set<RepoPath>();
	for (const bytes of rest) {
		const path = repoPathFromBytes(bytes);
		if (!path.ok) {
			return err({ kind: 'MergeTreeOutputInvalid', detail: 'it named a path that is not valid' });
		}
		conflicted.add(path.value);
	}
	return ok({ tree: tree.value, conflicted });
}
