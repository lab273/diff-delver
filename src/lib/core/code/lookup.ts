/**
 * Going to a definition (DESIGN 8.7, "What it gets wrong"): nothing here
 * knows types, so a name's definition is found by its name alone, and the
 * definitions of that name are ranked by how near they are to where it is
 * written.
 *
 * - A local variable or parameter in scope comes first: one defined inside
 *   the lambda, block, loop or catch it is declared in, innermost first.
 * - Then a definition in the same file, then one the file imports, then one
 *   in the same package or folder, then the rest of the repository, nearer
 *   folders first.
 * - Equally near definitions that the Delve changes come first.
 *
 * A candidate's code is shown first only when it is the only one, or when
 * it is local, in the same file or imported and no other is as near;
 * otherwise the list is shown, since a wrong answer that looks sure costs
 * the reviewer more than a short list. Every answer but a local one is found
 * by name, and says so.
 */
import type { LineNumber } from '../line-number.tiny.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import type { CodeName } from './code-name.tiny.ts';
import { isFoundByName, type CodeDefinition, type CodeTags, type DefinitionIndex } from './tags.ts';

/** How near a definition is to the name, nearest first. */
export const NEARNESS = ['local', 'file', 'imported', 'package', 'folder', 'repository'] as const;
export type Nearness = (typeof NEARNESS)[number];

/** A file's place as nearness needs it: its path, and what it imports and its package. */
export interface PlaceFile {
	readonly path: RepoPath;
	readonly tags: Pick<CodeTags, 'imports' | 'package'>;
}

/** Where a name is written: its file, with what reading it found, and its line. */
export interface NamePlace {
	readonly path: RepoPath;
	readonly tags: CodeTags;
	readonly line: LineNumber;
}

/** A file a definition is in, as the lookup needs it. */
export interface CandidateFile {
	readonly path: RepoPath;
	/** Its package, where its language has one and it says it. */
	readonly package: CodeName | undefined;
}

/** A definition of the name, in a file of the side looked in. */
export interface Candidate {
	readonly file: CandidateFile;
	/** Its place among its file's definitions. */
	readonly index: DefinitionIndex;
	readonly definition: CodeDefinition;
	/** Whether the Delve changes its own lines. */
	readonly changed: boolean;
}

/** A candidate, with how near it is. */
export interface RankedCandidate extends Candidate {
	readonly nearness: Nearness;
	/**
	 * How far it is within its nearness: for a local, how many lines its
	 * scope spans, so the innermost is nearest; for the
	 * rest of the repository, how many folders lie between; otherwise 0.
	 */
	readonly distance: number;
}

/** The definitions of a name, ranked, and how the page shows them. */
export interface RankedLookup {
	readonly candidates: readonly RankedCandidate[];
	/** Whether the first is shown with its code, rather than the list. */
	readonly showFirst: boolean;
	/** Whether the answer is found by name alone: any answer but a local one. */
	readonly byName: boolean;
}

/** The folder a path is in, as its parts: none at the top of the tree. */
function foldersOf(path: RepoPath): readonly string[] {
	return path.split('/').slice(0, -1);
}

/** How many folders lie between two files' folders: up from one, then down to the other. */
export function folderDistance(from: RepoPath, to: RepoPath): number {
	const a = foldersOf(from);
	const b = foldersOf(to);
	let shared = 0;
	while (shared < a.length && shared < b.length && a[shared] === b[shared]) shared += 1;
	return a.length - shared + (b.length - shared);
}

/**
 * The package an import names a definition of, or the package a wildcard
 * import takes all of: `a.b` of `a.b.C` and of `a.b.*`, and, as Rust
 * writes them, `a::b` of `a::b::C` and of `a::b::*`.
 */
function importedFrom(imported: CodeName, name: CodeName): string | undefined {
	const separator = imported.includes('::') ? '::' : '.';
	if (imported.endsWith(`${separator}*`)) return imported.slice(0, -separator.length - 1);
	const at = imported.lastIndexOf(separator);
	if (at === -1 || imported.slice(at + separator.length) !== name) return undefined;
	return imported.slice(0, at);
}

/** Whether the place's file imports a definition of `name` in a file of `file`'s package. */
function imports(place: PlaceFile, name: CodeName, file: CandidateFile): boolean {
	if (file.package === undefined) return false;
	return place.tags.imports.some((imported) => importedFrom(imported, name) === file.package);
}

/**
 * The locals of the place's file that are in scope on its line: each a
 * local whose scope the line is in (the lambda, block, loop or catch it is
 * declared in, or else the whole definition holding it), and for a
 * variable, one defined on or before it. Of several variables in the same
 * scope, as a Python variable assigned again or a Rust `let` that shadows
 * another, the latest is the one meant. The innermost come first.
 */
export function localsInScope(place: NamePlace, name: CodeName): readonly RankedCandidate[] {
	const { definitions } = place.tags;
	const byScope = new Map<string, RankedCandidate>();
	for (const [index, definition] of definitions.entries()) {
		if (!definition.local || definition.name !== name) continue;
		const holder = definition.parent === undefined ? undefined : definitions[definition.parent];
		if (holder === undefined) continue;
		const scope = definition.scope ?? holder;
		if (place.line < scope.first || place.line > scope.last) continue;
		if (definition.kind !== 'parameter' && definition.first > place.line) continue;
		// A parameter is its own: only a variable is taken for one assigned again.
		const key =
			definition.kind === 'parameter'
				? `parameter ${String(index)}`
				: `${String(scope.first)}-${String(scope.last)}`;
		const earlier = byScope.get(key);
		if (earlier !== undefined && earlier.definition.first > definition.first) continue;
		byScope.set(key, {
			file: { path: place.path, package: place.tags.package },
			index,
			definition,
			changed: false,
			nearness: 'local',
			distance: scope.last - scope.first
		});
	}
	return [...byScope.values()];
}

/** How near a definition that is not local is to the place: where in its file the name is written does not count. */
export function nearnessOf(
	place: PlaceFile,
	name: CodeName,
	file: CandidateFile
): { readonly nearness: Nearness; readonly distance: number } {
	if (file.path === place.path) return { nearness: 'file', distance: 0 };
	if (imports(place, name, file)) return { nearness: 'imported', distance: 0 };
	if (file.package !== undefined && file.package === place.tags.package) {
		return { nearness: 'package', distance: 0 };
	}
	const distance = folderDistance(place.path, file.path);
	if (distance === 0) return { nearness: 'folder', distance: 0 };
	return { nearness: 'repository', distance };
}

/** Nearest first; equally near, what the Delve changes first; then by path and line. */
export function compareRanked(a: RankedCandidate, b: RankedCandidate): number {
	return (
		NEARNESS.indexOf(a.nearness) - NEARNESS.indexOf(b.nearness) ||
		a.distance - b.distance ||
		Number(b.changed) - Number(a.changed) ||
		(a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0) ||
		a.definition.first - b.definition.first
	);
}

/** The nearnesses whose first candidate may be shown with its code. */
const SURE: ReadonlySet<Nearness> = new Set<Nearness>(['local', 'file', 'imported']);

/**
 * The definitions of `name` for a place, ranked: the locals in scope from
 * the place's own file, and `others`, the definitions that are not local,
 * from any file of the side looked in, its own among them. A local of
 * another file, or one out of scope, is not one.
 */
export function rankDefinitions(
	place: NamePlace,
	name: CodeName,
	others: readonly Candidate[]
): RankedLookup {
	const ranked: RankedCandidate[] = [...localsInScope(place, name)];
	for (const candidate of others) {
		if (!isFoundByName(candidate.definition) || candidate.definition.name !== name) continue;
		ranked.push({ ...candidate, ...nearnessOf(place, name, candidate.file) });
	}
	ranked.sort(compareRanked);
	const [first, second] = ranked;
	const showFirst =
		first !== undefined &&
		(second === undefined ||
			(SURE.has(first.nearness) &&
				(second.nearness !== first.nearness || second.distance !== first.distance)));
	return {
		candidates: ranked,
		showFirst,
		byName: !(showFirst && first.nearness === 'local')
	};
}

/**
 * What the page can tell of a name with no definition in the repository's
 * files (DESIGN 8.7): that the file imports it from a package no file of the
 * repository is in, as from a library; that some files were not read, being
 * too large or looking generated; or that the repository has files in
 * languages diff delver does not read yet. Each is undefined, or empty, when
 * it cannot be told.
 */
export interface NoDefinition {
	/** The import that names it, from a package no file of the repository is in. */
	readonly library: CodeName | undefined;
	/** How many files of the language were not read, as too large or generated. */
	readonly notRead: number;
	/** The languages of the repository's files that diff delver does not read yet, by name. */
	readonly otherLanguages: readonly string[];
}

/**
 * Why `name` may have no definition here. `packages` are the packages of
 * the repository's files, when they are known: only then can an import be
 * told to come from elsewhere.
 */
export function whyNoDefinition(
	tags: CodeTags,
	name: CodeName,
	packages: ReadonlySet<string> | undefined,
	notRead: number,
	otherLanguages: readonly string[]
): NoDefinition {
	const library =
		packages === undefined
			? undefined
			: tags.imports.find((imported) => {
					if (imported.endsWith('.*') || imported.endsWith('::*')) return false;
					const from = importedFrom(imported, name);
					return from !== undefined && !packages.has(from);
				});
	return { library, notRead, otherLanguages };
}
