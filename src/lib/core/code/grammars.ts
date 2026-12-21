/**
 * Tree-sitter files used by the two daemon workers. Only GRAMMARS have
 * declaration packs. The other parsers supply syntax colours alone.
 * BUNDLED_GRAMMARS drives the build, release notices and weekly pin check.
 * Kotlin is built from a pinned commit for Kotlin 2.x support. The other
 * files come from pinned npm packages, with no native build at install time.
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

export interface GrammarFile {
	readonly name: string;
	/** The file's name, the same in its package, in the repository and beside the worker. */
	readonly file: string;
	readonly source: GrammarSource;
}

export interface Grammar extends GrammarFile {
	readonly name: GrammarName;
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

/** Highlight-only parsers have no declaration pack. JSONC uses the JSON parser's comments. */
const COLOUR_PARSERS = {
	shellscript: 'bash',
	c: 'c',
	cpp: 'cpp',
	csharp: 'csharp',
	css: 'css',
	diff: 'diff',
	docker: 'dockerfile',
	graphql: 'graphql',
	html: 'html',
	ini: 'ini',
	json: 'json',
	lua: 'lua',
	make: 'make',
	markdown: 'markdown',
	markdown_inline: 'markdown_inline',
	php: 'php',
	proto: 'protobuf',
	ruby: 'ruby',
	scss: 'scss',
	sql: 'sql',
	svelte: 'svelte',
	swift: 'swift',
	toml: 'toml',
	vue: 'vue',
	xml: 'xml',
	yaml: 'yaml',
	jsonc: 'json'
} as const;

export const HIGHLIGHT_GRAMMARS: readonly GrammarFile[] = [
	...new Set(Object.values(COLOUR_PARSERS))
].map((name) => ({
	name,
	file: 'tree-sitter-' + name + '.wasm',
	source: { kind: 'package', name: '@lumis-sh/wasm-' + name }
}));

export const BUNDLED_GRAMMARS = [...GRAMMARS, ...HIGHLIGHT_GRAMMARS];

export type HighlightLanguage = Language | 'markdown_inline';
export function highlightingGrammar(language: HighlightLanguage): GrammarFile {
	const pack = language === 'markdown_inline' ? undefined : grammarOf(language);
	if (pack) return pack;
	const parsers: Partial<Record<HighlightLanguage, string>> = COLOUR_PARSERS;
	const grammar = HIGHLIGHT_GRAMMARS.find((g) => g.name === parsers[language]);
	if (!grammar) throw new Error('Missing highlighting grammar for ' + language);
	return grammar;
}
