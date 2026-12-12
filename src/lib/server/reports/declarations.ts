/**
 * Declarations changed, for the report service (DESIGN 8.7): each side of
 * every changed file in a language with a pack is read from the snapshot
 * and its tags found, or taken from what was kept of its blob
 * (`kept-code.ts`), and the two sides matched (`#lib/core/code/declarations.ts`).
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
import { MOST_BYTES_TO_COLOUR, tooMuchToColour } from '#lib/core/highlight/limits.ts';
import { languageOf, type Language } from '#lib/core/highlight/language.ts';
import { hasPack, mayDeclare } from '#lib/core/code/packs.ts';
import {
	declarationsOf,
	type DiffDeclarations,
	type FileTags
} from '#lib/core/code/declarations.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import type { Diff, DiffFile } from '#lib/core/diff/diff.ts';
import type { FileVersion } from '#lib/core/diff/file-diff.ts';
import { linesOf, looksBinary } from '#lib/core/file-text.ts';
import { lineCountOf } from '#lib/core/line-count.tiny.ts';
import { ok, type Result } from '#lib/core/result.ts';
import { readBlobWithin, type Snapshot } from '../store/index.ts';
import type { KeptCode } from '../code/kept-code.ts';
import type { ReportError } from './report-error.ts';

/** How many snapshots' declarations are kept in memory. */
const KEPT_SNAPSHOTS = 8;

/** How many files are read at once, as the code worker takes them. */
const AT_ONCE = 8;

/** A side's tags, none because it has no such side, or unread: the file then has no rows. */
type SideTags =
	| { readonly kind: 'tags'; readonly tags: CodeTags | undefined }
	| {
			readonly kind: 'unread';
			/**
			 * Why: its code could not be read (`failed`); reading code is off,
			 * or the grammar could not be loaded, and it is tried again when
			 * next asked for (`cannot now`); the code worker was busy or ended,
			 * and it is read when next asked for (`not yet`); or it is not read
			 * by rule, as too large (`left out`).
			 */
			readonly why: 'failed' | 'cannot now' | 'not yet' | 'left out';
	  };

/** The declarations a diff changes, by file, and the files whose code could not be read. */
export interface FoundDeclarations {
	readonly rows: DiffDeclarations;
	readonly unread: ReadonlySet<RepoPath>;
	/** The files not read yet, since the code worker was not there for them: read when next asked for. */
	readonly pending: ReadonlySet<RepoPath>;
}

export class Declarations {
	readonly #kept: KeptCode;
	readonly #log: (line: string) => void;
	readonly #bySnapshot = new Map<string, Promise<FoundDeclarations>>();

	constructor(kept: KeptCode, log: (line: string) => void) {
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
			return { rows: declarationsOf(files), unread, pending };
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

	async #sideTags(snapshot: Snapshot, side: FileVersion | undefined): Promise<SideTags> {
		if (side === undefined) return { kind: 'tags', tags: undefined };
		const language: Language | undefined = languageOf(side.path);
		if (language === undefined || !hasPack(language)) return { kind: 'tags', tags: undefined };
		const read = await this.#kept.tagsOf(side.blob, language, async () => {
			const blob = await readBlobWithin(snapshot, side.blob, MOST_BYTES_TO_COLOUR);
			if (!blob.ok) return blob;
			if (blob.value.kind !== 'read' || looksBinary(blob.value.bytes)) return ok(undefined);
			const lines = linesOf(blob.value.bytes);
			if (tooMuchToColour(blob.value.size, lineCountOf(lines.length)) !== undefined) {
				return ok(undefined);
			}
			return ok(lines);
		});
		if (!read.ok) {
			const { error } = read;
			if ('kind' in error && error.kind === 'unavailable') {
				switch (error.why) {
					case 'ended':
					case 'closed':
					case 'busy':
						return { kind: 'unread', why: 'not yet' };
					case 'off':
					case 'grammar':
					case 'request':
						return { kind: 'unread', why: 'cannot now' };
					default: {
						const never: never = error;
						return never;
					}
				}
			}
			this.#log(
				`diff delver could not read the declarations of ${side.path}: ${JSON.stringify(error)}`
			);
			return { kind: 'unread', why: 'failed' };
		}
		return read.value === undefined
			? { kind: 'unread', why: 'left out' }
			: { kind: 'tags', tags: read.value };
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
