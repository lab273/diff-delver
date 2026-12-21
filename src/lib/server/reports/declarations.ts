/**
 * Declarations changed, for the report service (DESIGN 8.7): each side of
 * every changed file in a language with a pack is read from the snapshot
 * and its tags found, or taken from what was kept of its blob
 * (`../code/blob-tags.ts`), and the two sides matched
 * (`#lib/core/code/declarations.ts`).
 *
 * A side that is too large, looks generated or minified, or is not text, is
 * not read, as colouring leaves it plain (DESIGN 8.3); nor is a side the
 * code worker could not read, and such a file is named as unread, so what
 * shows them can say so; one the code worker was not there for, as when it
 * was ended over another file, is named as pending, not read yet. A file with a side not read has no rows, since
 * matching one side alone would call everything added or removed. A file
 * whose language has no pack has none either.
 *
 * What a snapshot's diff yields never changes, so it is kept for the last
 * few snapshots asked for; one the code worker could not finish, as when it
 * was busy, is not kept, and is worked out again when next asked for.
 */
import { mayDeclare } from '#lib/core/code/packs.ts';
import {
	declarationsOf,
	newDeclarations,
	type IndexedDeclarations,
	type FileTags
} from '#lib/core/code/declarations.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import type { Diff, DiffFile } from '#lib/core/diff/diff.ts';
import type { FileVersion } from '#lib/core/diff/file-diff.ts';
import { ok, type Result } from '#lib/core/result.ts';
import type { SinceFile } from '#lib/core/since/since-files.ts';
import type { Snapshot } from '../store/index.ts';
import { blobTags, type BlobTags } from '../code/blob-tags.ts';
import type { KeptCode, ShareColours } from '../code/kept-code.ts';
import type { ReportError } from './report-error.ts';

/** How many snapshots' declarations are kept in memory. */
const KEPT_SNAPSHOTS = 8;

/** How many files are read at once, as the code worker takes them. */
const AT_ONCE = 8;

/** The declarations a diff changes, by file, and the files whose code could not be read. */
export interface FoundDeclarations {
	readonly rows: IndexedDeclarations;
	readonly unread: ReadonlySet<RepoPath>;
	/** The files not read yet, since the code worker was not there for them: read when next asked for. */
	readonly pending: ReadonlySet<RepoPath>;
	/** The tags of each side of each file with rows, so where a row's headers are can be found. */
	readonly tags: ReadonlyMap<
		RepoPath,
		{ readonly old: CodeTags | undefined; readonly new: CodeTags | undefined }
	>;
}

export class Declarations {
	readonly #kept: KeptCode;
	readonly #share: ShareColours;
	readonly #log: (line: string) => void;
	readonly #bySnapshot = new Map<string, Promise<FoundDeclarations>>();

	constructor(kept: KeptCode, log: (line: string) => void, share: ShareColours) {
		this.#share = share;
		this.#kept = kept;
		this.#log = log;
	}

	/** The declarations the diff of `snapshot` changes, by file. */
	of(snapshot: Snapshot, diff: Diff): Promise<Result<FoundDeclarations, ReportError>> {
		const key = `${snapshot.store.id}/${snapshot.id}`;
		const known = this.#bySnapshot.get(key);
		if (known !== undefined) {
			// Asked for again: the most recent.
			this.#bySnapshot.delete(key);
			this.#bySnapshot.set(key, known);
			return known.then(ok);
		}
		let lasting = true;
		const made = (async () => {
			const files: FileTags[] = [];
			const unread = new Set<RepoPath>();
			const pending = new Set<RepoPath>();
			const wanted = diff.files.filter(mayDeclare);
			for (let at = 0; at < wanted.length; at += AT_ONCE) {
				const some = await Promise.all(
					wanted.slice(at, at + AT_ONCE).map(async (file) => {
						const old = await this.#sideTags(snapshot, file.file.old);
						const now = await this.#sideTags(snapshot, file.file.new);
						if (old.kind === 'unread' || now.kind === 'unread') {
							for (const side of [old, now]) {
								if (side.kind !== 'unread') continue;
								if (side.why === 'not yet' || side.why === 'cannot now') lasting = false;
								if (side.why === 'not yet') pending.add(file.file.path);
								if (side.why === 'failed' || side.why === 'cannot now') {
									unread.add(file.file.path);
								}
							}
							return undefined;
						}
						return tagsOfFile(file, old.tags, now.tags);
					})
				);
				for (const each of some) if (each !== undefined) files.push(each);
			}
			for (const path of unread) pending.delete(path);
			const tags = new Map(files.map((f) => [f.path, { old: f.old, new: f.new }] as const));
			return { rows: declarationsOf(files), unread, pending, tags };
		})();
		this.#bySnapshot.set(key, made);
		void made.then(() => {
			if (!lasting) this.#bySnapshot.delete(key);
		});
		while (this.#bySnapshot.size > KEPT_SNAPSHOTS) {
			const oldest = this.#bySnapshot.keys().next();
			if (oldest.done === true) break;
			this.#bySnapshot.delete(oldest.value);
		}
		return made.then(ok);
	}

	/** Only files changed since the review need their earlier tags. Read
	 * them by blob, including the merged old side after a clean rebase. */
	async since(snapshot: Snapshot, found: FoundDeclarations, files: readonly SinceFile[]) {
		const fresh = new Map<RepoPath, ReadonlySet<number>>();
		const pending = new Set<RepoPath>();
		const wanted = files.filter((f) => f.kind !== 'base-only');
		for (let at = 0; at < wanted.length; at += AT_ONCE) {
			await Promise.all(
				wanted.slice(at, at + AT_ONCE).map(async (file) => {
					const path = file.inDiff;
					if (path === undefined) return;
					const rows = found.rows.get(path);
					const sides = found.tags.get(path);
					if (rows === undefined || rows.length === 0 || sides === undefined) return;
					const earlier = await this.#sideTags(snapshot, file.change.old);
					if (earlier.kind === 'tags') fresh.set(path, newDeclarations(rows, sides, earlier.tags));
					else if (earlier.why === 'not yet') pending.add(path);
				})
			);
		}
		return { fresh, pending };
	}

	async #sideTags(snapshot: Snapshot, side: FileVersion | undefined): Promise<BlobTags> {
		if (side === undefined) return { kind: 'tags', tags: undefined };
		return blobTags(this.#kept, snapshot, side.path, side.blob, this.#log, this.#share);
	}
}

function tagsOfFile(
	file: DiffFile,
	old: CodeTags | undefined,
	now: CodeTags | undefined
): FileTags {
	return {
		path: file.file.path,
		oldPath: file.file.old?.path,
		changed: file.changed,
		old,
		new: now
	};
}
