/**
 * Finding references (DESIGN 8.7, "Going to a definition, and back", step
 * 3): the places that use a definition's name, found by the name alone, as
 * the tags give them, never by text.
 *
 * - A local's references stay within the lines it is local to, and only
 *   where it is the innermost local of its name in scope.
 * - Any other definition's references are every use of its name on its
 *   side, except where a local of the same name is in scope, which the
 *   name then means instead.
 *
 * They are grouped, in this order: the diff's changed lines, other lines of
 * the diff's files, and the rest of the repository. Within a group they
 * are listed by file, ranked by how near each file is to the definition by
 * the nearness going to a definition uses (`lookup.ts`): the definition's
 * own file, then a file that imports it, then its package or folder, then
 * the rest, nearer folders first. A line that uses the name more than once
 * is one line, with each use marked. The first `MOST_MATCHING_LINES` lines,
 * as the repository search lists, are kept, and the list says when it
 * stopped.
 */
import type { LineNumber } from '../line-number.tiny.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { MOST_MATCHING_LINES, SEARCH_TIME_LIMIT_SECONDS } from '../search/repository-search.ts';
import { countOf } from '../viewer/words.ts';
import type { CodeName } from './code-name.tiny.ts';
import {
	localsInScope,
	NEARNESS,
	nearnessOf,
	type CandidateFile,
	type Nearness,
	type NamePlace,
	type PlaceFile
} from './lookup.ts';
import type { CodeTags, DefinitionIndex } from './tags.ts';

/** The groups references are listed in, in order. */
export const REFERENCE_GROUPS = ['changed', 'diff', 'repository'] as const;
export type ReferenceGroup = (typeof REFERENCE_GROUPS)[number];

/** The definition whose references are found: its file, with what reading it found, and its place among its definitions. */
export interface ReferredDefinition {
	readonly path: RepoPath;
	readonly tags: CodeTags;
	readonly index: DefinitionIndex;
}

/** A file whose uses of the name are looked at. */
export interface ReferringFile {
	readonly path: RepoPath;
	readonly tags: CodeTags;
	/**
	 * For a file the diff changes on the side looked in, whether a line of
	 * it is one the diff changes; undefined for any other file.
	 */
	readonly changed: ((line: LineNumber) => boolean) | undefined;
}

/** A line that uses the name, with the columns it is written at, in UTF-16 units. */
export interface ReferenceLine {
	readonly line: LineNumber;
	readonly columns: readonly number[];
}

/** A file's lines that use the name, in one group. */
export interface ReferencingFile {
	readonly path: RepoPath;
	readonly nearness: Nearness;
	/** How far within its nearness, as `lookup.ts` counts it. */
	readonly distance: number;
	readonly lines: readonly ReferenceLine[];
}

export interface ReferenceGroupFiles {
	readonly group: ReferenceGroup;
	readonly files: readonly ReferencingFile[];
}

/** The references found, grouped and ranked, cut to the limit. */
export interface RankedReferences {
	/** Each group with any lines, in order. */
	readonly groups: readonly ReferenceGroupFiles[];
	/** How many lines are listed. */
	readonly lines: number;
	/** How many files they are in, counting a file once in each group it is in. */
	readonly files: number;
	/** Whether more lines were found than are listed. */
	readonly cut: boolean;
}

/** The lines a local definition is local to: the code it is declared in, or its holder's lines. */
function scopeOf(definition: ReferredDefinition): { first: number; last: number } | undefined {
	const own = definition.tags.definitions[definition.index];
	if (own === undefined || !own.local) return undefined;
	const holder = own.parent === undefined ? undefined : definition.tags.definitions[own.parent];
	return own.scope ?? holder;
}

/** Whether the definition is local, so its references stay in its own file. */
export function isLocal(definition: ReferredDefinition): boolean {
	return definition.tags.definitions[definition.index]?.local === true;
}

/** The innermost local of `name` in scope at a place, if any. */
function innermostLocal(place: NamePlace, name: CodeName): DefinitionIndex | undefined {
	let best: { index: DefinitionIndex; distance: number } | undefined;
	for (const each of localsInScope(place, name)) {
		if (best === undefined || each.distance < best.distance) {
			best = { index: each.index, distance: each.distance };
		}
	}
	return best?.index;
}

/**
 * The lines of `file` that use the definition's name `name` to mean it, in
 * order, each with its columns.
 */
export function referencesIn(
	definition: ReferredDefinition,
	name: CodeName,
	file: ReferringFile
): readonly ReferenceLine[] {
	const scope = scopeOf(definition);
	if (scope !== undefined && file.path !== definition.path) return [];
	const byLine = new Map<LineNumber, number[]>();
	for (const reference of file.tags.references) {
		if (reference.name !== name) continue;
		const place: NamePlace = { path: file.path, tags: file.tags, line: reference.line };
		const local = innermostLocal(place, name);
		if (scope === undefined) {
			// The name means a local here, not the definition.
			if (local !== undefined) continue;
		} else if (
			reference.line < scope.first ||
			reference.line > scope.last ||
			local !== definition.index
		) {
			continue;
		}
		const columns = byLine.get(reference.line) ?? [];
		columns.push(reference.column);
		byLine.set(reference.line, columns);
	}
	return [...byLine.entries()]
		.sort(([a], [b]) => a - b)
		.map(([line, columns]) => ({ line, columns: columns.sort((a, b) => a - b) }));
}

/** How near a file that uses the name is to the definition: as near as the definition is to it. */
export function referenceNearness(
	definition: ReferredDefinition,
	name: CodeName,
	file: { readonly path: RepoPath; readonly tags: CodeTags }
): { readonly nearness: Nearness; readonly distance: number } {
	if (isLocal(definition)) return { nearness: 'local', distance: 0 };
	const at: CandidateFile = { path: definition.path, package: definition.tags.package };
	return nearnessOf(file, name, at);
}

/**
 * The order the rest of the repository's files are read in: by the same
 * nearness they are listed by, from what the index keeps of each, what it
 * imports and its package, then by path. Reading stops at the limit, so the
 * files listed are the nearest. Each file's nearness is worked out once.
 */
export function rankUnread<F extends PlaceFile>(
	definition: CandidateFile,
	name: CodeName,
	files: readonly F[]
): readonly F[] {
	return files
		.map((file) => {
			const near = nearnessOf(file, name, definition);
			return { file, tier: NEARNESS.indexOf(near.nearness), distance: near.distance };
		})
		.sort(
			(a, b) =>
				a.tier - b.tier ||
				a.distance - b.distance ||
				(a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0)
		)
		.map(({ file }) => file);
}

/** The group a line of a file is in. */
function groupOf(file: ReferringFile, line: LineNumber): ReferenceGroup {
	if (file.changed === undefined) return 'repository';
	return file.changed(line) ? 'changed' : 'diff';
}

function compareFiles(a: ReferencingFile, b: ReferencingFile): number {
	return (
		NEARNESS.indexOf(a.nearness) - NEARNESS.indexOf(b.nearness) ||
		a.distance - b.distance ||
		(a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
	);
}

/**
 * The references of the definition in `files`, each file once, grouped and
 * ranked, at most `most` lines (`MOST_MATCHING_LINES` by default) and
 * whether more were found.
 */
export function rankReferences(
	definition: ReferredDefinition,
	name: CodeName,
	files: readonly ReferringFile[],
	most: number = MOST_MATCHING_LINES
): RankedReferences {
	const grouped = new Map<ReferenceGroup, ReferencingFile[]>();
	for (const file of files) {
		const lines = referencesIn(definition, name, file);
		if (lines.length === 0) continue;
		const near = referenceNearness(definition, name, file);
		const byGroup = new Map<ReferenceGroup, ReferenceLine[]>();
		for (const line of lines) {
			const group = groupOf(file, line.line);
			const list = byGroup.get(group) ?? [];
			list.push(line);
			byGroup.set(group, list);
		}
		for (const [group, groupLines] of byGroup) {
			const list = grouped.get(group) ?? [];
			list.push({ path: file.path, ...near, lines: groupLines });
			grouped.set(group, list);
		}
	}
	const groups: ReferenceGroupFiles[] = [];
	let left = most;
	let total = 0;
	let fileCount = 0;
	for (const group of REFERENCE_GROUPS) {
		const found = (grouped.get(group) ?? []).sort(compareFiles);
		const kept: ReferencingFile[] = [];
		for (const file of found) {
			total += file.lines.length;
			if (left <= 0) continue;
			const lines = file.lines.slice(0, left);
			left -= lines.length;
			kept.push({ ...file, lines });
		}
		if (kept.length > 0) groups.push({ group, files: kept });
		fileCount += kept.length;
	}
	return { groups, lines: Math.min(total, most), files: fileCount, cut: total > most };
}

/** What a list of references stopped at, when it did: the count of lines, or the time. */
export type ReferencesStopped = 'lines' | 'time';

/** The heading of a group of references. */
export function referenceGroupWords(group: ReferenceGroup): string {
	switch (group) {
		case 'changed':
			return 'In the lines this Delve changes';
		case 'diff':
			return 'Elsewhere in the files this Delve changes';
		case 'repository':
			return 'In the rest of the repository';
	}
}

/**
 * What the list says of files whose code is not read yet, as Declarations
 * changed says it: that it asks again, or, once it has stopped asking, how
 * to try again.
 */
export function notReadYetWords(files: number, askingAgain: boolean): string {
	return `diff delver has not read the code of ${countOf(files, 'file', 'files')} yet${
		askingAgain ? '; it asks again in a moment.' : '. Find references again to try again.'
	}`;
}

/** What the list says of the references found, and where it stopped, as the repository search does. */
export function describeReferences(found: {
	readonly lines: number;
	readonly files: number;
	readonly stopped: ReferencesStopped | undefined;
}): string {
	const inFiles = countOf(found.files, 'file', 'files');
	const lines = countOf(found.lines, 'line', 'lines');
	switch (found.stopped) {
		case undefined:
			return found.lines === 0 ? 'No uses found.' : `Used on ${lines} in ${inFiles}.`;
		case 'lines':
			return `Showing the first ${lines}, nearest first, in ${inFiles}.`;
		case 'time':
			if (found.lines === 0) {
				return `Stopped after ${String(SEARCH_TIME_LIMIT_SECONDS)} seconds with no uses found yet. Try again.`;
			}
			return `Stopped after ${String(SEARCH_TIME_LIMIT_SECONDS)} seconds: showing the ${lines} found by then, nearest first, in ${inFiles}.`;
	}
}
