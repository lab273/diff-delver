/**
 * The snapshot store (DESIGN 3.2): diff delver's own bare git repository per
 * reviewed repository, in the data directory, holding snapshots of two trees.
 * Import the store from here.
 *
 * ```ts
 * const store = await ensureStore(dataDir, storeId, 'sha1', repositoryNameOf(repoDir));
 * const taken = await takeSnapshot(store.value, async (writer) => ok({ base, head, copyFrom }));
 * const diff = await readSnapshotDiff(taken.value.snapshot);
 * const file = await readSnapshotFile(taken.value.snapshot, 'new', path);
 * ```
 *
 * Sources build on `takeSnapshot`; the git source is in `#lib/server/sources/git`.
 */
export { machineDataDirectory } from './data-directory.ts';
export { delveDiskUsage, storeSizeOnDisk } from './disk-usage.ts';
export { ancestryIn, mergeTrees, mergeTreesHeld } from './merge-trees.ts';
export { withStoreLock } from './store-lock.ts';
export type { ShortLivedFolder } from './stale-folders.ts';
export { GRACE_PERIOD, removeStaleFolders } from './stale-folders.ts';
export { blobsHeld } from './held-blobs.ts';
export type { Store } from './store.ts';
export {
	checkStoreUsable,
	collectGarbage,
	deleteRefsUnder,
	FETCHING_REFS,
	ensureStore,
	listStores,
	openStore,
	storeDirectory,
	storesPackedSince,
	STORES_FOLDER
} from './store.ts';
export type {
	PreparedTrees,
	Snapshot,
	SnapshotRef,
	StoreWriter,
	TakenSnapshot
} from './snapshots.ts';
export {
	copyObjects,
	copyTrees,
	deleteSnapshot,
	listSnapshots,
	openSnapshot,
	openSnapshotRef,
	SNAPSHOT_REFS,
	snapshotRefOf,
	takeSnapshot
} from './snapshots.ts';
export type {
	BlobStart,
	GrepFound,
	GrepRequest,
	SnapshotEntry,
	SnapshotFile,
	SnapshotFileStart,
	SnapshotLines,
	SnapshotLinesReach,
	TreeBlob,
	TreeEntry
} from './read-snapshot.ts';
export {
	generatedPaths,
	grepSnapshot,
	listSnapshotBlobs,
	listSnapshotPaths,
	readBlobSizes,
	readBlobStart,
	readBlobWithin,
	readSnapshotDiff,
	readSnapshotFile,
	readSnapshotFileWithin,
	readSnapshotFileStart,
	readSnapshotLines,
	readSnapshotLinesWithin,
	readTreeDiff,
	readTreeDiffAround,
	readTreeDiffHeld,
	MOST_DIFF_PATHSPEC_CHARACTERS,
	snapshotEntries,
	snapshotLineCountWithin,
	snapshotLinesReach,
	snapshotBlob,
	snapshotEntry
} from './read-snapshot.ts';
export type {
	DataDirectoryUnusable,
	FileIsBinary,
	FileTooLarge,
	FileLookupError,
	LinesError,
	PathIsDirectory,
	PathIsSubmodule,
	PathNotFound,
	SnapshotDiffError,
	SnapshotNotFound,
	StoreDamaged,
	StoreError,
	StoreNotFound
} from './store-error.ts';
export {
	describeLinesError,
	describeSnapshotDiffError,
	describeStoreError
} from './store-error.ts';
