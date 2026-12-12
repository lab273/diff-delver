/**
 * Going to a definition, for the report service (DESIGN 8.7): the names a
 * file's lines use, to choose from, and where a name is defined, on the side
 * its line is on.
 *
 * A name is looked up in its own file, its locals in scope first, then in
 * the files the diff changes on that side, then, once the side's tree is
 * indexed (`tree-index.ts`), in the rest of the repository, all ranked by
 * nearness (`#lib/core/code/lookup.ts`). Until the index is ready, or when
 * the tree has more files than are indexed, the answer comes from the
 * diff's own files and says why.
 *
 * What the diff's files define on each side is kept for the last few
 * snapshots asked for, as Declarations changed keeps its rows; one the code
 * worker could not finish is not kept. At most `MOST_LISTED` candidates are
 * listed, with the count of the rest; for each, whether the Delve changes
 * its lines, and where it is on the other side when it is there too.
 */
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import type { CodeHeader } from '#lib/core/code/code-header.tiny.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import type { CodeName } from '#lib/core/code/code-name.tiny.ts';
import {
	nearnessOf,
	NEARNESS,
	rankDefinitions,
	whyNoDefinition,
	type Candidate,
	type Nearness,
	type NamePlace,
	type NoDefinition,
	type RankedCandidate
} from '#lib/core/code/lookup.ts';
import {
	containersOf,
	isFoundByName,
	type CodeTags,
	type DefinitionKind
} from '#lib/core/code/tags.ts';
import { declaresPackages } from '#lib/core/code/packs.ts';
import { grammarOf, type GrammarName } from '#lib/core/code/grammars.ts';
import { languageOf } from '#lib/core/highlight/language.ts';
import type { Diff, DiffFile } from '#lib/core/diff/diff.ts';
import { fileCountOf, type FileCount } from '#lib/core/file-count.tiny.ts';
import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { TextColumn } from '#lib/core/code/text-column.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { ok, type Result } from '#lib/core/result.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { blobTags, type BlobTags } from '../code/blob-tags.ts';
import type { KeptCode } from '../code/kept-code.ts';
import type { IndexState, TreeIndexes } from '../code/tree-index.ts';
import type { Snapshot } from '../store/index.ts';
import type { ReportError } from './report-error.ts';

/** The most candidates an answer lists. */
export const MOST_LISTED = 20;

/** How many snapshots' sides' diff definitions are kept in memory. */
const KEPT_SIDES = 8;

/** How many of the diff's files are read at once, as the code worker takes them. */
const READ_AT_ONCE = 4;

/** A file of a side, by its path on that side and its blob. */
export interface SideFile {
	readonly path: RepoPath;
	readonly blob: BlobId;
}

/** The names a file's lines use, or why there are none to choose. */
export type NamesOnLines =
	| {
			readonly kind: 'names';
			readonly lines: readonly {
				readonly line: LineNumber;
				readonly names: readonly { readonly name: CodeName; readonly column: TextColumn }[];
			}[];
	  }
	| { readonly kind: 'no pack' }
	| { readonly kind: 'not read'; readonly later: boolean };

/** A definition an answer lists. */
export interface FoundDefinition {
	readonly kind: DefinitionKind;
	readonly name: CodeName;
	readonly header: CodeHeader;
	readonly containers: readonly CodeName[];
	readonly side: Side;
	readonly path: RepoPath;
	readonly first: LineNumber;
	readonly last: LineNumber;
	readonly nearness: Nearness;
	readonly changedAt: LineNumber | undefined;
	readonly other:
		{ readonly path: RepoPath; readonly first: LineNumber; readonly last: LineNumber } | undefined;
	/** Its header's colours, as its code is coloured, where they were worked out already (`header-colours.ts`). */
	readonly colours?: readonly ColourRun[];
}

/** Where the side's index is, as an answer says it. */
export type IndexAnswer =
	| { readonly kind: 'ready' }
	| { readonly kind: 'building'; readonly read: FileCount; readonly files: FileCount }
	| { readonly kind: 'too large'; readonly files: FileCount }
	| { readonly kind: 'failed' };

export interface DefinitionAnswer {
	readonly name: CodeName;
	readonly side: Side;
	readonly index: IndexAnswer;
	readonly found:
		| {
				readonly kind: 'found';
				readonly candidates: readonly FoundDefinition[];
				readonly more: number;
				readonly showFirst: boolean;
				readonly byName: boolean;
		  }
		| ({ readonly kind: 'none' } & NoDefinition)
		| { readonly kind: 'not read'; readonly later: boolean };
}

/** What the diff's files of one side define, by name, with the files themselves. */
export interface SideDefinitions {
	/** Each file the diff changes that has this side, by its path on it. */
	readonly files: ReadonlyMap<RepoPath, DiffFile>;
	/** What reading each of them found. */
	readonly tags: ReadonlyMap<RepoPath, CodeTags>;
	readonly byName: ReadonlyMap<CodeName, readonly Candidate[]>;
	/** Those whose code is not read yet, by their path on this side: asked again, they may be. */
	readonly notYet: ReadonlySet<RepoPath>;
}

/** Whether what a file's tags were read as may be asked for again and found. */
export function later(read: BlobTags): boolean {
	return read.kind === 'unread' && (read.why === 'not yet' || read.why === 'cannot now');
}

export class Definitions {
	readonly #kept: KeptCode;
	readonly #indexes: TreeIndexes;
	readonly #log: (line: string) => void;
	readonly #sides = new Map<string, Promise<SideDefinitions>>();

	constructor(kept: KeptCode, indexes: TreeIndexes, log: (line: string) => void) {
		this.#kept = kept;
		this.#indexes = indexes;
		this.#log = log;
	}

	#tagsOf(snapshot: Snapshot, file: SideFile): Promise<BlobTags> {
		return blobTags(this.#kept, snapshot, file.path, file.blob, this.#log);
	}

	/** The names lines `first` to `last` of a file use, each where it is written. */
	async names(
		snapshot: Snapshot,
		file: SideFile,
		first: LineNumber,
		last: LineNumber
	): Promise<NamesOnLines> {
		const read = await this.#tagsOf(snapshot, file);
		if (read.kind === 'unread') return { kind: 'not read', later: later(read) };
		if (read.tags === undefined) return { kind: 'no pack' };
		const byLine = new Map<LineNumber, { name: CodeName; column: TextColumn }[]>();
		for (const reference of read.tags.references) {
			if (reference.line < first || reference.line > last) continue;
			const on = byLine.get(reference.line) ?? [];
			on.push({ name: reference.name, column: reference.column });
			byLine.set(reference.line, on);
		}
		return {
			kind: 'names',
			lines: [...byLine.entries()]
				.sort(([a], [b]) => a - b)
				.map(([line, names]) => ({ line, names: names.sort((a, b) => a.column - b.column) }))
		};
	}

	/** What the diff's files of `side` define, by name, kept for the last few snapshots. */
	sideDefinitions(snapshot: Snapshot, diff: Diff, side: Side): Promise<SideDefinitions> {
		const key = `${snapshot.store.id}/${snapshot.id}/${side}`;
		const known = this.#sides.get(key);
		if (known !== undefined) {
			this.#sides.delete(key);
			this.#sides.set(key, known);
			return known;
		}
		let lasting = true;
		const made = (async (): Promise<SideDefinitions> => {
			const files = new Map<RepoPath, DiffFile>();
			const read = new Map<RepoPath, CodeTags>();
			const byName = new Map<CodeName, Candidate[]>();
			const notYet = new Set<RepoPath>();
			const sides: { readonly file: DiffFile; readonly version: SideFile }[] = [];
			for (const file of diff.files) {
				const version = file.file[side];
				if (version === undefined || file.file.content.kind !== 'text') continue;
				files.set(version.path, file);
				sides.push({ file, version });
			}
			// A few files are read at once, as the code worker takes them; they are kept in order.
			const reads: Promise<BlobTags>[] = [];
			let next = 0;
			const readNext = async (): Promise<void> => {
				while (next < sides.length) {
					const at = next;
					next += 1;
					const each = sides[at];
					if (each === undefined) continue;
					const reading = this.#tagsOf(snapshot, each.version);
					reads[at] = reading;
					await reading;
				}
			};
			await Promise.all(Array.from({ length: READ_AT_ONCE }, readNext));
			for (const [at, { file, version }] of sides.entries()) {
				const reading = reads[at];
				if (reading === undefined) continue;
				const found = await reading;
				if (later(found)) {
					lasting = false;
					notYet.add(version.path);
				}
				if (found.kind !== 'tags' || found.tags === undefined) continue;
				const tags = found.tags;
				read.set(version.path, tags);
				for (const [index, definition] of tags.definitions.entries()) {
					if (!isFoundByName(definition)) continue;
					const list = byName.get(definition.name) ?? [];
					list.push({
						file: { path: version.path, package: tags.package },
						index,
						definition,
						changed: file.changed[side].overlaps(definition.first, definition.last)
					});
					byName.set(definition.name, list);
				}
			}
			return { files, tags: read, byName, notYet };
		})();
		this.#sides.set(key, made);
		void made.then(() => {
			if (!lasting) this.#sides.delete(key);
		});
		while (this.#sides.size > KEPT_SIDES) {
			const oldest = this.#sides.keys().next();
			if (oldest.done === true) break;
			this.#sides.delete(oldest.value);
		}
		return made;
	}

	/**
	 * Where `name`, written on `line` of `file` on `side`, at `column` when
	 * known, is defined: looked up on that side, as far as its tree's index
	 * has got.
	 */
	async find(
		snapshot: Snapshot,
		diff: Diff,
		side: Side,
		file: SideFile,
		line: LineNumber,
		name: CodeName,
		column?: TextColumn
	): Promise<Result<DefinitionAnswer, ReportError>> {
		const [own, sideDefinitions, state] = await Promise.all([
			this.#tagsOf(snapshot, file),
			this.sideDefinitions(snapshot, diff, side),
			this.#indexes.stateOf(snapshot, side)
		]);
		const index = indexAnswer(state);
		if (!state.ok) {
			this.#log(`diff delver could not list a tree to index it: ${JSON.stringify(state.error)}`);
		}
		if (own.kind === 'unread' || own.tags === undefined) {
			return ok({ name, side, index, found: { kind: 'not read', later: later(own) } });
		}
		const tags = own.tags;
		const tagsByPath = new Map<RepoPath, CodeTags>(sideDefinitions.tags);
		tagsByPath.set(file.path, tags);
		const place: NamePlace = {
			path: file.path,
			tags,
			line,
			...(column === undefined ? {} : { column })
		};
		const ownFile = sideDefinitions.files.get(file.path);
		const others: Candidate[] = [];
		for (const [at, definition] of tags.definitions.entries()) {
			if (!isFoundByName(definition) || definition.name !== name) continue;
			others.push({
				file: { path: file.path, package: tags.package },
				index: at,
				definition,
				changed: ownFile?.changed[side].overlaps(definition.first, definition.last) ?? false
			});
		}
		for (const candidate of sideDefinitions.byName.get(name) ?? []) {
			if (candidate.file.path !== file.path) others.push(candidate);
		}
		let total = others.length;
		const ready = state.ok && state.value.kind === 'ready' ? state.value.index : undefined;
		if (ready !== undefined) {
			const rest = ready
				.definitionsOf(name)
				.filter(({ file: at }) => at.path !== file.path && !sideDefinitions.files.has(at.path))
				.map((each) => ({ ...each, ...nearnessOf(place, name, each.file) }))
				.sort(
					(a, b) =>
						NEARNESS.indexOf(a.nearness) - NEARNESS.indexOf(b.nearness) ||
						a.distance - b.distance ||
						(a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0) ||
						a.index - b.index
				);
			total += rest.length;
			// Only the nearest can be listed, by tier and then distance, as they are ranked:
			// what else they are is read for those alone.
			for (const each of rest.slice(0, MOST_LISTED + 1)) {
				const read = await this.#tagsOf(snapshot, each.file);
				const found = read.kind === 'tags' ? read.tags : undefined;
				const definition = found?.definitions[each.index];
				if (found === undefined || definition === undefined || definition.name !== name) {
					total -= 1;
					continue;
				}
				tagsByPath.set(each.file.path, found);
				others.push({
					file: { path: each.file.path, package: each.file.package },
					index: each.index,
					definition,
					changed: false
				});
			}
		}
		const ranked = rankDefinitions(place, name, others);
		total += ranked.candidates.length - others.length;
		if (ranked.candidates.length === 0) {
			// Only where files do not say their package does a folder at the top make an import the repository's own.
			const grammar = grammarOfPath(file.path);
			const byFolders = grammar !== undefined && !declaresPackages(grammar);
			const why = whyNoDefinition(
				tags,
				name,
				ready === undefined
					? undefined
					: { packages: ready.packages, modules: byFolders ? ready.modules : new Set<string>() },
				ready?.notRead ?? 0,
				ready?.otherLanguages ?? []
			);
			return ok({ name, side, index, found: { kind: 'none', ...why } });
		}
		const listed = ranked.candidates.slice(0, MOST_LISTED);
		const candidates: FoundDefinition[] = [];
		for (const candidate of listed) {
			candidates.push(
				await this.#found(
					snapshot,
					side,
					sideDefinitions,
					candidate,
					tagsByPath.get(candidate.file.path)
				)
			);
		}
		return ok({
			name,
			side,
			index,
			found: {
				kind: 'found',
				candidates,
				more: Math.max(0, total - listed.length),
				showFirst: ranked.showFirst,
				byName: ranked.byName
			}
		});
	}

	/** A candidate as an answer lists it: what holds it, its changed line and its other side. */
	async #found(
		snapshot: Snapshot,
		side: Side,
		sideDefinitions: SideDefinitions,
		candidate: RankedCandidate,
		tags: CodeTags | undefined
	): Promise<FoundDefinition> {
		const { definition, file } = candidate;
		const inDiff = sideDefinitions.files.get(file.path);
		const containers = (
			tags === undefined ? [] : containersOf(tags.definitions, candidate.index)
		).flatMap((at) => {
			const holder = tags?.definitions[at];
			return holder === undefined ? [] : [holder.name];
		});
		const changed = inDiff?.changed[side].within(definition.first, definition.last).min;
		return {
			kind: definition.kind,
			name: definition.name,
			header: definition.header,
			containers,
			side,
			path: file.path,
			first: definition.first,
			last: definition.last,
			nearness: candidate.nearness,
			changedAt: changed === undefined ? undefined : lineNumberOf(changed),
			other: await this.#otherSide(snapshot, side, file.path, inDiff, definition, containers)
		};
	}

	/**
	 * The same definition on the other side: in a file the diff does not
	 * change, the same lines; in one it changes, the definition of the same
	 * kind, name and containers in its other version, by header first.
	 */
	async #otherSide(
		snapshot: Snapshot,
		side: Side,
		path: RepoPath,
		inDiff: DiffFile | undefined,
		definition: Candidate['definition'],
		containers: readonly CodeName[]
	): Promise<FoundDefinition['other']> {
		if (inDiff === undefined) return { path, first: definition.first, last: definition.last };
		const other = inDiff.file[side === 'old' ? 'new' : 'old'];
		if (other === undefined) return undefined;
		const read = await this.#tagsOf(snapshot, other);
		if (read.kind !== 'tags' || read.tags === undefined) return undefined;
		const { definitions } = read.tags;
		const same = definitions.filter((each, at) => {
			if (each.kind !== definition.kind || each.name !== definition.name) return false;
			const held = containersOf(definitions, at).map((k) => definitions[k]?.name);
			return held.length === containers.length && held.every((n, k) => n === containers[k]);
		});
		const match = same.find((each) => each.header === definition.header) ?? same[0];
		return match === undefined
			? undefined
			: { path: other.path, first: match.first, last: match.last };
	}
}

/** Where a side's index is, as an answer says it. */
export function indexAnswer(state: Result<IndexState, unknown>): IndexAnswer {
	if (!state.ok) return { kind: 'failed' };
	switch (state.value.kind) {
		case 'ready':
			return { kind: 'ready' };
		case 'building':
			return {
				kind: 'building',
				read: fileCountOf(state.value.read),
				files: fileCountOf(state.value.files)
			};
		case 'too large':
			return { kind: 'too large', files: fileCountOf(state.value.files) };
	}
}

/** The grammar that reads a file, by its path. */
function grammarOfPath(path: RepoPath): GrammarName | undefined {
	const language = languageOf(path);
	return language === undefined ? undefined : grammarOf(language)?.name;
}
