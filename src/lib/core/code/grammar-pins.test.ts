/** Which grammar pins moved, and how the weekly update says so. */
import { describe, expect, it } from 'vitest';
import { parseCommitId, type CommitId } from '../commit-id.tiny.ts';
import { describeMoves, GRAMMAR_PACKAGES, pinsMoved, type GrammarPins } from './grammar-pins.ts';
import { BUNDLED_GRAMMARS, RUNTIME_PACKAGE } from './grammars.ts';

function commit(value: string): CommitId {
	const parsed = parseCommitId(value.padEnd(40, '0'));
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

const BEFORE: GrammarPins = {
	kotlin: commit('aaaa'),
	cli: '0.27.2',
	packages: new Map([
		['tree-sitter-java', '0.23.5'],
		['web-tree-sitter', '0.27.2']
	])
};

describe('the pins that moved', () => {
	it('are none when nothing moved', () => {
		expect(pinsMoved(BEFORE, BEFORE)).toEqual([]);
		expect(describeMoves([])).toBe('No grammar pin moved.');
	});

	it("are Kotlin's commit, the CLI and each package that moved, in that order, with where to read Kotlin's changes", () => {
		const after: GrammarPins = {
			kotlin: commit('bbbb'),
			cli: '0.28.0',
			packages: new Map([
				['web-tree-sitter', '0.28.0'],
				['tree-sitter-java', '0.23.5'],
				['tree-sitter-go', '0.25.0']
			])
		};
		const moves = pinsMoved(BEFORE, after);
		expect(moves.map((move) => move.what)).toEqual([
			"Kotlin's grammar",
			'the tree-sitter CLI',
			'tree-sitter-go',
			'web-tree-sitter'
		]);
		expect(describeMoves(moves)).toBe(
			[
				`- Kotlin's grammar: aaaa00000000 → bbbb00000000 ([changes](https://github.com/fwcd/tree-sitter-kotlin/compare/${commit('aaaa')}...${commit('bbbb')}))`,
				'- the tree-sitter CLI: 0.27.2 → 0.28.0',
				'- tree-sitter-go: none → 0.25.0',
				'- web-tree-sitter: 0.27.2 → 0.28.0'
			].join('\n')
		);
	});

	it('cover every grammar package and the runtime', () => {
		const packages = BUNDLED_GRAMMARS.flatMap(({ source }) =>
			source.kind === 'package' ? [source.name] : []
		);
		expect(new Set(GRAMMAR_PACKAGES)).toEqual(new Set([...packages, RUNTIME_PACKAGE]));
	});
});
