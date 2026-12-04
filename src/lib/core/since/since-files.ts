/**
 * The changes since a review (DESIGN 6.5), pure: which files the author
 * changed between an earlier version M and the current version N, how each is
 * compared, and how the source moved between the two.
 *
 * The daemon gives git's diffs, each limited to the files either version's
 * diff touches (`touchedPaths`):
 *
 * - When M's and N's bases are the same tree, `compared` is head M against
 *   head N, and every file in it is the author's.
 * - When the base moved, `compared` is the earlier head with the base's change
 *   applied (git merge-tree, `merge-tree-output.ts`) against head N, and
 *   `headToHead` is head M against head N. A file of `compared` is the
 *   author's unless its merge conflicted; a conflicted file is drawn from
 *   `headToHead` instead, marked so; and a file only `headToHead` has changed
 *   only because the base moved, and is listed apart, with its head-to-head
 *   lines, so a page can fold it away. A conflicted file whose head is the
 *   same in M and N has no lines to draw head to head, and is not listed: the
 *   reviewer would see what they saw.
 *
 * A file of the comparison that version N's diff does not touch is the same
 * in N's head as in its base: the author put it back as it was on the main
 * branch, which it says (`putBack`).
 */
import { baseRefRevision, type BaseRef } from '../base-ref.tiny.ts';
import type { Diff } from '../diff/diff.ts';
import { filePaths, hunksOf, type FileDiff } from '../diff/file-diff.ts';
import { describeFileChange } from '../diff/file-unit.ts';
import { lineCountOf, type LineCount } from '../line-count.tiny.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import type { ReviewNumber } from '../review-number.tiny.ts';
import type { RevisionNumber } from '../revision-number.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { ReportSource } from '../reports/report.ts';
import { parseRevision, type Revision } from '../revision.tiny.ts';
import { revisionInWords } from '../sources/git-source-spec.ts';

/** Where the changes since start: an earlier version, or a finished review's version. */
export type SinceStart =
	| { readonly kind: 'version'; readonly version: RevisionNumber }
	| { readonly kind: 'review'; readonly review: ReviewNumber };

/**
 * How a file of the comparison is compared: the author's change alone
 * (`author`); head to head because the base's change did not apply cleanly to
 * it (`conflicted`); or head to head, listed apart, because only the base's
 * change touched it (`base-only`).
 */
export type SinceFileKind = 'author' | 'conflicted' | 'base-only';

/** Which tree the old side of a file of the comparison is read from. */
export type SinceOldTree =
	/** The earlier version's head with the base's change applied. */
	| 'merged'
	/** The earlier version's head itself. */
	| 'earlier-head';

export interface SinceFile {
	readonly kind: SinceFileKind;
	/** git's diff of the file from its old tree to the current version's head: what is drawn. */
	readonly change: FileDiff;
	readonly oldTree: SinceOldTree;
	/** The author put it back as it was on the main branch: no change of the current version. */
	readonly putBack: boolean;
	/** Its path in the current version's diff, when that diff has it. */
	readonly inDiff: RepoPath | undefined;
	/** How the file changed since, in words: "changed", "added", "renamed from src/old.ts". */
	readonly words: ReviewerMessage;
	/** Its lines added and removed since. */
	readonly added: LineCount;
	readonly removed: LineCount;
}

/** Every path, old and new, of the files of some diffs: what the comparison is limited to. */
export function touchedPaths(diffs: readonly (readonly FileDiff[])[]): ReadonlySet<RepoPath> {
	const paths = new Set<RepoPath>();
	for (const files of diffs)
		for (const file of files) for (const p of filePaths(file)) paths.add(p);
	return paths;
}

/** What `sinceFiles` reads: git's diffs, held to the touched paths, and the current version's diff. */
export interface SinceInput {
	/** Old tree against head N: head M when the base is the same, else the merged tree. */
	readonly compared: readonly FileDiff[];
	/** Head M against head N, when the base moved; undefined when it did not. */
	readonly headToHead: readonly FileDiff[] | undefined;
	/** The paths whose merge conflicted; empty when the base did not move. */
	readonly conflicted: ReadonlySet<RepoPath>;
	/** The current version's diff. */
	readonly current: Diff;
}

/** The files of the comparison, in path order. */
export function sinceFiles(input: SinceInput): readonly SinceFile[] {
	const { compared, headToHead, conflicted, current } = input;
	const byNewPath = new Map<RepoPath, RepoPath>();
	const deletedByOldPath = new Map<RepoPath, RepoPath>();
	const currentPaths = new Set<RepoPath>();
	for (const { file } of current.files) {
		for (const p of filePaths(file)) currentPaths.add(p);
		if (file.new !== undefined) byNewPath.set(file.new.path, file.path);
		else if (file.old !== undefined) deletedByOldPath.set(file.old.path, file.path);
	}
	const of = (change: FileDiff, kind: SinceFileKind, oldTree: SinceOldTree): SinceFile => {
		// The side the file is on now: its new path, or for a file deleted since, its old one.
		const now = change.new?.path ?? change.old?.path;
		const inDiff =
			change.new !== undefined
				? byNewPath.get(change.new.path)
				: change.old === undefined
					? undefined
					: deletedByOldPath.get(change.old.path);
		let added = 0;
		let removed = 0;
		for (const hunk of hunksOf(change)) {
			for (const line of hunk.lines) {
				if (line.kind === 'added') added += 1;
				else if (line.kind === 'deleted') removed += 1;
			}
		}
		return {
			kind,
			change,
			oldTree,
			putBack: kind !== 'base-only' && now !== undefined && !currentPaths.has(now),
			inDiff,
			words: describeFileChange(change),
			added: lineCountOf(added),
			removed: lineCountOf(removed)
		};
	};
	if (headToHead === undefined) {
		return sortedByPath(compared.map((change) => of(change, 'author', 'earlier-head')));
	}
	const files: SinceFile[] = [];
	const covered = new Set<RepoPath>();
	for (const change of compared) {
		const paths = filePaths(change);
		if (paths.some((p) => conflicted.has(p))) continue;
		for (const p of paths) covered.add(p);
		files.push(of(change, 'author', 'merged'));
	}
	for (const change of headToHead) {
		const paths = filePaths(change);
		if (paths.some((p) => covered.has(p))) continue;
		const kind = paths.some((p) => conflicted.has(p)) ? 'conflicted' : 'base-only';
		files.push(of(change, kind, 'earlier-head'));
	}
	return sortedByPath(files);
}

function sortedByPath(files: readonly SinceFile[]): readonly SinceFile[] {
	return files.toSorted((a, b) =>
		a.change.path < b.change.path ? -1 : a.change.path > b.change.path ? 1 : 0
	);
}

/**
 * Whether one commit is in another's history, as git says: the same commit,
 * a later one that descends from it, another one, or it could not be told
 * (a commit missing from the store and the repository, or none to compare).
 */
export type Ancestry = 'same' | 'descends' | 'other' | 'unknown';

/**
 * How the source moved between the two versions (DESIGN 6.5): new commits on
 * top of the earlier ones, whether or not the base moved too, as when the main
 * branch was merged in; rebased, when the base moved and the earlier work is
 * not in the new history; uncommitted changes on a newer commit, as when some
 * of them were committed; or only that it changed, as an amended commit or
 * edited working tree does.
 */
export type SourceMovement =
	| { readonly kind: 'new-commits'; readonly baseMoved: boolean }
	| { readonly kind: 'rebased' }
	| { readonly kind: 'newer-commit' }
	| { readonly kind: 'changed' };

/**
 * How the source moved, from whether the bases are the same tree and how the
 * commits that hold the author's work are related: the heads' commits, or,
 * for uncommitted changes, which have no head commit, the bases'. Uncommitted
 * changes whose base moved are on a newer commit, however it came there.
 */
export function movementOf(
	sameBase: boolean,
	ancestry: Ancestry,
	uncommitted: boolean
): SourceMovement {
	if (uncommitted) return sameBase ? { kind: 'changed' } : { kind: 'newer-commit' };
	if (ancestry === 'descends') return { kind: 'new-commits', baseMoved: !sameBase };
	return sameBase ? { kind: 'changed' } : { kind: 'rebased' };
}

/**
 * The base's name, where the Delve knows it (DESIGN 6.5), by the rule the
 * Delve's title names a revision by (`revisionInWords`): a full ref name as
 * people say it, `refs/heads/main` as `main` and `refs/tags/v1` as `v1`.
 * `baseRef` is the ref the current version's base was named by when it was
 * taken, as git resolved it or GitHub gave a pull request's base branch, and
 * is the name when there is one. A version keeps none when an earlier diff
 * delver took it, or when git could not name a ref for its base, as for a
 * name that is both a branch and a tag; its name is then read from the
 * source as written: the branch a range is compared with, as `main..feature`
 * or `origin/main...HEAD` names it, none for a commit id, `HEAD` or an
 * expression such as `HEAD~2`. Undefined for every other source, which a
 * sentence then calls "a newer base".
 */
export function baseNameOf(
	source: ReportSource,
	baseRef: BaseRef | undefined
): Revision | undefined {
	if (baseRef !== undefined) {
		const name = parseRevision(revisionInWords(baseRefRevision(baseRef)));
		return name.ok ? name.value : undefined;
	}
	if (source.kind !== 'git' || source.spec.kind !== 'range') return undefined;
	const from = source.spec.from;
	if (!/^[A-Za-z0-9._/-]+$/.test(from)) return undefined;
	// Only a name with no `refs/` before it can be the checked-out commit or a commit's id.
	if (!from.startsWith('refs/') && (from === 'HEAD' || /^[0-9a-f]{7,64}$/.test(from))) {
		return undefined;
	}
	const name = parseRevision(revisionInWords(from));
	return name.ok ? name.value : undefined;
}

/** Whether a source is uncommitted changes, whose base is the commit they were made on. */
export function isUncommitted(source: ReportSource): boolean {
	return (
		source.kind === 'git' && (source.spec.kind === 'working-tree' || source.spec.kind === 'staged')
	);
}

function baseWords(base: Revision | undefined): string {
	return base ?? 'a newer base';
}

/**
 * How the source moved, in the words a sentence about it uses (DESIGN 6.5:
 * "Since your review 1: rebased onto main, then changed."), with whether the
 * author changed anything beyond what the base brought, and the base's name
 * where it is known.
 */
export function describeMovement(
	movement: SourceMovement,
	authorChanged: boolean,
	base: Revision | undefined
): ReviewerMessage {
	const then = authorChanged ? ', then changed' : '';
	switch (movement.kind) {
		case 'new-commits':
			return reviewerMessage(
				movement.baseMoved ? `${baseWords(base)} merged in${then}` : 'new commits'
			);
		case 'rebased':
			return reviewerMessage(`rebased onto ${baseWords(base)}${then}`);
		case 'newer-commit':
			return reviewerMessage(`on a newer commit${then}`);
		case 'changed':
			return reviewerMessage('changed');
	}
}

/**
 * The line that folds away the files only the base changed (DESIGN 6.5),
 * closed to start with: "Changed only by the rebase onto main (4 files)".
 */
export function describeBaseOnly(
	movement: SourceMovement,
	count: number,
	base: Revision | undefined
): ReviewerMessage {
	const files = count === 1 ? '1 file' : `${String(count)} files`;
	switch (movement.kind) {
		case 'rebased':
			return reviewerMessage(`Changed only by the rebase onto ${baseWords(base)} (${files})`);
		case 'new-commits':
			return reviewerMessage(
				movement.baseMoved
					? `Changed only by merging ${baseWords(base)} in (${files})`
					: `Changed only by the commits under the changes (${files})`
			);
		case 'newer-commit':
		case 'changed':
			return reviewerMessage(`Changed only by the commits under the changes (${files})`);
	}
}
