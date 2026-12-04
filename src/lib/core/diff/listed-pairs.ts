/**
 * Some files of a diff's listing, each read exactly as the whole diff has it,
 * without the whole diff's patches.
 *
 * git pairs renames and copies across the whole diff, and a diff limited by
 * pathspecs may pair them otherwise: past its rename limit the whole diff
 * finds no inexact renames, while the few paths of a pathspec do. So the
 * listing of the whole diff is taken as the truth, and each of its entries is
 * read on its own: entry `i` is put at the name `i` of two trees made for the
 * purpose, its old side in the one and its new side in the other, and the two
 * trees are diffed with renames off. Each name's patch is then the patch of
 * that entry's two blobs, as the whole diff writes it, and is labelled with
 * the listing's status, paths, modes and similarity.
 */
import { err, type Result } from '../result.ts';
import { fileCountOf } from '../file-count.tiny.ts';
import { fileModeKind } from '../file-mode.tiny.ts';
import { patchCountOf } from '../patch-count.tiny.ts';
import type { DiffOutputError } from './diff-output-error.ts';
import { joinListingAndPatch, patchesFor } from './diff-tree-output.ts';
import type { FileDiff } from './file-diff.ts';
import { parsePatch, type PatchSection } from './patch.ts';
import { parseRawListing, type RawEntry, type RawSide } from './raw-listing.ts';

/** `git mktree -z` input for the two trees that hold each entry's sides by its index. */
export function listedPairTrees(entries: readonly RawEntry[]): {
	readonly old: string;
	readonly new: string;
} {
	const tree = (side: (entry: RawEntry) => RawSide | undefined): string =>
		entries
			.map((entry, index) => {
				const at = side(entry);
				if (at?.blob === undefined) return '';
				const type = fileModeKind(at.mode) === 'submodule' ? 'commit' : 'blob';
				return `${at.mode} ${type} ${at.blob}\t${String(index)}\0`;
			})
			.join('');
	return {
		old: tree((entry) => (entry.status === 'added' ? undefined : entry.old)),
		new: tree((entry) => (entry.status === 'deleted' ? undefined : entry.new))
	};
}

const NO_CHANGE: PatchSection = {
	newFile: false,
	deletedFile: false,
	renamed: false,
	copied: false,
	binary: false,
	hunks: []
};

/**
 * The listed files, in the listing's order, from `output`, the diff of the
 * two trees `listedPairTrees` describes, with renames off.
 */
export function filesOfListedPairs(
	entries: readonly RawEntry[],
	output: Uint8Array
): Result<readonly FileDiff[], DiffOutputError> {
	const read = parseRawListing(output);
	if (!read.ok) return read;
	const sections = parsePatch(read.value.patch);
	if (!sections.ok) return sections;
	const byIndex = new Map<string, readonly PatchSection[]>();
	let next = 0;
	for (const entry of read.value.entries) {
		const count = patchesFor(entry);
		byIndex.set(
			entry.status === 'deleted' ? entry.old.path : entry.new.path,
			sections.value.slice(next, next + count)
		);
		next += count;
	}
	if (next !== sections.value.length) {
		return err({
			kind: 'PatchCountMismatch',
			listedFiles: fileCountOf(read.value.entries.length),
			expectedPatches: patchCountOf(next),
			foundPatches: patchCountOf(sections.value.length)
		});
	}
	const labelled = entries.flatMap((entry, index) => {
		const own = byIndex.get(String(index)) ?? [];
		if (entry.status !== 'renamed' && entry.status !== 'copied') return own;
		// The same blob and mode on both sides: git writes no patch, and the whole diff a header alone.
		const [section = NO_CHANGE, ...rest] = own;
		const plain = !section.newFile && !section.deletedFile && !section.renamed && !section.copied;
		if (!plain || rest.length > 0) return own;
		return [{ ...section, renamed: entry.status === 'renamed', copied: entry.status === 'copied' }];
	});
	return joinListingAndPatch(entries, labelled);
}
