/**
 * Which languages have a pack (DESIGN 8.7): a grammar with a tag query, whose
 * files' declarations, references and imports diff delver finds. A file in a
 * language with no pack behaves as every file does without codebase
 * exploration: it has no Declarations changed. The packs themselves are in
 * the daemon (`src/lib/server/code/packs/`).
 */
import type { DiffFile } from '../diff/diff.ts';
import { languageOf, type Language } from '../highlight/language.ts';
import { grammarOf, type GrammarName } from './grammars.ts';

/** The grammars that have a pack. */
export const PACK_GRAMMARS: ReadonlySet<GrammarName> = new Set<GrammarName>([
	'java',
	'javascript',
	'kotlin',
	'python',
	'rust',
	'tsx',
	'typescript'
]);

/** Whether files in `language` have a pack. */
export function hasPack(language: Language): boolean {
	const grammar = grammarOf(language);
	return grammar !== undefined && PACK_GRAMMARS.has(grammar.name);
}

/**
 * Whether a grammar's files say which package they are in, as Java's and
 * Kotlin's do. An import from a package none of the repository's files is
 * in is then from elsewhere, whatever folders the repository has. In the
 * others an import names a module by where it is, so one whose first part
 * names a folder at the repository's top is its own (`whyNoDefinition`).
 */
export function declaresPackages(grammar: GrammarName): boolean {
	switch (grammar) {
		case 'java':
		case 'kotlin':
			return true;
		case 'javascript':
		case 'python':
		case 'rust':
		case 'tsx':
		case 'typescript':
			return false;
	}
}

/**
 * Whether a changed file may have Declarations changed: text with change
 * lines, with a side in a language with a pack.
 */
export function mayDeclare(file: DiffFile): boolean {
	if (file.file.content.kind !== 'text' || !file.hasLines) return false;
	return [file.file.old, file.file.new].some((side) => {
		const language = side === undefined ? undefined : languageOf(side.path);
		return language !== undefined && hasPack(language);
	});
}

/**
 * The name a person knows a grammar's language by, for saying which
 * languages of a repository diff delver does not read yet (DESIGN 8.7).
 */
export function grammarLanguageName(grammar: GrammarName): string {
	switch (grammar) {
		case 'java':
			return 'Java';
		case 'javascript':
			return 'JavaScript';
		case 'kotlin':
			return 'Kotlin';
		case 'python':
			return 'Python';
		case 'rust':
			return 'Rust';
		case 'tsx':
		case 'typescript':
			return 'TypeScript';
	}
}
