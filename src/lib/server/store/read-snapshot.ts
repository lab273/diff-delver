/**
 * Reading a snapshot: its diff, any file of either tree, the paths of a tree, and
 * which changed files the head tree marks as generated. Everything is read from
 * the store alone, so it works after the reviewed repository has changed, been
 * collected or been deleted. Paths are bytes to git and are passed to it on
 * stdin, never as arguments, so paths that are not UTF-8 work too.
 */
import { parseBlobId, type BlobId } from '#lib/core/blob-id.tiny.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { filesTouching, type FileDiff } from '#lib/core/diff/file-diff.ts';
import {
	fileModeKind,
	parseFileMode,
	type FileMode,
	type FileModeKind
} from '#lib/core/file-mode.tiny.ts';
import { LineTally, linesOf, looksBinary } from '#lib/core/file-text.ts';
import { parseLineCount, type LineCount } from '#lib/core/line-count.tiny.ts';
import { parseLineNumber, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { repoPathBytes, repoPathFromBytes } from '#lib/core/path-bytes.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import {
	GrepRecordCount,
	grepPathspec,
	readGrepOutput,
	type GrepLine,
	type SearchStopped
} from '#lib/core/search/repository-search.ts';
import type { SearchText } from '#lib/core/search/search-text.tiny.ts';
import type { TreeId } from '#lib/core/tree-id.tiny.ts';
import { MOST_DIFF_BYTES } from '#lib/core/diff/diff-too-large.ts';
import { readDiffDirect, readDiffListingDirect, readListedFilesDirect } from '../git/read-diff.ts';
import { runGit } from '../git/run-git.ts';
import type {
	FileIsBinary,
	FileLookupError,
	FileTooLarge,
	LinesError,
	SnapshotDiffError,
	StoreError
} from './store-error.ts';
import { withStoreLock } from './store-lock.ts';
import type { Snapshot } from './snapshots.ts';
import type { Store } from './store.ts';

/** A file of one of a snapshot's trees. */
export interface SnapshotFile {
	readonly path: RepoPath;
	readonly side: Side;
	readonly mode: FileMode;
	/** What the mode means: a regular or executable file, or a symbolic link, whose bytes are its target. */
	readonly kind: FileModeKind;
	readonly blob: BlobId;
	readonly size: ByteSize;
	/** Whether git would call it binary: a NUL byte in its first 8000 bytes. */
	readonly binary: boolean;
	readonly bytes: Uint8Array;
}

/** The start of a file of one of a snapshot's trees, with how large the whole file is. */
export interface SnapshotFileStart {
	readonly path: RepoPath;
	readonly side: Side;
	readonly mode: FileMode;
	readonly kind: FileModeKind;
	readonly blob: BlobId;
	readonly size: ByteSize;
	/** Its first bytes, as many as were asked for or the whole file when it is shorter. */
	readonly start: Uint8Array;
}

/** Some lines of a text file of a snapshot. */
export interface SnapshotLines {
	/** The lines asked for that exist, each with its number. */
	readonly lines: readonly { readonly number: LineNumber; readonly text: LineText }[];
	/** How many lines the whole file has. */
	readonly lineCount: LineCount;
}

/** One entry of a tree, for a file opener. */
export interface TreeEntry {
	readonly path: RepoPath;
	readonly mode: FileMode;
	readonly kind: FileModeKind;
}

function treeOf(snapshot: Snapshot, side: Side): TreeId {
	switch (side) {
		case 'old':
			return snapshot.base;
		case 'new':
			return snapshot.head;
	}
}

function damaged(snapshot: Snapshot, detail: string): StoreError {
	return { kind: 'StoreDamaged', store: snapshot.store.id, detail };
}

/** Runs a read with the store held, so garbage collection waits for it. */
function reading<T>(snapshot: Snapshot, read: () => Promise<T>): Promise<T> {
	return withStoreLock(snapshot.store.dir, 'shared', read);
}

/**
 * The snapshot's diff, one entry per changed file, with the one fixed diff
 * command; `DiffTooLarge` when git's output is past `limit`.
 */
export function readSnapshotDiff(
	snapshot: Snapshot,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly FileDiff[], SnapshotDiffError>> {
	return reading(snapshot, () =>
		readDiffDirect(
			snapshot.store.dir,
			snapshot.base,
			snapshot.head,
			snapshot.store.objectFormat,
			undefined,
			limit
		)
	);
}

/**
 * The most characters of pathspecs given to one `diff-tree` (`readTreeDiff`),
 * well under Linux's limit on a command line. A UTF-16 unit is at most three
 * bytes, so this is at most 768 KiB of arguments, under the usual 2 MiB for
 * them all; each pathspec is an argument of its own, so the far lower limit
 * on one argument bounds only a single path. A diff limited to more paths than that is read
 * whole and held to them after.
 */
export const MOST_DIFF_PATHSPEC_CHARACTERS = 256 * 1024;

/**
 * git's diff between any two trees of a store, such as the heads of two
 * snapshots, with the one fixed diff command; nothing when they are the same tree.
 * With `paths`, only the files either of whose paths is one of them
 * (`filesTouching`), renames and copies found among them alone, as git finds
 * them with a pathspec for each.
 */
export function readTreeDiff(
	store: Store,
	from: TreeId,
	to: TreeId,
	paths?: ReadonlySet<RepoPath>,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly FileDiff[], SnapshotDiffError>> {
	if (from === to || paths?.size === 0) return Promise.resolve(ok([]));
	return withStoreLock(store.dir, 'shared', () => readTreeDiffHeld(store, from, to, paths, limit));
}

/** `readTreeDiff`, for a caller that holds the store already. */
export async function readTreeDiffHeld(
	store: Store,
	from: TreeId,
	to: TreeId,
	paths?: ReadonlySet<RepoPath>,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly FileDiff[], SnapshotDiffError>> {
	if (from === to || paths?.size === 0) return ok([]);
	if (paths === undefined) {
		return readDiffDirect(store.dir, from, to, store.objectFormat, undefined, limit);
	}
	const pathspecs = [...paths].map(grepPathspec);
	const length = pathspecs.reduce((sum, spec) => sum + spec.length, 0);
	const read = await readDiffDirect(
		store.dir,
		from,
		to,
		store.objectFormat,
		length <= MOST_DIFF_PATHSPEC_CHARACTERS ? pathspecs : undefined,
		limit
	);
	return read.ok ? ok(filesTouching(read.value, paths)) : read;
}

/**
 * git's diff between two trees of a store, limited to the files either of
 * whose paths is one of `paths`, each exactly as the diff of the whole trees
 * has it: a rename or copy to or from a path outside them is found too, as a
 * pathspec alone would not find it, and one the whole diff does not find,
 * as past its rename limit, is not. The whole diff's listing, without its
 * patches, which is small however many lines changed, says how each file
 * changed and with which partner; then the patches of those files alone are
 * read, each from the two sides the listing names (`readListedFilesDirect`).
 * For an update or a thread, whose own files are a few of the many a main
 * branch that moved a long way changed, this reads those few.
 */
export function readTreeDiffAround(
	store: Store,
	from: TreeId,
	to: TreeId,
	paths: ReadonlySet<RepoPath>,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly FileDiff[], SnapshotDiffError>> {
	if (from === to || paths.size === 0) return Promise.resolve(ok([]));
	return withStoreLock(store.dir, 'shared', async () => {
		const listing = await readDiffListingDirect(store.dir, from, to, store.objectFormat, limit);
		if (!listing.ok) return listing;
		const touching = listing.value.filter(
			(entry) => paths.has(entry.old.path) || paths.has(entry.new.path)
		);
		return readListedFilesDirect(store.dir, touching, store.objectFormat, limit);
	});
}

type Entry =
	| {
			readonly kind: 'blob';
			readonly mode: FileMode;
			readonly blob: BlobId;
			readonly size: ByteSize;
	  }
	| { readonly kind: 'tree' }
	| { readonly kind: 'submodule' }
	| { readonly kind: 'missing' };

/** What is at a path of a tree, with one `cat-file` lookup of `<tree>:<path>`. */
async function lookUp(
	snapshot: Snapshot,
	tree: TreeId,
	path: RepoPath
): Promise<Result<Entry, StoreError>> {
	const entries = await lookUpAll(snapshot, tree, [path]);
	if (!entries.ok) return entries;
	const [entry] = entries.value;
	return entry === undefined ? err(damaged(snapshot, 'cat-file answered nothing')) : ok(entry);
}

/** What is at each of some paths of a tree, in order, with one `cat-file` call. */
async function lookUpAll(
	snapshot: Snapshot,
	tree: TreeId,
	paths: readonly RepoPath[]
): Promise<Result<readonly Entry[], StoreError>> {
	const input = Buffer.concat(
		paths.flatMap((path) => [Buffer.from(`${tree}:`), repoPathBytes(path), Buffer.of(0)])
	);
	const checked = await runGit({
		cwd: snapshot.store.dir,
		args: [
			'cat-file',
			'-Z',
			'--batch-check=%(objectmode) %(objecttype) %(objectname) %(objectsize)'
		],
		input
	});
	if (!checked.ok) return checked;
	const lines = checked.value.stdout.toString('latin1').replace(/\0$/, '').split('\0');
	if (lines.length !== paths.length) {
		return err(
			damaged(snapshot, `cat-file answered ${String(lines.length)} of ${String(paths.length)}`)
		);
	}
	const entries: Entry[] = [];
	for (const line of lines) {
		const entry = entryOf(line);
		if (entry === undefined) return err(damaged(snapshot, `cat-file answered "${line}"`));
		entries.push(entry);
	}
	return ok(entries);
}

/** One answer of `cat-file --batch-check`, or undefined when it cannot be read. */
function entryOf(line: string): Entry | undefined {
	if (line.endsWith(' missing')) return { kind: 'missing' };
	if (line.endsWith(' submodule')) return { kind: 'submodule' };
	const [modeText, type, id, sizeText] = line.split(' ');
	if (type === 'tree') return { kind: 'tree' };
	const mode = parseFileMode(modeText ?? '');
	const blob = parseBlobId(id ?? '');
	const size = parseByteSize(Number(sizeText));
	if (type !== 'blob' || !mode.ok || !blob.ok || !size.ok) return undefined;
	return { kind: 'blob', mode: mode.value, blob: blob.value, size: size.value };
}

/** What to read of an object's content once its header is known. */
interface ContentWanted {
	/** The object's size in bytes, from its header. */
	readonly size: number;
	/** Keep its first this many bytes: 0 for none, `size` or more for all of it. */
	readonly keep: number;
	/** Shown each piece of its content as it comes; answers true once it has seen enough. */
	readonly watch?: (chunk: Uint8Array) => boolean;
}

/** An object's header as `headerOf` read it, and as much of its content as was kept. */
interface ObjectRead<H> {
	readonly header: H;
	readonly content: Uint8Array;
}

/**
 * One object of the store by `query`, a `<tree>:<path>` or an object id, with
 * one `cat-file --batch` call: its header, given `format`, read by `headerOf`,
 * then only as much of its content as `wanted` asks for, none when it answers
 * undefined. git is stopped once that much has come, so a file too large to
 * read, or only the start of one, costs no more than its header, and nothing
 * is held but what is kept.
 */
async function catFile<H>(
	snapshot: Snapshot,
	query: Uint8Array,
	format: string,
	headerOf: (header: string) => H | undefined,
	wanted: (header: H) => ContentWanted | undefined
): Promise<Result<ObjectRead<H>, StoreError>> {
	const headerBytes: Buffer[] = [];
	let header: { readonly text: string; readonly read: H | undefined } | undefined;
	let want: ContentWanted | undefined;
	const kept: Uint8Array[] = [];
	let keptLength = 0;
	let seen = 0;
	// An object, since TypeScript does not see the closure below set it.
	const watcher = { sawEnough: false };
	/** Takes the next content bytes, and answers whether nothing more is wanted. */
	const take = (chunk: Uint8Array): boolean => {
		if (want === undefined) return true;
		const content = chunk.subarray(0, Math.max(0, want.size - seen));
		seen += content.byteLength;
		if (keptLength < want.keep) {
			const piece = content.subarray(0, want.keep - keptLength);
			kept.push(piece);
			keptLength += piece.byteLength;
		}
		watcher.sawEnough = want.watch?.(content) === true;
		if (watcher.sawEnough || seen >= want.size) return true;
		return want.watch === undefined && keptLength >= want.keep;
	};
	const ran = await runGit({
		cwd: snapshot.store.dir,
		args: ['cat-file', '-Z', `--batch=${format}`],
		input: Buffer.concat([query, Buffer.of(0)]),
		discardOutput: true,
		enough: (chunk) => {
			if (header !== undefined) return take(chunk);
			const end = chunk.indexOf(0);
			if (end === -1) {
				headerBytes.push(chunk);
				return false;
			}
			const text = Buffer.concat([...headerBytes, chunk.subarray(0, end)]).toString('latin1');
			const read = headerOf(text);
			header = { text, read };
			want = read === undefined ? undefined : wanted(read);
			if (want === undefined || want.size === 0) return true;
			return take(chunk.subarray(end + 1));
		}
	});
	if (!ran.ok) return ran;
	if (header === undefined) return err(damaged(snapshot, 'cat-file answered nothing'));
	if (header.read === undefined)
		return err(damaged(snapshot, `cat-file answered "${header.text}"`));
	// What was wanted came whole, unless its watcher had seen enough before the end.
	if (want !== undefined) {
		const due = want.watch === undefined ? Math.min(want.size, want.keep) : want.size;
		if (seen < due && !watcher.sawEnough) {
			return err(damaged(snapshot, `cat-file gave ${String(seen)} of ${String(want.size)} bytes`));
		}
	}
	const content = kept.length === 1 && kept[0] !== undefined ? kept[0] : Buffer.concat(kept);
	return ok({ header: header.read, content: new Uint8Array(content) });
}

/** The query that names a path of a tree, for `catFile`. */
function pathIn(tree: TreeId, path: RepoPath): Uint8Array {
	return Buffer.concat([Buffer.from(`${tree}:`), repoPathBytes(path)]);
}

/** The format of a tree's entry, as `entryOf` reads it. */
const ENTRY_FORMAT = '%(objectmode) %(objecttype) %(objectname) %(objectsize)';

/** A blob's header as `catFile` reads it by its id: its size, or that the store has no blob of that id. */
type BlobHeader = { readonly kind: 'blob'; readonly size: ByteSize } | { readonly kind: 'missing' };

/** The format of an object read by its id, as `blobHeaderOf` reads it. */
const BLOB_FORMAT = '%(objecttype) %(objectsize)';

/** Anything but a blob is no blob of that id, as `cat-file --batch-check` said before. */
function blobHeaderOf(line: string): BlobHeader {
	const [type, sizeText] = line.split(' ');
	const size = parseByteSize(Number(sizeText));
	return type === 'blob' && size.ok ? { kind: 'blob', size: size.value } : { kind: 'missing' };
}

/**
 * The sizes of some blobs of the store, such as the binary files of a diff, in
 * one `cat-file` call, without reading their bytes. A blob the store does not
 * have means it is damaged.
 */
export function readBlobSizes(
	snapshot: Snapshot,
	blobs: readonly BlobId[]
): Promise<Result<ReadonlyMap<BlobId, ByteSize>, StoreError>> {
	if (blobs.length === 0) return Promise.resolve(ok(new Map()));
	return reading(snapshot, async (): Promise<Result<ReadonlyMap<BlobId, ByteSize>, StoreError>> => {
		const checked = await runGit({
			cwd: snapshot.store.dir,
			args: ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'],
			input: `${blobs.join('\n')}\n`
		});
		if (!checked.ok) return checked;
		const sizes = new Map<BlobId, ByteSize>();
		for (const line of checked.value.stdout.toString('latin1').split('\n')) {
			if (line === '') continue;
			const [id, type, sizeText] = line.split(' ');
			const blob = parseBlobId(id ?? '');
			const size = parseByteSize(Number(sizeText));
			if (type !== 'blob' || !blob.ok || !size.ok) {
				return err(damaged(snapshot, `cat-file answered "${line}"`));
			}
			sizes.set(blob.value, size.value);
		}
		const missing = blobs.find((blob) => !sizes.has(blob));
		if (missing !== undefined) return err(damaged(snapshot, `the store has no blob ${missing}`));
		return ok(sizes);
	});
}

/** A blob read by its id: its bytes, too large to read, or not in the store. */
export type BlobWithin =
	| { readonly kind: 'read'; readonly bytes: Uint8Array; readonly size: ByteSize }
	| { readonly kind: 'large'; readonly size: ByteSize }
	| { readonly kind: 'missing' };

/**
 * A blob of the snapshot's store by its id, with its bytes when it is at most
 * `maxBytes`: a larger one is `large` from its size alone, and one the store
 * no longer has, as a merged tree's once collection took it, `missing`.
 */
export function readBlobWithin(
	snapshot: Snapshot,
	blob: BlobId,
	maxBytes: ByteSize
): Promise<Result<BlobWithin, StoreError>> {
	return reading(snapshot, async (): Promise<Result<BlobWithin, StoreError>> => {
		const read = await catFile(snapshot, Buffer.from(blob), BLOB_FORMAT, blobHeaderOf, (found) =>
			found.kind === 'blob' && found.size <= maxBytes
				? { size: found.size, keep: found.size }
				: undefined
		);
		if (!read.ok) return read;
		const { header, content } = read.value;
		if (header.kind === 'missing') return ok({ kind: 'missing' });
		if (header.size > maxBytes) return ok({ kind: 'large', size: header.size });
		return ok({ kind: 'read', bytes: content, size: header.size });
	});
}

/** The start of a blob read by its id, with its size, or that the store does not have it. */
export type BlobStart =
	| { readonly kind: 'read'; readonly start: Uint8Array; readonly size: ByteSize }
	| { readonly kind: 'missing' };

/**
 * The first `length` bytes of a blob of the snapshot's store by its id,
 * without reading the rest, and its size; `missing` when the store no longer
 * has it, as a merged tree's once collection took it.
 */
export function readBlobStart(
	snapshot: Snapshot,
	blob: BlobId,
	length: number
): Promise<Result<BlobStart, StoreError>> {
	return reading(snapshot, async (): Promise<Result<BlobStart, StoreError>> => {
		const read = await catFile(snapshot, Buffer.from(blob), BLOB_FORMAT, blobHeaderOf, (found) =>
			found.kind === 'blob' ? { size: found.size, keep: length } : undefined
		);
		if (!read.ok) return read;
		const { header, content } = read.value;
		if (header.kind === 'missing') return ok({ kind: 'missing' });
		return ok({ kind: 'read', start: content, size: header.size });
	});
}

/** A file of one side of the snapshot by path, with its bytes. */
export function readSnapshotFile(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath
): Promise<Result<SnapshotFile, FileLookupError>> {
	return readFile<never>(snapshot, side, path, () => undefined);
}

/**
 * Like `readSnapshotFile`, for a file of at most `maxBytes`: a larger one is
 * `FileTooLarge`, from the size git already knows, before any of it is read.
 */
export function readSnapshotFileWithin(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	maxBytes: ByteSize
): Promise<Result<SnapshotFile, FileLookupError | FileTooLarge>> {
	return readFile(snapshot, side, path, (size) =>
		size > maxBytes ? { kind: 'FileTooLarge', side, path, size, limit: maxBytes } : undefined
	);
}

/** A file by path, read once `refuse` has said nothing against its size. */
function readFile<E>(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	refuse: (size: ByteSize) => E | undefined
): Promise<Result<SnapshotFile, FileLookupError | E>> {
	return reading(snapshot, async (): Promise<Result<SnapshotFile, FileLookupError | E>> => {
		const read = await catFile(
			snapshot,
			pathIn(treeOf(snapshot, side), path),
			ENTRY_FORMAT,
			entryOf,
			(entry) =>
				entry.kind === 'blob' && refuse(entry.size) === undefined
					? { size: entry.size, keep: entry.size }
					: undefined
		);
		if (!read.ok) return read;
		const entry = read.value.header;
		switch (entry.kind) {
			case 'missing':
				return err({ kind: 'PathNotFound', side, path });
			case 'tree':
				return err({ kind: 'PathIsDirectory', side, path });
			case 'submodule':
				return err({ kind: 'PathIsSubmodule', side, path });
			case 'blob': {
				const { mode, blob, size } = entry;
				const refused = refuse(size);
				if (refused !== undefined) return err(refused);
				const bytes = read.value.content;
				return ok({
					path,
					side,
					mode,
					kind: fileModeKind(mode),
					blob,
					size,
					binary: looksBinary(bytes),
					bytes
				});
			}
		}
	});
}

/**
 * The first `length` bytes of a file of one side by path, without reading the
 * rest of it, and its size.
 */
export function readSnapshotFileStart(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	length: number
): Promise<Result<SnapshotFileStart, FileLookupError>> {
	return reading(snapshot, async (): Promise<Result<SnapshotFileStart, FileLookupError>> => {
		const read = await catFile(
			snapshot,
			pathIn(treeOf(snapshot, side), path),
			ENTRY_FORMAT,
			entryOf,
			(entry) => (entry.kind === 'blob' ? { size: entry.size, keep: length } : undefined)
		);
		if (!read.ok) return read;
		const entry = read.value.header;
		switch (entry.kind) {
			case 'missing':
				return err({ kind: 'PathNotFound', side, path });
			case 'tree':
				return err({ kind: 'PathIsDirectory', side, path });
			case 'submodule':
				return err({ kind: 'PathIsSubmodule', side, path });
			case 'blob': {
				const { mode, blob, size } = entry;
				const start = read.value.content;
				return ok({ path, side, mode, kind: fileModeKind(mode), blob, size, start });
			}
		}
	});
}

/**
 * Lines `first` to `last` of a text file of one side, as many of them as the file
 * has, and how many lines it has in all. A binary file is `FileIsBinary`.
 */
export async function readSnapshotLines(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	first: LineNumber,
	last: LineNumber
): Promise<Result<SnapshotLines, LinesError>> {
	const file = await readSnapshotFile(snapshot, side, path);
	if (!file.ok) return file;
	return linesWithin(file.value, first, last);
}

/** Whether a text file has a line numbered `last`, and if not, how many lines it has. */
export interface SnapshotLinesReach {
	/** Undefined when it has that line; otherwise how many lines it has in all. */
	readonly lineCount: LineCount | undefined;
	/** How many of the file's bytes were read to tell, which stops soon after that line. */
	readonly read: ByteSize;
}

/**
 * Whether a text file of one side has a line numbered `last`, counted as
 * `linesOf` counts them, from git's output as it comes and none of it kept,
 * stopped once that line has begun and git's binary probe is read: so a check
 * of lines the page shows is cheap however large the file. A binary file is
 * `FileIsBinary`.
 */
export function snapshotLinesReach(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	last: LineNumber
): Promise<Result<SnapshotLinesReach, LinesError>> {
	return reading(snapshot, async (): Promise<Result<SnapshotLinesReach, LinesError>> => {
		const tallied = await tallyLines<never>(
			snapshot,
			side,
			path,
			() => undefined,
			(tally, size) => tally.reaches(last) && tally.probed(size)
		);
		if (!tallied.ok) return tallied;
		const tally = tallied.value;
		const lineCount = tally.reaches(last) ? undefined : tally.lineCount;
		return ok({ lineCount, read: tally.read });
	});
}

/**
 * How many lines a text file of one side has, counted as `linesOf` counts
 * them, from git's output as it comes and none of it kept, for a file of at
 * most `maxBytes`: a larger one is `FileTooLarge`, from its size alone, and a
 * binary file `FileIsBinary`, as `readSnapshotLinesWithin` says them.
 */
export function snapshotLineCountWithin(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	maxBytes: ByteSize
): Promise<Result<LineCount, LinesError | FileTooLarge>> {
	return reading(snapshot, async (): Promise<Result<LineCount, LinesError | FileTooLarge>> => {
		const tallied = await tallyLines<FileTooLarge>(
			snapshot,
			side,
			path,
			(size) =>
				size > maxBytes ? { kind: 'FileTooLarge', side, path, size, limit: maxBytes } : undefined,
			() => false
		);
		return tallied.ok ? ok(tallied.value.lineCount) : tallied;
	});
}

/**
 * A text file's lines tallied from one `cat-file` call, none of its bytes
 * kept, until `enough` says so, its end, or it is seen to be binary
 * (`FileIsBinary`); a file `refuse` answers for is not read.
 */
async function tallyLines<E>(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	refuse: (size: ByteSize) => E | undefined,
	enough: (tally: LineTally, size: ByteSize) => boolean
): Promise<Result<LineTally, LinesError | E>> {
	const tally = new LineTally();
	const read = await catFile(
		snapshot,
		pathIn(treeOf(snapshot, side), path),
		ENTRY_FORMAT,
		entryOf,
		(entry) =>
			entry.kind === 'blob' && refuse(entry.size) === undefined
				? {
						size: entry.size,
						keep: 0,
						watch: (chunk) => {
							tally.add(chunk);
							return tally.binary || enough(tally, entry.size);
						}
					}
				: undefined
	);
	if (!read.ok) return read;
	const entry = read.value.header;
	switch (entry.kind) {
		case 'missing':
			return err({ kind: 'PathNotFound', side, path });
		case 'tree':
			return err({ kind: 'PathIsDirectory', side, path });
		case 'submodule':
			return err({ kind: 'PathIsSubmodule', side, path });
		case 'blob':
			break;
	}
	const refused = refuse(entry.size);
	if (refused !== undefined) return err(refused);
	if (tally.binary) return err({ kind: 'FileIsBinary', side, path });
	return ok(tally);
}

/** Lines `first` to `last` of a file read, and how many it has; a binary file is `FileIsBinary`. */
function linesWithin(
	file: SnapshotFile,
	first: LineNumber,
	last: LineNumber
): Result<SnapshotLines, FileIsBinary> {
	if (file.binary) return err({ kind: 'FileIsBinary', side: file.side, path: file.path });
	const all = linesOf(file.bytes);
	const lines = all.slice(first - 1, Math.max(first - 1, last)).map((text, i) => {
		const number = parseLineNumber(first + i);
		if (!number.ok) throw new RangeError('A line number past a valid one is valid');
		return { number: number.value, text };
	});
	const lineCount = parseLineCount(all.length);
	if (!lineCount.ok) throw new RangeError('A list length is a line count');
	return ok({ lines, lineCount: lineCount.value });
}

/** What is at a path of one side: a file with its size and whether it is a symlink, a folder, a submodule, or nothing. */
export type SnapshotEntry =
	| { readonly kind: 'file'; readonly size: ByteSize; readonly symlink: boolean }
	| { readonly kind: 'folder' }
	| { readonly kind: 'submodule' }
	| { readonly kind: 'missing' };

/** What is at a path of one side, from one lookup, without reading a file's bytes. */
export function snapshotEntry(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath
): Promise<Result<SnapshotEntry, StoreError>> {
	return reading(snapshot, async (): Promise<Result<SnapshotEntry, StoreError>> => {
		const entry = await lookUp(snapshot, treeOf(snapshot, side), path);
		return entry.ok ? ok(entryAsShown(entry.value)) : entry;
	});
}

/**
 * What is at each of some paths of one side, from one `cat-file` call, without
 * reading a file's bytes: for checking which of several paths are there.
 */
export function snapshotEntries(
	snapshot: Snapshot,
	side: Side,
	paths: readonly RepoPath[]
): Promise<Result<ReadonlyMap<RepoPath, SnapshotEntry>, StoreError>> {
	return reading(
		snapshot,
		async (): Promise<Result<ReadonlyMap<RepoPath, SnapshotEntry>, StoreError>> => {
			const unique = [...new Set(paths)];
			if (unique.length === 0) return ok(new Map());
			const entries = await lookUpAll(snapshot, treeOf(snapshot, side), unique);
			if (!entries.ok) return entries;
			return ok(new Map(unique.map((path, at) => [path, entryAsShown(entries.value[at])])));
		}
	);
}

function entryAsShown(entry: Entry | undefined): SnapshotEntry {
	switch (entry?.kind) {
		case 'blob':
			return {
				kind: 'file',
				size: entry.size,
				symlink: fileModeKind(entry.mode) === 'symlink'
			};
		case 'tree':
			return { kind: 'folder' };
		case 'submodule':
			return { kind: 'submodule' };
		case 'missing':
		case undefined:
			return { kind: 'missing' };
	}
}

/**
 * Like `readSnapshotLines`, for a file of at most `maxBytes`: a larger one is
 * `FileTooLarge`, from the size git already knows, before any of it is read.
 */
export async function readSnapshotLinesWithin(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath,
	first: LineNumber,
	last: LineNumber,
	maxBytes: ByteSize
): Promise<Result<SnapshotLines, LinesError | FileTooLarge>> {
	const file = await readSnapshotFileWithin(snapshot, side, path, maxBytes);
	if (!file.ok) return file;
	return linesWithin(file.value, first, last);
}

/** Every file, symbolic link and submodule of one side's tree, sorted as git sorts them. */
export function listSnapshotPaths(
	snapshot: Snapshot,
	side: Side
): Promise<Result<readonly TreeEntry[], StoreError>> {
	return reading(snapshot, async (): Promise<Result<readonly TreeEntry[], StoreError>> => {
		const listed = await runGit({
			cwd: snapshot.store.dir,
			args: ['ls-tree', '-r', '-z', '--full-tree', '--end-of-options', treeOf(snapshot, side)]
		});
		if (!listed.ok) return listed;
		const out = listed.value.stdout;
		const entries: TreeEntry[] = [];
		for (let at = 0; at < out.length;) {
			const end = out.indexOf(0, at);
			const record = out.subarray(at, end === -1 ? out.length : end);
			at = end === -1 ? out.length : end + 1;
			const tab = record.indexOf(0x09);
			const mode = parseFileMode(record.subarray(0, 6).toString('latin1'));
			const path = repoPathFromBytes(record.subarray(tab + 1));
			if (tab === -1 || !mode.ok || !path.ok) {
				return err(damaged(snapshot, `ls-tree gave "${record.toString('latin1')}"`));
			}
			entries.push({ path: path.value, mode: mode.value, kind: fileModeKind(mode.value) });
		}
		return ok(entries);
	});
}

/** A file of a tree, by its path, with its blob. */
export interface TreeBlob {
	readonly path: RepoPath;
	readonly blob: BlobId;
}

/**
 * Every file of one side of a snapshot, with its blob, from one `ls-tree`:
 * symbolic links, submodules and folders left out. For indexing a tree's
 * code (DESIGN 8.7), whose blobs it reads by their ids.
 */
export function listSnapshotBlobs(
	snapshot: Snapshot,
	side: Side
): Promise<Result<readonly TreeBlob[], StoreError>> {
	return reading(snapshot, async (): Promise<Result<readonly TreeBlob[], StoreError>> => {
		const listed = await runGit({
			cwd: snapshot.store.dir,
			args: ['ls-tree', '-r', '-z', '--full-tree', '--end-of-options', treeOf(snapshot, side)]
		});
		if (!listed.ok) return listed;
		const out = listed.value.stdout;
		const files: TreeBlob[] = [];
		for (let at = 0; at < out.length;) {
			const end = out.indexOf(0, at);
			const record = out.subarray(at, end === -1 ? out.length : end);
			at = end === -1 ? out.length : end + 1;
			const tab = record.indexOf(0x09);
			const [modeText, type, id] = record
				.subarray(0, tab === -1 ? 0 : tab)
				.toString('latin1')
				.split(' ');
			const mode = parseFileMode(modeText ?? '');
			const path = repoPathFromBytes(record.subarray(tab + 1));
			if (tab === -1 || !mode.ok || !path.ok) {
				return err(damaged(snapshot, `ls-tree gave "${record.toString('latin1')}"`));
			}
			if (type !== 'blob' || fileModeKind(mode.value) === 'symlink') continue;
			const blob = parseBlobId(id ?? '');
			if (!blob.ok) return err(damaged(snapshot, `ls-tree gave "${record.toString('latin1')}"`));
			files.push({ path: path.value, blob: blob.value });
		}
		return ok(files);
	});
}

/** The blob of the file at a path of one side, or undefined when no file is there. */
export function snapshotBlob(
	snapshot: Snapshot,
	side: Side,
	path: RepoPath
): Promise<Result<BlobId | undefined, StoreError>> {
	return reading(snapshot, async (): Promise<Result<BlobId | undefined, StoreError>> => {
		const entry = await lookUp(snapshot, treeOf(snapshot, side), path);
		if (!entry.ok) return entry;
		return ok(entry.value.kind === 'blob' ? entry.value.blob : undefined);
	});
}

/** The values of `linguist-generated` that mark a file generated, as GitHub's linguist reads them. */
const GENERATED_VALUES = new Set(['set', 'true']);

/**
 * Which of the given paths the head tree's `.gitattributes` files mark
 * `linguist-generated` (DESIGN 4.2), for the model's `autoIgnore`. Only the
 * snapshot's own attributes count: not the working tree's, the reviewed
 * repository's `info/attributes` or the reviewer's global attributes.
 */
export function generatedPaths(
	snapshot: Snapshot,
	paths: readonly RepoPath[]
): Promise<Result<ReadonlySet<RepoPath>, StoreError>> {
	return reading(snapshot, async (): Promise<Result<ReadonlySet<RepoPath>, StoreError>> => {
		if (paths.length === 0) return ok(new Set());
		const input = Buffer.concat(paths.flatMap((path) => [repoPathBytes(path), Buffer.of(0)]));
		const checked = await runGit({
			cwd: snapshot.store.dir,
			args: [
				'-c',
				'core.attributesFile=',
				'check-attr',
				`--source=${snapshot.head}`,
				'-z',
				'--stdin',
				'linguist-generated'
			],
			input
		});
		if (!checked.ok) return checked;
		const out = checked.value.stdout;
		const fields: Buffer[] = [];
		for (let at = 0; at < out.length;) {
			const end = out.indexOf(0, at);
			if (end === -1) break;
			fields.push(out.subarray(at, end));
			at = end + 1;
		}
		const generated = new Set<RepoPath>();
		for (let i = 0; i + 2 < fields.length; i += 3) {
			const value = fields[i + 2]?.toString('utf8') ?? '';
			if (!GENERATED_VALUES.has(value)) continue;
			const path = repoPathFromBytes(fields[i] ?? Buffer.alloc(0));
			if (!path.ok) return err(damaged(snapshot, 'check-attr gave a path that is not valid'));
			generated.add(path.value);
		}
		return ok(generated);
	});
}

/** What to search one of a snapshot's trees for, and how far to go (`grepSnapshot`). */
export interface GrepRequest {
	readonly text: SearchText;
	readonly matchCase: boolean;
	/** Only these files, when given; otherwise every file of the tree. */
	readonly paths?: readonly RepoPath[];
	/** Give at most this many lines, stopping git once it has given more. */
	readonly mostLines: number;
	/** Stop once git has written this much. */
	readonly mostBytes: number;
	/** Stop once this long has passed, with what git found by then. */
	readonly timeLimitMs: number;
	/** Stop at once, with nothing, when the signal fires, as when the page asking has gone. */
	readonly stopWhen?: AbortSignal;
}

/** What `grepSnapshot` found, and why it stopped early, if it did. */
export interface GrepFound {
	readonly lines: readonly GrepLine[];
	readonly stopped: SearchStopped | undefined;
}

/**
 * Searches one of a snapshot's trees for plain text with `git grep`, in the
 * store alone: binary files skipped, the text given after `-e` so it is never
 * read as an option, and A to Z folded unless case matters. git is stopped at
 * the request's limits, and what it found by then is the answer.
 */
export function grepSnapshot(
	snapshot: Snapshot,
	side: Side,
	request: GrepRequest
): Promise<Result<GrepFound, StoreError>> {
	return reading(snapshot, async (): Promise<Result<GrepFound, StoreError>> => {
		if (request.paths?.length === 0) return ok({ lines: [], stopped: undefined });
		const tree = treeOf(snapshot, side);
		const count = new GrepRecordCount();
		const ran = await runGit({
			cwd: snapshot.store.dir,
			args: [
				'grep',
				'-F',
				'-I',
				'-n',
				'-z',
				'--no-color',
				...(request.matchCase ? [] : ['-i']),
				'-e',
				request.text,
				tree,
				...(request.paths === undefined ? [] : ['--', ...request.paths.map(grepPathspec)])
			],
			enough: (chunk) => {
				count.take(chunk);
				// One line past the most, so a search with exactly that many is not said to be cut short.
				return count.count > request.mostLines || count.bytes >= request.mostBytes;
			},
			timeLimitMs: request.timeLimitMs,
			...(request.stopWhen === undefined ? {} : { stopWhen: request.stopWhen })
		});
		if (!ran.ok) {
			// git grep finds nothing with exit code 1 and says nothing.
			const none =
				ran.error.kind === 'GitFailed' &&
				ran.error.exitCode === 1 &&
				ran.error.stderr.trim() === '';
			return none ? ok({ lines: [], stopped: undefined }) : ran;
		}
		const read = readGrepOutput(ran.value.stdout, tree);
		if (!read.ok) return err(damaged(snapshot, read.error.detail));
		const wanted = request.paths === undefined ? undefined : new Set(request.paths);
		const lines = read.value
			.filter((line) => wanted === undefined || wanted.has(line.path))
			.slice(0, request.mostLines);
		const stopped =
			ran.value.stopped === 'enough' ? 'lines' : ran.value.stopped === 'time' ? 'time' : undefined;
		return ok({ lines, stopped });
	});
}
