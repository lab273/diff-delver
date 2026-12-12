/**
 * The words of going to a definition (DESIGN 8.7), the same wherever the
 * page draws them: how near a definition is, what kind of thing it is, how
 * far the index of the repository has got, and what can be told of a name
 * with no definition.
 */
import type { Nearness } from './lookup.ts';
import type { DefinitionKind } from './tags.ts';

/** How near a definition is to where its name was chosen. */
export function nearnessWords(nearness: Nearness): string {
	switch (nearness) {
		case 'local':
			return 'Local to this code';
		case 'file':
			return 'In the same file';
		case 'imported':
			return 'Imported by the file';
		case 'package':
			return 'In the same package';
		case 'folder':
			return 'In the same folder';
		case 'repository':
			return 'Elsewhere in the repository';
	}
}

/** What kind of thing a definition is, as a sentence names it. */
export function kindWords(kind: DefinitionKind, nearness: Nearness): string {
	return nearness === 'local' && kind === 'property' ? 'local value' : kind;
}

/** The side a definition was looked up on, or is shown from. */
export function sideWords(side: 'old' | 'new'): string {
	return side === 'old' ? 'Before the changes' : 'After the changes';
}

/** Where the index of the repository is, when the answer did not come from all of it. */
export type IndexWordsState =
	| { readonly kind: 'ready' }
	| { readonly kind: 'building'; readonly read: number; readonly files: number }
	| { readonly kind: 'too large'; readonly files: number }
	| { readonly kind: 'failed' };

/** What the page says of the index, or nothing once it is ready. */
export function indexWords(state: IndexWordsState): string | undefined {
	switch (state.kind) {
		case 'ready':
			return undefined;
		case 'building':
			return `Reading the repository’s code: ${String(state.read)} of ${String(state.files)} files so far. Until it is done, only the files this Delve changes are looked in.`;
		case 'too large':
			return `This repository has more files than diff delver indexes, so only the files this Delve changes are looked in. Declarations changed, going to definitions within those files, and Search still work.`;
		case 'failed':
			return 'diff delver could not list this version’s files, so only the files this Delve changes are looked in.';
	}
}

/** What can be told of a name with no definition, each a sentence. */
export function noDefinitionWords(none: {
	readonly library: string | null;
	readonly notRead: number;
	readonly otherLanguages: readonly string[];
}): readonly string[] {
	const said: string[] = [];
	if (none.library !== null) said.push(`It is imported from a library: ${none.library}.`);
	if (none.notRead > 0)
		said.push(
			none.notRead === 1
				? 'One file was not read, as generated or too large: it may be there.'
				: `${String(none.notRead)} files were not read, as generated or too large: it may be in one of them.`
		);
	if (none.otherLanguages.length > 0)
		said.push(
			`diff delver does not read ${listed(none.otherLanguages)} yet: it may be defined there.`
		);
	return said;
}

/** Words listed as a sentence does: "a", "a and b", "a, b and c". */
function listed(words: readonly string[]): string {
	const last = words.at(-1) ?? '';
	return words.length < 2 ? last : `${words.slice(0, -1).join(', ')} and ${last}`;
}
