/**
 * The index of a tree's definitions by name (DESIGN 8.7, 9.1), for going to
 * a definition: every definition that is not local, of every file of the
 * tree in a language with a pack, found by its name; and, for finding
 * references, the names each file uses and what it imports, so the files
 * that use a name are found, and ranked by nearness, without reading the
 * others.
 *
 * It is kept in memory only, and made from what reading each file's blob
 * found, which is kept on disk (`kept-code.ts`): a tree's first index reads
 * the files no tree read before, and every later one, as of the other side
 * or another version, reads only what it does not share. It is built in the
 * background the first time it is needed, and says meanwhile how far it has
 * got, so the page can. The indexes of the last few trees asked for are
 * kept, and the names each blob defines while any of them holds it.
 *
 * It is lean: each name once, shared by every blob that defines it; for
 * each, the files and the places among their definitions where it is
 * defined. What else a definition is (its kind, lines and header) is read
 * from its blob's kept tags when it is shown. By estimate, not measured: a
 * definition that is not local takes about 16 bytes in its blob's names and
 * 16 more in each tree's index; a file about 200, with its path; a name
 * about 100, once. The names a file uses are kept once each, sorted, as
 * the shared copies of the names: about 8 bytes a name, some 60 names and
 * 500 bytes a file, with no list by name, since looking through them all for
 * one name takes a few milliseconds; and the names used that no file
 * defines, as a library's, about 100 bytes each, once; and what a file
 * imports, kept as those names are, about 10 names and 80 bytes a file. A tree at the limit,
 * 100,000 files with some 20 such definitions each, 300,000 names defined
 * and 100,000 more used, then takes around 170 MB, and another tree that
 * shares most of its blobs, as the other side does, about 35 MB more. A tree dropped from those kept stops being built, and the names of
 * blobs no kept tree holds are let go once nothing builds with them.
 *
 * A tree with more files in languages with packs than `MOST_INDEXED_FILES`,
 * an option the daemon is started with, is not indexed: it says so, and how
 * many files it has.
 */
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import type { RepositoryNames } from '#lib/core/code/lookup.ts';
import type { CodeName } from '#lib/core/code/code-name.tiny.ts';
import { grammarOf } from '#lib/core/code/grammars.ts';
import { grammarLanguageName, hasPack } from '#lib/core/code/packs.ts';
import { isFoundByName, type CodeImport } from '#lib/core/code/tags.ts';
import { languageOf } from '#lib/core/highlight/language.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { listSnapshotBlobs, type Snapshot, type StoreError } from '../store/index.ts';
import { blobTags } from './blob-tags.ts';
import type { KeptCode } from './kept-code.ts';

/** The most files in languages with packs a tree may have and be indexed. */
export const MOST_INDEXED_FILES = 100_000;

/** How many trees' indexes are kept. */
const KEPT_TREES = 4;

/** How many files are read at once, as the code worker takes them. */
const AT_ONCE = 4;

/** A file of the index: its path, its blob, its package and what it imports. */
export interface IndexedFile {
	readonly path: RepoPath;
	readonly blob: BlobId;
	readonly package: CodeName | undefined;
	readonly imports: readonly CodeImport[];
}

/** A definition the index holds: its file, and its place among the file's definitions. */
export interface IndexedDefinition {
	readonly file: IndexedFile;
	readonly index: number;
}

/** What a tree's index can say of the repository, besides its definitions. */
export interface TreeIndex extends RepositoryNames {
	/** The definitions of a name, in the order the index holds its files. */
	definitionsOf(name: CodeName): readonly IndexedDefinition[];
	/** The files that use a name, in the order the index holds them. */
	filesUsing(name: CodeName): readonly IndexedFile[];
	/** How many of its files in languages with packs were not read: too large, or looking generated. */
	readonly notRead: number;
	/** The languages of its files that have no pack yet, by name, in order. */
	readonly otherLanguages: readonly string[];
}

/** Where a tree's index is. */
export type IndexState =
	| { readonly kind: 'building'; readonly read: number; readonly files: number }
	| { readonly kind: 'ready'; readonly index: TreeIndex }
	| { readonly kind: 'too large'; readonly files: number };

/** The names a blob defines, each with its place among the blob's definitions. */
interface BlobNames {
	readonly names: readonly CodeName[];
	readonly places: readonly number[];
	/** The names it uses, each once, sorted. */
	readonly uses: readonly CodeName[];
	/** What it imports, as written. */
	readonly imports: readonly CodeImport[];
	readonly package: CodeName | undefined;
	/** Whether it was read: not when too large or generated, or when its code could not be read. */
	readonly read: boolean;
}

interface TreeRecord {
	state: IndexState;
	/** The blobs its files are, while it is built and once it is: the names they define are kept for it. */
	blobs: ReadonlySet<BlobId>;
	/** Whether it may be kept: not when the code worker was not there for some of its files. */
	lasting: boolean;
	/** Whether it was dropped from those kept: its build then stops. */
	dropped: boolean;
}

export interface TreeIndexOptions {
	/** The most files a tree may have and be indexed: `MOST_INDEXED_FILES` by default. */
	readonly mostFiles?: number;
	/**
	 * Waited for before each file a tree's index reads, numbered from 0, so a
	 * test can hold the index part way. Nothing is waited for by default.
	 */
	readonly beforeFile?: (file: number) => Promise<void>;
}

/**
 * The names of the folders and modules at the top of a tree, and in a `src`
 * folder there, as an import's first part names them: `shop` of
 * `shop/model.py`, of `src/shop/model.py` and of `shop.py`.
 */
function modulesOf(files: readonly IndexedFile[]): ReadonlySet<string> {
	const modules = new Set<string>();
	for (const { path } of files) {
		const parts = path.split('/');
		const top = parts[0] === 'src' && parts.length > 1 ? parts.slice(1) : parts;
		const [first] = top;
		if (first === undefined) continue;
		modules.add(top.length === 1 ? first.replace(/\.[^.]*$/, '') : first);
		if (top !== parts) modules.add('src');
	}
	return modules;
}

class BuiltIndex implements TreeIndex {
	readonly #byName: ReadonlyMap<CodeName, readonly number[]>;
	readonly #files: readonly IndexedFile[];
	readonly #uses: readonly (readonly CodeName[])[];
	readonly packages: ReadonlySet<string>;
	readonly modules: ReadonlySet<string>;
	readonly notRead: number;
	readonly otherLanguages: readonly string[];

	constructor(
		files: readonly IndexedFile[],
		names: readonly BlobNames[],
		otherLanguages: readonly string[]
	) {
		this.#files = files;
		this.#uses = names.map((blob) => blob.uses);
		const byName = new Map<CodeName, number[]>();
		const packages = new Set<string>();
		let notRead = 0;
		for (const [at, blob] of names.entries()) {
			if (!blob.read) notRead += 1;
			if (blob.package !== undefined) packages.add(blob.package);
			for (const [k, name] of blob.names.entries()) {
				let list = byName.get(name);
				if (list === undefined) {
					list = [];
					byName.set(name, list);
				}
				list.push(at, blob.places[k] ?? 0);
			}
		}
		this.#byName = byName;
		this.packages = packages;
		this.modules = modulesOf(files);
		this.notRead = notRead;
		this.otherLanguages = otherLanguages;
	}

	definitionsOf(name: CodeName): readonly IndexedDefinition[] {
		const list = this.#byName.get(name) ?? [];
		const found: IndexedDefinition[] = [];
		for (let at = 0; at + 1 < list.length; at += 2) {
			const file = this.#files[list[at] ?? -1];
			if (file !== undefined) found.push({ file, index: list[at + 1] ?? 0 });
		}
		return found;
	}

	filesUsing(name: CodeName): readonly IndexedFile[] {
		const found: IndexedFile[] = [];
		for (const [at, uses] of this.#uses.entries()) {
			const file = this.#files[at];
			if (file !== undefined && sortedHas(uses, name)) found.push(file);
		}
		return found;
	}
}

/** Whether a sorted list holds a name. */
function sortedHas(sorted: readonly CodeName[], name: CodeName): boolean {
	let low = 0;
	let high = sorted.length;
	while (low < high) {
		const middle = (low + high) >>> 1;
		const at = sorted[middle];
		if (at === undefined) return false;
		if (at === name) return true;
		if (at < name) low = middle + 1;
		else high = middle;
	}
	return false;
}

export class TreeIndexes {
	readonly #kept: KeptCode;
	readonly #log: (line: string) => void;
	readonly #mostFiles: number;
	readonly #beforeFile: ((file: number) => Promise<void>) | undefined;
	/** Each tree's index, by store and tree, the most recently asked for last. */
	readonly #trees = new Map<string, TreeRecord>();
	/** The names each blob defines, while an index holds it, each name once. */
	readonly #blobs = new Map<BlobId, BlobNames>();
	readonly #names = new Map<string, CodeName>();
	/** The builds not ended yet. */
	readonly #building = new Set<Promise<void>>();
	#closed = false;

	constructor(kept: KeptCode, log: (line: string) => void, options: TreeIndexOptions = {}) {
		this.#kept = kept;
		this.#log = log;
		this.#mostFiles = options.mostFiles ?? MOST_INDEXED_FILES;
		this.#beforeFile = options.beforeFile;
	}

	/** Stops building: nothing more is read. */
	close(): void {
		this.#closed = true;
	}

	/** Waits for every build begun so far to end. */
	async settled(): Promise<void> {
		while (this.#building.size > 0) await Promise.all(this.#building);
	}

	/** How much it holds: trees, blobs' names and names, for tests. */
	holding(): { readonly trees: number; readonly blobs: number; readonly names: number } {
		return { trees: this.#trees.size, blobs: this.#blobs.size, names: this.#names.size };
	}

	/**
	 * The index of one side's tree of `snapshot`, where it is: begun in the
	 * background the first time it is asked for.
	 */
	async stateOf(snapshot: Snapshot, side: Side): Promise<Result<IndexState, StoreError>> {
		const tree = side === 'old' ? snapshot.base : snapshot.head;
		const key = `${snapshot.store.id}/${tree}`;
		const known = this.#trees.get(key);
		if (known !== undefined) {
			// Asked for again: the most recent.
			this.#trees.delete(key);
			this.#trees.set(key, known);
			const { state } = known;
			// One the code worker was not there for all of is made again next time.
			if (state.kind === 'ready' && !known.lasting) {
				this.#trees.delete(key);
				this.#letGo();
			}
			return ok(state);
		}
		const listed = await listSnapshotBlobs(snapshot, side);
		if (!listed.ok) return err(listed.error);
		const files: { readonly path: RepoPath; readonly blob: BlobId }[] = [];
		const other = new Set<string>();
		for (const entry of listed.value) {
			const language = languageOf(entry.path);
			if (language === undefined) continue;
			if (hasPack(language)) {
				files.push(entry);
				continue;
			}
			const grammar = grammarOf(language);
			if (grammar !== undefined) other.add(grammarLanguageName(grammar.name));
		}
		// Another ask may have begun it while the tree was listed.
		const begun = this.#trees.get(key);
		if (begun !== undefined) return ok(begun.state);
		if (files.length > this.#mostFiles) {
			const state: IndexState = { kind: 'too large', files: files.length };
			this.#keep(key, { state, blobs: new Set(), lasting: true, dropped: false });
			return ok(state);
		}
		const record: TreeRecord = {
			state: { kind: 'building', read: 0, files: files.length },
			blobs: new Set(files.map((file) => file.blob)),
			lasting: true,
			dropped: false
		};
		this.#keep(key, record);
		const built = this.#build(snapshot, record, files, [...other].sort()).finally(() => {
			this.#building.delete(built);
			// What a dropped tree read is let go once it stops.
			if (record.dropped) this.#letGo();
		});
		this.#building.add(built);
		return ok(record.state);
	}

	#keep(key: string, record: TreeRecord): void {
		this.#trees.set(key, record);
		let dropped = false;
		while (this.#trees.size > KEPT_TREES) {
			const oldest = this.#trees.entries().next();
			if (oldest.done === true) break;
			const [at, tree] = oldest.value;
			this.#trees.delete(at);
			tree.dropped = true;
			dropped = true;
		}
		if (dropped) this.#letGo();
	}

	/**
	 * Lets go of the names of blobs no kept tree holds, and of each name no
	 * blob left defines.
	 */
	#letGo(): void {
		const held = new Set<BlobId>();
		for (const each of this.#trees.values()) for (const blob of each.blobs) held.add(blob);
		for (const blob of this.#blobs.keys()) if (!held.has(blob)) this.#blobs.delete(blob);
		this.#names.clear();
		for (const blob of this.#blobs.values()) {
			for (const name of blob.names) this.#names.set(name, name);
			for (const name of blob.uses) this.#names.set(name, name);
			for (const { name } of blob.imports) this.#names.set(name, name);
		}
	}

	/** A name, the one copy of it every blob that defines it shares. */
	#name(name: CodeName): CodeName {
		const known = this.#names.get(name);
		if (known !== undefined) return known;
		this.#names.set(name, name);
		return name;
	}

	async #namesOf(snapshot: Snapshot, path: RepoPath, blob: BlobId): Promise<BlobNames | 'not yet'> {
		const known = this.#blobs.get(blob);
		if (known !== undefined) return known;
		const read = await blobTags(this.#kept, snapshot, path, blob, this.#log);
		if (read.kind === 'unread') {
			if (read.why === 'not yet' || read.why === 'cannot now') return 'not yet';
			const none: BlobNames = {
				names: [],
				places: [],
				uses: [],
				imports: [],
				package: undefined,
				read: false
			};
			this.#blobs.set(blob, none);
			return none;
		}
		const names: CodeName[] = [];
		const places: number[] = [];
		for (const [at, definition] of (read.tags?.definitions ?? []).entries()) {
			if (!isFoundByName(definition)) continue;
			names.push(this.#name(definition.name));
			places.push(at);
		}
		const uses = [...new Set((read.tags?.references ?? []).map((each) => each.name))]
			.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
			.map((name) => this.#name(name));
		const found: BlobNames = {
			names,
			places,
			uses,
			imports: (read.tags?.imports ?? []).map(({ name, member }) => ({
				name: this.#name(name),
				member
			})),
			package: read.tags?.package,
			read: true
		};
		this.#blobs.set(blob, found);
		return found;
	}

	async #build(
		snapshot: Snapshot,
		record: TreeRecord,
		files: readonly { readonly path: RepoPath; readonly blob: BlobId }[],
		otherLanguages: readonly string[]
	): Promise<void> {
		const names: (BlobNames | undefined)[] = files.map(() => undefined);
		let next = 0;
		let read = 0;
		const missed: number[] = [];
		const work = async (): Promise<void> => {
			while (!this.#closed && !record.dropped && next < files.length) {
				const at = next;
				next += 1;
				await this.#beforeFile?.(at);
				const file = files[at];
				if (file === undefined) continue;
				const found = await this.#namesOf(snapshot, file.path, file.blob);
				if (found === 'not yet') missed.push(at);
				else names[at] = found;
				read += 1;
				record.state = { kind: 'building', read, files: files.length };
			}
		};
		try {
			await Promise.all(Array.from({ length: AT_ONCE }, work));
			// What the code worker was not there for is read again, once.
			for (const at of missed.splice(0)) {
				const file = files[at];
				if (this.#closed || record.dropped || file === undefined) break;
				const found = await this.#namesOf(snapshot, file.path, file.blob);
				if (found === 'not yet') record.lasting = false;
				else names[at] = found;
			}
		} catch (error) {
			this.#log(`diff delver could not index a tree's definitions: ${String(error)}`);
			record.lasting = false;
		}
		// Stopped part way, it is no index; a dropped tree is made again when next asked for.
		if (this.#closed || record.dropped) return;
		const indexed: IndexedFile[] = [];
		const kept: BlobNames[] = [];
		for (const [at, file] of files.entries()) {
			const found = names[at];
			if (found === undefined) continue;
			indexed.push({
				path: file.path,
				blob: file.blob,
				package: found.package,
				imports: found.imports
			});
			kept.push(found);
		}
		record.state = { kind: 'ready', index: new BuiltIndex(indexed, kept, otherLanguages) };
	}
}
