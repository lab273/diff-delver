/**
 * Finding references, for the report service (DESIGN 8.7): the places that
 * use a definition's name, on the side the definition is on, found by name
 * in what reading each file found (`#lib/core/code/references.ts`).
 *
 * A local's are looked for in its own file alone. Any other definition's
 * are looked for in its own file and the files the diff changes on that
 * side, then, once the side's tree is indexed (`tree-index.ts`), in the
 * files of the rest of the repository that use the name, nearest first,
 * reading them until `MOST_MATCHING_LINES` lines are found or the search's
 * time is up, as a search of the repository stops (DESIGN 8.3). Until the
 * index is ready, or when the tree has more files than are indexed, the
 * answer comes from the diff's own files and says why. Reading the rest of
 * the repository takes at most `SEARCH_SHARE` of the time limit, and the
 * rest is for reading the listed lines' text, a few files at once: the
 * definition's own file, the diff's files and the first few others always,
 * and a file the time then leaves no room for is not listed. Files whose code is not read
 * yet are counted, so the page can say so and ask again.
 *
 * Each line found is sent as the repository search sends one: its text,
 * shortened around the first use when long, with each use marked.
 */
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import type { CodeName } from '#lib/core/code/code-name.tiny.ts';
import {
	isLocal,
	rankReferences,
	rankUnread,
	referencesIn,
	type ReferenceGroup,
	type ReferencesStopped,
	type ReferredDefinition,
	type ReferringFile
} from '#lib/core/code/references.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import { linesOf } from '#lib/core/file-text.ts';
import { MOST_BYTES_TO_COLOUR } from '#lib/core/highlight/limits.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { ok, type Result } from '#lib/core/result.ts';
import {
	MOST_MATCHING_LINES,
	SEARCH_TIME_LIMIT_SECONDS,
	shownLineAround,
	type ShownMatchLine
} from '#lib/core/search/repository-search.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { blobTags, type BlobTags } from '../code/blob-tags.ts';
import type { KeptCode } from '../code/kept-code.ts';
import type { TreeIndexes } from '../code/tree-index.ts';
import { readBlobWithin, type Snapshot } from '../store/index.ts';
import {
	indexAnswer,
	later,
	type Definitions,
	type IndexAnswer,
	type SideFile
} from './definitions.ts';
import type { ReportError } from './report-error.ts';

/** A file's lines that use the name, as an answer lists them. */
export interface ReferenceFileAnswer {
	/** Its path on the side looked in. */
	readonly path: RepoPath;
	/** Its path in the diff, when the diff changes it. */
	readonly diffPath: RepoPath | undefined;
	readonly lines: readonly ({ readonly number: LineNumber } & ShownMatchLine)[];
}

export interface ReferencesAnswer {
	readonly name: CodeName;
	readonly side: Side;
	/** Where the side's index is, when it was looked in: not for a local, nor when no definition was found. */
	readonly index: IndexAnswer | undefined;
	readonly found:
		| {
				readonly kind: 'found';
				/** Whether the definition is local, so its uses were found in its scope, not by name alone. */
				readonly local: boolean;
				readonly groups: readonly {
					readonly group: ReferenceGroup;
					readonly files: readonly ReferenceFileAnswer[];
				}[];
				readonly lines: number;
				readonly files: number;
				readonly stopped: ReferencesStopped | undefined;
				/** How many files that may use the name have code not read yet: asked again, they may be. */
				readonly notReadYet: number;
		  }
		/** The file's code was not read, so its definitions are not known. */
		| { readonly kind: 'not read'; readonly later: boolean }
		/** No definition of the name starts on the line: the page asked of another version's. */
		| { readonly kind: 'gone' };
}

/** How many files' text is read at once, as a search's results are read. */
const READ_AT_ONCE = 4;

/** The share of the time limit reading the rest of the repository may take, so time is left to read the lines found. */
const SEARCH_SHARE = 0.7;

/** How long finding references may take, for tests. */
export interface ReferenceLimits {
	readonly timeLimitMs?: number;
	/** Where time is read from, in milliseconds: `performance.now` unless a test counts it. */
	readonly now?: () => number;
}

/** A file to look at, with its blob and its path in the diff when the diff changes it. */
interface LookedAt extends ReferringFile {
	readonly blob: BlobId;
	readonly diffPath: RepoPath | undefined;
}

const EMPTY_LINE: LineText = (() => {
	const empty = parseLineText('');
	if (!empty.ok) throw new Error('The empty line is not a line');
	return empty.value;
})();

export class References {
	readonly #kept: KeptCode;
	readonly #indexes: TreeIndexes;
	readonly #definitions: Definitions;
	readonly #log: (line: string) => void;

	constructor(
		kept: KeptCode,
		indexes: TreeIndexes,
		definitions: Definitions,
		log: (line: string) => void
	) {
		this.#kept = kept;
		this.#indexes = indexes;
		this.#definitions = definitions;
		this.#log = log;
	}

	#tagsOf(snapshot: Snapshot, path: RepoPath, blob: BlobId): Promise<BlobTags> {
		return blobTags(this.#kept, snapshot, path, blob, this.#log);
	}

	/**
	 * Where the definition of `name` that starts on `line` of `file`, on
	 * `side`, is used: grouped, ranked and cut to the search's limits.
	 */
	async find(
		snapshot: Snapshot,
		diff: Diff,
		side: Side,
		file: SideFile,
		line: LineNumber,
		name: CodeName,
		limits: ReferenceLimits = {}
	): Promise<Result<ReferencesAnswer, ReportError>> {
		const now = limits.now ?? ((): number => performance.now());
		const began = now();
		const timeLimitMs = limits.timeLimitMs ?? SEARCH_TIME_LIMIT_SECONDS * 1000;
		const timeIsUp = (share = 1): boolean => now() - began > timeLimitMs * share;
		const own = await this.#tagsOf(snapshot, file.path, file.blob);
		if (own.kind === 'unread' || own.tags === undefined) {
			return ok({
				name,
				side,
				index: undefined,
				found: { kind: 'not read', later: later(own) }
			});
		}
		const tags = own.tags;
		const at = tags.definitions.findIndex((each) => each.name === name && each.first === line);
		if (at === -1) return ok({ name, side, index: undefined, found: { kind: 'gone' } });
		const definition: ReferredDefinition = { path: file.path, tags, index: at };
		const sideDefinitions = await this.#definitions.sideDefinitions(snapshot, diff, side);
		const inDiff = (path: RepoPath, fileTags: CodeTags, blob: BlobId): LookedAt => {
			const changedFile = sideDefinitions.files.get(path);
			return {
				path,
				tags: fileTags,
				blob,
				diffPath: changedFile?.file.path,
				changed:
					changedFile === undefined
						? undefined
						: (each: LineNumber) => changedFile.changed[side].has(each)
			};
		};
		const files: LookedAt[] = [inDiff(file.path, tags, file.blob)];
		let index: IndexAnswer | undefined;
		let timedOut = false;
		let notReadYet = 0;
		if (!isLocal(definition)) {
			for (const [path, fileTags] of sideDefinitions.tags) {
				const blob = sideDefinitions.files.get(path)?.file[side]?.blob;
				if (path !== file.path && blob !== undefined) files.push(inDiff(path, fileTags, blob));
			}
			for (const path of sideDefinitions.notYet) if (path !== file.path) notReadYet += 1;
			const state = await this.#indexes.stateOf(snapshot, side);
			index = indexAnswer(state);
			if (!state.ok) {
				this.#log(`diff delver could not list a tree to index it: ${JSON.stringify(state.error)}`);
			}
			if (state.ok && state.value.kind === 'ready') {
				let found = files.reduce(
					(sum, each) => sum + referencesIn(definition, name, each).length,
					0
				);
				const rest = rankUnread(
					{ path: file.path, package: tags.package },
					name,
					state.value.index
						.filesUsing(name)
						.filter((each) => each.path !== file.path && !sideDefinitions.files.has(each.path))
						.map((each) => ({
							path: each.path,
							blob: each.blob,
							tags: { imports: each.imports, package: each.package }
						}))
				);
				// Read nearest first, until more lines are found than are listed, or the time is up.
				for (const each of rest) {
					if (found > MOST_MATCHING_LINES) break;
					if (timeIsUp(SEARCH_SHARE)) {
						timedOut = true;
						break;
					}
					const read = await this.#tagsOf(snapshot, each.path, each.blob);
					if (later(read)) notReadYet += 1;
					if (read.kind !== 'tags' || read.tags === undefined) continue;
					const looked = inDiff(each.path, read.tags, each.blob);
					found += referencesIn(definition, name, looked).length;
					files.push(looked);
				}
			}
		}
		const ranked = rankReferences(definition, name, files);
		const byPath = new Map(files.map((each) => [each.path, each]));
		// The lines' text, a few files at once in the order they are listed: the
		// definition's own file, the diff's files and the first few others always,
		// the rest while there is time.
		const texts = new Map<RepoPath, readonly LineText[]>();
		const always = new Set<RepoPath>([file.path]);
		for (const { group, files: listed } of ranked.groups) {
			if (group !== 'repository') for (const each of listed) always.add(each.path);
		}
		const others = [
			...new Set(ranked.groups.flatMap(({ files: listed }) => listed.map((each) => each.path)))
		].filter((path) => !always.has(path));
		const firstOthers = others.slice(0, READ_AT_ONCE);
		const toRead = [...always, ...others];
		const unchecked = always.size + firstOthers.length;
		for (let next = 0; next < toRead.length; next += READ_AT_ONCE) {
			if (next >= unchecked && timeIsUp()) {
				timedOut = true;
				break;
			}
			const batch = toRead.slice(next, next + READ_AT_ONCE);
			const read = await Promise.all(
				batch.map((path) => {
					const looked = byPath.get(path);
					return looked === undefined
						? Promise.resolve<readonly LineText[]>([])
						: this.#linesOf(snapshot, looked.blob);
				})
			);
			for (const [k, path] of batch.entries()) texts.set(path, read[k] ?? []);
		}
		const groups: { group: ReferenceGroup; files: ReferenceFileAnswer[] }[] = [];
		let listedLines = 0;
		let listedFiles = 0;
		for (const group of ranked.groups) {
			const listed: ReferenceFileAnswer[] = [];
			for (const each of group.files) {
				const looked = byPath.get(each.path);
				const fileLines = texts.get(each.path);
				// A file whose text the time left no room for is not listed.
				if (looked === undefined || fileLines === undefined) continue;
				listed.push({
					path: each.path,
					diffPath: looked.diffPath,
					lines: each.lines.map((used) => ({
						number: used.line,
						...shownLineAround(
							fileLines[used.line - 1] ?? EMPTY_LINE,
							used.columns.map((column) => ({ start: column, length: name.length }))
						)
					}))
				});
				listedLines += each.lines.length;
				listedFiles += 1;
			}
			if (listed.length > 0) groups.push({ group: group.group, files: listed });
		}
		return ok({
			name,
			side,
			index,
			found: {
				kind: 'found',
				local: isLocal(definition),
				groups,
				lines: listedLines,
				files: listedFiles,
				stopped: timedOut ? 'time' : ranked.cut ? 'lines' : undefined,
				notReadYet
			}
		});
	}

	/** A file's lines, as reading its code took them; none when it cannot be read now. */
	async #linesOf(snapshot: Snapshot, blob: BlobId): Promise<readonly LineText[]> {
		const read = await readBlobWithin(snapshot, blob, MOST_BYTES_TO_COLOUR);
		if (!read.ok || read.value.kind !== 'read') return [];
		return linesOf(read.value.bytes);
	}
}
