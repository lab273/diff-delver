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
 *
 * `Comparisons` is the report service's side of it: each comparison kept for
 * its pair of versions, and what the pages read of it, a file's lines and an
 * image's sides by their blobs in the comparison.
 */
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import {
	comparisonTooLarge,
	MOST_DIFF_BYTES,
	type ComparedFor
} from '#lib/core/diff/diff-too-large.ts';
import type { FileDiff, FileVersion } from '#lib/core/diff/file-diff.ts';
import { describeFileChange } from '#lib/core/diff/file-unit.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import type { UnitSet } from '#lib/core/diff/unit-set.ts';
import { imageFormatOf, MAX_IMAGE_SIZE, namedAsImage } from '#lib/core/image/image-format.ts';
import { bytesToKnowDimensions } from '#lib/core/image/image-dimensions.ts';
import type { LineCount } from '#lib/core/line-count.tiny.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { Report, Revision } from '#lib/core/reports/report.ts';
import { andThen, err, ok, type Result } from '#lib/core/result.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import {
	baseNameOf,
	describeMovement,
	isUncommitted,
	movementOf,
	sinceFiles,
	touchedPaths,
	type Ancestry,
	type SinceFile,
	type SinceStart
} from '#lib/core/since/since-files.ts';
import { sinceBlocks, type SinceBlock } from '#lib/core/since/since-lines.ts';
import { sinceUnits } from '#lib/core/since/since-view.ts';
import type { TreeId } from '#lib/core/tree-id.tiny.ts';
import { TreeLineMap } from '#lib/core/update/line-map.ts';
import { MOST_FILE_BYTES } from '#lib/core/viewer/file-reader.ts';
import { reviewOf } from '../db/tables/reviews.ts';
import { revisionAt } from '../db/tables/revisions.ts';
import {
	ancestryIn,
	mergeTreesHeld,
	readBlobStart,
	readBlobWithin,
	readSnapshotLinesWithin,
	readTreeDiffHeld,
	withStoreLock,
	type Snapshot,
	type SnapshotDiffError,
	type Store,
	type StoreError
} from '../store/index.ts';
import { current, type Current } from './current-revision.ts';
import { imageSideFrom, isPlainFile } from './image-sides.ts';
import type { ReportError } from './report-error.ts';
import type { ServiceContext } from './service-context.ts';
import type {
	ChangesSince,
	ImageFile,
	ImageSide,
	PartContent,
	SinceFileContent,
	SinceViewContent
} from './service-types.ts';

/** How many comparisons are kept, the most recently used. */
const KEPT_COMPARISONS = 4;

const FIRST_LINE = lineNumberOf(1);

/**
 * A diff too large read to compare two versions of a Delve, as that
 * comparison's error, whose words fit where it was wanted, with, for an
 * update, the Delve that keeps its last version; any other result as it is.
 */
export function asComparison<T>(
	result: Result<T, ReportError>,
	comparing: ComparedFor,
	report?: ReportId
): Result<T, ReportError> {
	return result.ok || result.error.kind !== 'DiffTooLarge'
		? result
		: err(comparisonTooLarge(result.error, comparing, report));
}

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

/** A file's blocks in the changes since, and whether it is too large to draw. */
interface SinceLines {
	readonly blocks: readonly SinceBlock[];
	readonly tooLarge: SinceFileContent['tooLarge'];
}

/** A binary file's sizes and an image's sides in the changes since, as a part's. */
interface SinceSides {
	readonly sizes: PartContent['sizes'];
	readonly image: PartContent['image'];
}

/** What a part of the changes since needs of the comparison (`Comparisons.partFile`). */
export interface SincePartFile {
	readonly compared: Comparison;
	readonly file: SinceFile;
	readonly lines: SinceLines;
	readonly sides: SinceSides;
}

/**
 * The changes since an earlier version, for the report service (DESIGN 6.5):
 * each comparison made once for its pair of revisions and kept, the
 * `KEPT_COMPARISONS` used last, and what the pages read of it.
 */
export class Comparisons {
	readonly #context: ServiceContext;
	/** The comparisons between two versions made last, by the two revisions' ids. */
	readonly #comparisons = new Map<string, Promise<Result<Comparison, ReportError>>>();

	constructor(context: ServiceContext) {
		this.#context = context;
	}

	/**
	 * The changes since an earlier version of the Delve (DESIGN 6.5): the files
	 * the author changed between that version and the current one, which must be
	 * `version`, the one the page shows, and how the source moved. `start` names
	 * the earlier version, or a finished review whose version it is. Reads the
	 * store, and, only to tell new commits from a rebase, the repository's
	 * commits without writing to it; writes nothing but the merged tree's
	 * objects into the store (`compareVersions`).
	 */
	async changesSince(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	): Promise<Result<ChangesSince, ReportError>> {
		const compared = await this.compare(id, version, start);
		if (!compared.ok) return compared;
		return ok({ ...compared.value.since, files: compared.value.files });
	}

	/**
	 * One file of the changes since an earlier version, by its path in the
	 * comparison, as it draws: its hunks with each changed line's change of the
	 * current version, if any (`sinceBlocks`), and, as a part's, a binary file's
	 * sizes and an image's sides, each read by its blob in the comparison
	 * (`#sinceSides`).
	 */
	async readSinceFile(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		path: RepoPath
	): Promise<Result<SinceFileContent, ReportError>> {
		const compared = await this.compare(id, version, start);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) => f.change.path === path);
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const lines = await this.#sinceLines(compared.value, file);
		if (!lines.ok) return lines;
		const sides = await this.#sinceSides(id, version, start, compared.value, file);
		if (!sides.ok) return sides;
		return ok({ since: compared.value.since, file, ...lines.value, ...sides.value });
	}

	/** A file's blocks, with the unchanged lines below its last hunk, read from the current head. */
	async #sinceLines(
		compared: Comparison,
		file: SinceFile
	): Promise<Result<SinceLines, ReportError>> {
		const { current, currentDiff } = compared;
		const { change } = file;
		let headLines: LineCount | undefined;
		let tooLarge: SinceFileContent['tooLarge'];
		if (change.content.kind === 'text' && change.old !== undefined && change.new !== undefined) {
			const read = await readSnapshotLinesWithin(
				current,
				'new',
				change.new.path,
				FIRST_LINE,
				FIRST_LINE,
				MOST_FILE_BYTES
			);
			if (read.ok) headLines = read.value.lineCount;
			else if (read.error.kind === 'FileTooLarge')
				tooLarge = { size: read.error.size, limit: read.error.limit };
			else if (read.error.kind !== 'FileIsBinary') return read;
		}
		const inDiff = file.inDiff === undefined ? undefined : currentDiff.byPath.get(file.inDiff);
		return ok({
			blocks:
				headLines === undefined
					? (compared.blocks.get(change.path) ?? [])
					: sinceBlocks(change, inDiff, compared.oldToBase(file), headLines),
			tooLarge
		});
	}

	/**
	 * The changes since as a view of the Delve (DESIGN 6.5): the current
	 * version's changes the comparison shows, which the view's frame counts and
	 * its ticks mark, and the files it shows apart, those the author put back
	 * as they were on the main branch and those the base alone changed.
	 */
	async sinceView(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	): Promise<Result<SinceViewContent, ReportError>> {
		const compared = await this.compare(id, version, start);
		if (!compared.ok) return compared;
		return ok({
			since: compared.value.since,
			files: compared.value.files,
			units: compared.value.units
		});
	}

	/**
	 * What a part of the changes since needs of the comparison: the part's
	 * file in it, by its path in the current version's diff, with its lines
	 * (`#sinceLines`) and, as a part's, a binary file's sizes and an image's
	 * sides (`#sinceSides`).
	 */
	async partFile(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		path: RepoPath
	): Promise<Result<SincePartFile, ReportError>> {
		const compared = await this.compare(id, version, start);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) => f.inDiff === path && f.kind !== 'base-only');
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const lines = await this.#sinceLines(compared.value, file);
		if (!lines.ok) return lines;
		const sides = await this.#sinceSides(id, version, start, compared.value, file);
		if (!sides.ok) return sides;
		return ok({ compared: compared.value, file, lines: lines.value, sides: sides.value });
	}

	/**
	 * A binary file's sizes and an image's sides in the changes since, as
	 * `readPart` gives them, each side read by its blob in the comparison: the
	 * earlier side is the file's old tree's, the earlier head's or, after a
	 * rebase, the merged tree's (`earlierBlob`).
	 */
	async #sinceSides(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		compared: Comparison,
		file: SinceFile
	): Promise<Result<SinceSides, ReportError>> {
		const { change } = file;
		const { old, new: now, content: kind } = change;
		if (kind.kind === 'submodule') return ok({ sizes: undefined, image: undefined });
		const mayBeImage = (there: FileVersion | undefined): boolean =>
			there !== undefined && namedAsImage(there.path) && isPlainFile(there);
		const images = mayBeImage(old) || mayBeImage(now);
		if (kind.kind !== 'binary' && !images) return ok({ sizes: undefined, image: undefined });
		const read = async (
			side: Side,
			there: FileVersion | undefined
		): Promise<
			Result<{ readonly size: ByteSize; readonly start: Uint8Array } | undefined, ReportError>
		> => {
			if (there === undefined) return ok(undefined);
			const length = bytesToKnowDimensions(there.path);
			if (side === 'old') {
				return this.earlierBlob(id, version, start, compared, file, async (snapshot, blob) => {
					const found = await readBlobStart(snapshot, blob, length);
					if (!found.ok) return found;
					return ok(found.value.kind === 'missing' ? undefined : found.value);
				});
			}
			return this.#nowBlob(compared, there.blob, async (snapshot, blob) => {
				const found = await readBlobStart(snapshot, blob, length);
				if (!found.ok) return found;
				return ok(found.value.kind === 'missing' ? undefined : found.value);
			});
		};
		const before = await read('old', old);
		if (!before.ok) return before;
		const after = await read('new', now);
		if (!after.ok) return after;
		const sizes: PartContent['sizes'] =
			kind.kind === 'binary' ? { old: before.value?.size, new: after.value?.size } : undefined;
		if (!images) return ok({ sizes, image: undefined });
		const side = (
			there: FileVersion | undefined,
			bytes: { readonly size: ByteSize; readonly start: Uint8Array } | undefined
		): ImageSide | undefined =>
			there === undefined || bytes === undefined
				? undefined
				: imageSideFrom(there, bytes.size, bytes.start);
		const oldSide = side(old, before.value);
		const newSide = side(now, after.value);
		const shown = (s: ImageSide | undefined): boolean => s !== undefined && s.kind !== 'other';
		if (!shown(oldSide) && !shown(newSide)) return ok({ sizes, image: undefined });
		const allImages = [oldSide, newSide].every((s) => s === undefined || s.kind !== 'other');
		return ok({
			sizes,
			image: {
				old: oldSide,
				new: newSide,
				sameBytes: old !== undefined && now !== undefined && old.blob === now.blob,
				change:
					kind.kind === 'binary' && allImages
						? describeFileChange(change, { withMode: false, image: true })
						: undefined
			}
		});
	}

	/**
	 * Reads the side of a file of the changes since that is now by its blob: the
	 * current head's, which its snapshot pins, so a blob gone is a damaged store.
	 */
	async #nowBlob<T>(
		compared: Comparison,
		blob: BlobId,
		read: (snapshot: Snapshot, blob: BlobId) => Promise<Result<T | undefined, StoreError>>
	): Promise<Result<T, ReportError>> {
		const found = await read(compared.current, blob);
		if (!found.ok) return found;
		if (found.value !== undefined) return ok(found.value);
		return err({
			kind: 'StoreDamaged',
			store: compared.current.store.id,
			detail: `the store has no blob ${blob}`
		});
	}

	/**
	 * Reads the earlier side of a file of the changes since by its blob. After
	 * a rebase that blob is the merged tree's, which no ref pins: a binary file
	 * the base did not change keeps the earlier head's blob there, and one only
	 * the base changed the current base's, both pinned by their snapshots, but
	 * an SVG both changed is merged into a blob of its own, which collection
	 * may take once `GRACE_PERIOD` has passed, while the comparison is kept
	 * longer. When the store no longer has it, the comparison is made again,
	 * which writes the merged tree's objects again, and the blob read once
	 * more; `EarlierFileGone` only when even that cannot have it.
	 */
	async earlierBlob<T>(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		compared: Comparison,
		file: SinceFile,
		read: (snapshot: Snapshot, blob: BlobId) => Promise<Result<T | undefined, StoreError>>
	): Promise<Result<T, ReportError>> {
		const before = file.change.old;
		const path = file.inDiff ?? file.change.path;
		if (before === undefined) return err({ kind: 'PathNotFound', side: 'old', path });
		const first = await read(compared.current, before.blob);
		if (!first.ok) return first;
		if (first.value !== undefined) return ok(first.value);
		// Only the merged tree's blobs are no snapshot's; any other gone is a damaged store.
		if (file.oldTree !== 'merged') {
			return err({
				kind: 'StoreDamaged',
				store: compared.current.store.id,
				detail: `the store has no blob ${before.blob}`
			});
		}
		const again = await this.compare(id, version, start, compared);
		if (!again.ok) return again;
		const second = await read(again.value.current, before.blob);
		if (!second.ok) return second;
		if (second.value !== undefined) return ok(second.value);
		return err({ kind: 'EarlierFileGone', path, from: again.value.since.from });
	}

	async compare(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		stale?: Comparison
	): Promise<Result<Comparison, ReportError>> {
		const found = this.#context.db.read((q) =>
			andThen(
				current(q, id),
				(
					now
				): Result<
					{ now: Current; earlier: Revision; review: ReviewNumber | undefined },
					ReportError
				> => {
					const latest = now.revision.number;
					if (version !== latest) {
						return err({
							kind: version > latest ? 'VersionNotFound' : 'VersionOutOfDate',
							report: id,
							seen: version,
							current: latest
						});
					}
					const from = (
						number: RevisionNumber,
						review: ReviewNumber | undefined
					): Result<
						{ now: Current; earlier: Revision; review: ReviewNumber | undefined },
						ReportError
					> => {
						if (number === latest)
							return err({ kind: 'NothingSince', report: id, from: number, review });
						return andThen(revisionAt(q, id, number), (earlier) =>
							earlier === undefined
								? err({ kind: 'VersionNotFound', report: id, seen: number, current: latest })
								: ok({ now, earlier, review })
						);
					};
					switch (start.kind) {
						case 'version':
							return from(start.version, undefined);
						case 'review':
							return andThen(reviewOf(q, id, start.review), (review) =>
								review === undefined
									? err({ kind: 'ReviewNotFound', number: start.review })
									: from(review.version, review.number)
							);
					}
				}
			)
		);
		if (!found.ok) return found;
		const { now, earlier, review } = found.value;
		if (earlier.store !== now.revision.store) {
			return err({
				kind: 'VersionsApart',
				report: id,
				from: earlier.number,
				current: now.revision.number
			});
		}
		const key = `${now.revision.id}\u0000${earlier.id}`;
		// Made again when what it wrote into the store may have been collected
		// (`earlierBlob`), unless another caller has already put a new one in its place.
		if (stale !== undefined) {
			const kept = this.#comparisons.get(key);
			if (kept !== undefined) {
				const settled = await kept;
				if (
					settled.ok &&
					settled.value.files === stale.files &&
					this.#comparisons.get(key) === kept
				) {
					this.#comparisons.delete(key);
				}
			}
		}
		let comparing = this.#comparisons.get(key);
		if (comparing === undefined) {
			const made = this.#compareRevisions(now.report, earlier, now.revision);
			comparing = made;
			// A comparison that failed, or threw, is made again next time; the caller sees a throw.
			const forget = (): void => {
				if (this.#comparisons.get(key) === made) this.#comparisons.delete(key);
			};
			void made.then((result) => {
				if (!result.ok) forget();
			}, forget);
		}
		this.#comparisons.delete(key);
		this.#comparisons.set(key, comparing);
		while (this.#comparisons.size > KEPT_COMPARISONS) {
			const oldest = this.#comparisons.keys().next();
			if (oldest.done === true) break;
			this.#comparisons.delete(oldest.value);
		}
		const compared = await comparing;
		if (!compared.ok) return compared;
		return ok({ ...compared.value, since: { ...compared.value.since, review } });
	}

	/** The comparison between an earlier revision and the current one, made once for each pair. */
	async #compareRevisions(
		report: Report,
		earlier: Revision,
		now: Revision
	): Promise<Result<Comparison, ReportError>> {
		const content = await this.#context.contentOf(report, now);
		if (!content.ok) return content;
		const earlierSnapshot = await this.#context.snapshotOf(report, earlier);
		if (!earlierSnapshot.ok) return earlierSnapshot;
		const earlierDiff = await this.#context.diffOf(earlierSnapshot.value);
		if (!earlierDiff.ok) return earlierDiff;
		const compared = await compareVersions(
			{
				earlier: earlierSnapshot.value,
				earlierDiff: earlierDiff.value,
				current: content.value.snapshot,
				currentDiff: content.value.diff
			},
			this.#context.mostDiffBytes
		);
		if (!compared.ok) return asComparison(compared, 'since');
		const ancestry = await this.#ancestry(report, earlier, now, content.value.snapshot.store);
		const movement = movementOf(compared.value.sameBase, ancestry, isUncommitted(report.source));
		const base = baseNameOf(report.source, now.baseRef);
		const currentDiff = content.value.diff;
		const blocks = new Map<RepoPath, readonly SinceBlock[]>();
		for (const file of compared.value.files) {
			const inDiff = file.inDiff === undefined ? undefined : currentDiff.byPath.get(file.inDiff);
			blocks.set(
				file.change.path,
				sinceBlocks(file.change, inDiff, compared.value.oldToBase(file), undefined)
			);
		}
		const units = sinceUnits(
			compared.value.files
				.filter((file) => file.kind !== 'base-only')
				.map((file) => ({ file, blocks: blocks.get(file.change.path) ?? [] })),
			currentDiff
		);
		return ok({
			since: {
				version: now.number,
				from: earlier.number,
				review: undefined,
				movement,
				base,
				movementWords: describeMovement(movement, authorChanged(compared.value.files), base)
			},
			files: compared.value.files,
			blocks,
			oldToBase: compared.value.oldToBase,
			units,
			current: content.value.snapshot,
			currentDiff
		});
	}

	/**
	 * How the commits that hold the author's work in two versions are related:
	 * their heads' commits, or, for uncommitted changes, which have none, their
	 * bases'. Asked in the store with the repository's objects borrowed, read
	 * only, since a local source's commits are kept there alone; a pull
	 * request's downloads are in the store. Unknown when either has no commit
	 * or git cannot tell.
	 */
	async #ancestry(
		report: Report,
		earlier: Revision,
		now: Revision,
		store: Store
	): Promise<Ancestry> {
		const heads = earlier.headCommit !== undefined || now.headCommit !== undefined;
		const from = heads ? earlier.headCommit : earlier.baseCommit;
		const to = heads ? now.headCommit : now.baseCommit;
		if (from === undefined || to === undefined) return 'unknown';
		const repo = await this.#context.repositoryOf(report);
		return ancestryIn(store, from, to, repo.ok ? repo.value.objects : undefined);
	}

	/**
	 * A side of an image of the changes since, read by its blob in them: the
	 * old side as it was in the earlier version, and, for a file they show
	 * apart (`apart`, by its path in them), the side that is now too.
	 */
	async readSinceImage(
		id: ReportId,
		version: RevisionNumber,
		since: SinceStart,
		side: Side,
		path: RepoPath,
		apart: boolean
	): Promise<Result<ImageFile, ReportError>> {
		const compared = await this.compare(id, version, since);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) =>
			apart ? f.change.path === path : f.inDiff === path && f.kind !== 'base-only'
		);
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const there = file.change[side];
		if (there === undefined) return err({ kind: 'PathNotFound', side, path });
		if (
			file.change.content.kind === 'submodule' ||
			!namedAsImage(there.path) ||
			!isPlainFile(there)
		) {
			return err({ kind: 'NotAnImage', side, path });
		}
		const within = async (snapshot: Snapshot, blob: BlobId) => {
			const found = await readBlobWithin(snapshot, blob, MAX_IMAGE_SIZE);
			if (!found.ok) return found;
			return ok(found.value.kind === 'missing' ? undefined : found.value);
		};
		const read =
			side === 'old'
				? await this.earlierBlob(id, version, since, compared.value, file, within)
				: await this.#nowBlob(compared.value, there.blob, within);
		if (!read.ok) return read;
		if (read.value.kind === 'large') {
			return err({ kind: 'ImageTooLarge', side, path, size: read.value.size });
		}
		const format = imageFormatOf(there.path, read.value.bytes);
		if (format === undefined) return err({ kind: 'NotAnImage', side, path });
		return ok({ format, bytes: read.value.bytes });
	}
}
