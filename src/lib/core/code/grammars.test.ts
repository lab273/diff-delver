/** Which grammar a file in each language is read with, and that each grammar is named once. */
import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '../highlight/language.ts';
import { GRAMMAR_NAMES, GRAMMARS, grammarOf } from './grammars.ts';

describe('the grammars', () => {
	it('read the languages of the first packs, JSX with JavaScript, and no other', () => {
		const read = Object.fromEntries(
			LANGUAGES.flatMap((language) => {
				const grammar = grammarOf(language);
				return grammar === undefined ? [] : [[language, grammar.name]];
			})
		);
		expect(read).toEqual({
			java: 'java',
			javascript: 'javascript',
			jsx: 'javascript',
			kotlin: 'kotlin',
			python: 'python',
			rust: 'rust',
			tsx: 'tsx',
			typescript: 'typescript'
		});
		expect(grammarOf('go')).toBeUndefined();
		expect(grammarOf('markdown')).toBeUndefined();
	});

	it('are each named once, with a file of their own, and only Kotlin is built', () => {
		expect(GRAMMARS.map((grammar) => grammar.name)).toEqual([...GRAMMAR_NAMES]);
		expect(new Set(GRAMMARS.map((grammar) => grammar.file)).size).toBe(GRAMMARS.length);
		for (const grammar of GRAMMARS) expect(grammar.file).toBe(`tree-sitter-${grammar.name}.wasm`);
		expect(
			GRAMMARS.filter((grammar) => grammar.source.kind === 'built').map((g) => g.name)
		).toEqual(['kotlin']);
	});
});
