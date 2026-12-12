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
import type { TextColumn } from './text-column.tiny.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { parseCodeName, type CodeName } from './code-name.tiny.ts';
import {
	isFoundByName,
	type CodeDefinition,
	type CodeImport,
	type CodeTags,
	type DefinitionIndex,
	type TextSpan
} from './tags.ts';

/** How near a definition is to the name, nearest first. */
export const NEARNESS = ['local', 'file', 'imported', 'package', 'folder', 'repository'] as const;
export type Nearness = (typeof NEARNESS)[number];

/** A file's place as nearness needs it: its path, and what it imports and its package. */
export interface PlaceFile {
	readonly path: RepoPath;
	readonly tags: Pick<CodeTags, 'imports' | 'package'>;
}

/** Where a name is written: its file, with what reading it found, its line and, when known, its column. */
export interface NamePlace {
	readonly path: RepoPath;
	readonly tags: CodeTags;
	readonly line: LineNumber;
	/** From 0, in UTF-16 units; without it, any place on the line may be the one meant. */
	readonly column?: TextColumn;
}

/**
 * Whether a place is in a span of text. Without its column, the place is
 * taken for in a span on its line only where the span holds all of the
 * line's code that can be: from a line before it to one after.
 */
function placeIn(place: NamePlace, span: TextSpan): boolean {
	const { line, column } = place;
	if (line < span.from.line || line > span.to.line) return false;
	if (column === undefined) return line > span.from.line && line < span.to.line;
	if (line === span.from.line && column < span.from.column) return false;
	return line < span.to.line || column < span.to.column;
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

/** What an import of `name` says of where it is from. */
interface ImportOf {
	/** The package it is in: `a.b` of `a.b.C`, and of a static import of a member of `a.b.C`. */
	readonly package: string;
	/** Whether it takes all of what it names, as `a.b.*`, and so `name` only perhaps. */
	readonly wildcard: boolean;
	/** What it is from, in the words the page names a library with: the import, or a static import's class. */
	readonly from: string;
	/** Its first part: `a` of `a.b.C` and of `a::b::C`. */
	readonly first: string;
}

/**
 * Where an import says `name` is from, if it imports it: `a.b` of `a.b.C`
 * and of `a.b.*`, as Rust writes them `a::b` of `a::b::C` and of `a::b::*`,
 * and the package of the class of a member import, as Java's static
 * imports (`a.b.C.max`, `a.b.C.*`).
 */
function importOf(imported: CodeImport, name: CodeName): ImportOf | undefined {
	const path: string = imported.name;
	const separator = path.includes('::') ? '::' : '.';
	const wildcard = path.endsWith(`${separator}*`);
	let holder: string;
	if (wildcard) holder = path.slice(0, -separator.length - 1);
	else {
		const at = path.lastIndexOf(separator);
		if (at === -1 || path.slice(at + separator.length) !== name) return undefined;
		holder = path.slice(0, at);
	}
	const first = path.split(separator)[0] ?? path;
	if (!imported.member) return { package: holder, wildcard, from: path, first };
	// A member import's holder is a class, in the package before it.
	const at = holder.lastIndexOf('.');
	return { package: at === -1 ? '' : holder.slice(0, at), wildcard, from: holder, first };
}

/** Whether the place's file imports a definition of `name` in a file of `file`'s package. */
function imports(place: PlaceFile, name: CodeName, file: CandidateFile): boolean {
	if (file.package === undefined) return false;
	return place.tags.imports.some((imported) => importOf(imported, name)?.package === file.package);
}

/**
 * The locals of the place's file that are in scope on its line: each a
 * local whose scope the line is in (the lambda, block, loop or catch it is
 * declared in, or else the whole definition holding it); a parameter on
 * any line of it; and a variable or a function from its first line on, but
 * not in the code a variable is defined from, where, as in `x = x + 1`,
 * `let x = x * 2` or `if let Some(x) = x`, the name is the one before it
 * (`value`, which a pack gives where its language means that). Of a scope's
 * variables, as a Python variable assigned again or a Rust `let` that
 * shadows another, the latest is the one meant, and it is meant over the
 * parameters before it in the same scope. The innermost come first.
 */
export function localsInScope(place: NamePlace, name: CodeName): readonly RankedCandidate[] {
	const { definitions } = place.tags;
	/** The latest variable of each scope, by its lines. */
	const variables = new Map<string, RankedCandidate>();
	/** Each parameter on its own: two lambdas on one line have parameters of the same name. */
	const parameters: { readonly key: string; readonly candidate: RankedCandidate }[] = [];
	for (const [index, definition] of definitions.entries()) {
		if (!definition.local || definition.name !== name) continue;
		const holder = definition.parent === undefined ? undefined : definitions[definition.parent];
		if (holder === undefined) continue;
		const scope = definition.scope ?? holder;
		if (place.line < scope.first || place.line > scope.last) continue;
		if (definition.kind !== 'parameter' && definition.first > place.line) continue;
		if (definition.value !== undefined && placeIn(place, definition.value)) continue;
		const key = `${String(scope.first)}-${String(scope.last)}`;
		const candidate: RankedCandidate = {
			file: { path: place.path, package: place.tags.package },
			index,
			definition,
			changed: false,
			nearness: 'local',
			distance: scope.last - scope.first
		};
		if (definition.kind === 'parameter') {
			parameters.push({ key, candidate });
			continue;
		}
		const earlier = variables.get(key);
		if (earlier !== undefined && earlier.definition.first > definition.first) continue;
		variables.set(key, candidate);
	}
	// A variable assigned in a parameter's scope after it, as `items = sorted(items)`, is the one meant.
	const kept = parameters.flatMap(({ key, candidate }) => {
		const variable = variables.get(key);
		return variable !== undefined && variable.definition.first >= candidate.definition.first
			? []
			: [candidate];
	});
	return [...kept, ...variables.values()];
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
 * repository is in, and whose first part names no folder or module at the
 * top of the repository, as from a library; that some files were not read, being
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

/** What the repository holds, as an import is told to come from elsewhere by. */
export interface RepositoryNames {
	/** The packages its files say they are in. */
	readonly packages: ReadonlySet<string>;
	/**
	 * The names of its folders and modules at its top, and in a `src` folder
	 * there: `shop` of `shop/model.py`, `src/shop/model.py` and `shop.py`.
	 * None for a language whose files say their package (`declaresPackages`),
	 * where a folder says nothing of where an import is from.
	 */
	readonly modules: ReadonlySet<string>;
}

/**
 * Why `name` may have no definition here. `repository` is what the
 * repository holds, when it is known: only then can an import be told to
 * come from elsewhere. A wildcard import may not be the one that holds it,
 * and a relative one, which a pack leaves out, is the repository's own.
 */
export function whyNoDefinition(
	tags: CodeTags,
	name: CodeName,
	repository: RepositoryNames | undefined,
	notRead: number,
	otherLanguages: readonly string[]
): NoDefinition {
	let library: CodeName | undefined;
	if (repository !== undefined) {
		for (const imported of tags.imports) {
			const of = importOf(imported, name);
			if (of === undefined || of.wildcard) continue;
			if (repository.packages.has(of.package) || repository.modules.has(of.first)) continue;
			const named = parseCodeName(of.from);
			if (named.ok) library = named.value;
			break;
		}
	}
	return { library, notRead, otherLanguages };
}
