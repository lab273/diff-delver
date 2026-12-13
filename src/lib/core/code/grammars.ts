/**
 * The tree-sitter grammars diff delver reads code with (DESIGN 8.7), one for
 * each language of the first packs, and which language a file in each of
 * `LANGUAGES` (`highlight/language.ts`) is read in. A file in a language with
 * no grammar here is not read.
 *
 * Each grammar is a `.wasm` file. Most come from the grammar's own npm
 * package, pinned in package.json's devDependencies; Kotlin's is built by
 * diff delver from a pinned commit of the grammar's repository, since no
 * released Kotlin grammar parses Kotlin 2.x, and is committed with a record of
 * how it was made (`grammar-record.ts`, `pnpm grammars:build`). The command's
 * build puts every one beside the code worker, in `GRAMMARS_FOLDER`
 * (`scripts/code-grammars.ts`).
 *
 * To add a grammar, add it here, and its package to devDependencies, with
 * `allowBuilds` false for it in pnpm-workspace.yaml so that installing it
 * builds nothing; then its package to `GRAMMAR_PACKAGES` (`grammar-pins.ts`),
 * so the weekly update moves it.
 */
import type { Language } from '../highlight/language.ts';

/** The name of each grammar, the word its file is named after. */
export const GRAMMAR_NAMES = [
	'go',
	'java',
	'javascript',
	'kotlin',
	'python',
	'rust',
	'tsx',
	'typescript'
] as const;
export type GrammarName = (typeof GRAMMAR_NAMES)[number];

/** Where a grammar's file comes from: an npm package, or built by diff delver and committed. */
export type GrammarSource =
	{ readonly kind: 'package'; readonly name: string } | { readonly kind: 'built' };

export interface Grammar {
	readonly name: GrammarName;
	/** The file's name, the same in its package, in the repository and beside the worker. */
	readonly file: string;
	readonly source: GrammarSource;
}

/** The folder beside the code worker, in the build, that holds the grammars. */
export const GRAMMARS_FOLDER = 'grammars';

/** The tree-sitter runtime's own WebAssembly, which the build puts beside the code worker. */
export const RUNTIME_PACKAGE = 'web-tree-sitter';
export const RUNTIME_FILE = 'web-tree-sitter.wasm';

function fromPackage(name: GrammarName, packageName: string): Grammar {
	return {
		name,
		file: `tree-sitter-${name}.wasm`,
		source: { kind: 'package', name: packageName }
	};
}

/** Every grammar, by name. */
export const GRAMMARS: readonly Grammar[] = [
	fromPackage('go', 'tree-sitter-go'),
	fromPackage('java', 'tree-sitter-java'),
	fromPackage('javascript', 'tree-sitter-javascript'),
	{ name: 'kotlin', file: 'tree-sitter-kotlin.wasm', source: { kind: 'built' } },
	fromPackage('python', 'tree-sitter-python'),
	fromPackage('rust', 'tree-sitter-rust'),
	fromPackage('tsx', 'tree-sitter-typescript'),
	fromPackage('typescript', 'tree-sitter-typescript')
];

/** The grammar a file of each language is read with; a language not here has none. */
const BY_LANGUAGE: Partial<Readonly<Record<Language, GrammarName>>> = {
	go: 'go',
	java: 'java',
	javascript: 'javascript',
	// JavaScript's grammar reads JSX as well.
	jsx: 'javascript',
	kotlin: 'kotlin',
	python: 'python',
	rust: 'rust',
	tsx: 'tsx',
	typescript: 'typescript'
};

/** The grammar a file in `language` is read with, or undefined when it has none. */
export function grammarOf(language: Language): Grammar | undefined {
	const name = BY_LANGUAGE[language];
	return name === undefined ? undefined : GRAMMARS.find((grammar) => grammar.name === name);
}
