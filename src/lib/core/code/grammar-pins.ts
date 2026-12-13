/**
 * The pins the weekly grammar update moves (`pnpm grammars:update`,
 * docs/DEVELOPING.md): the commit Kotlin's grammar is built from, the
 * tree-sitter CLI that builds it, and the version of each npm package a
 * grammar or the runtime comes from. Which moved, and how the update says so,
 * on the console and in its pull request, are decided here.
 *
 * The CLI and the runtime, `web-tree-sitter`, move together, to the same
 * release: a grammar the CLI builds must load in the runtime, and they are
 * released together.
 */
import type { CommitId } from '../commit-id.tiny.ts';
import { RUNTIME_PACKAGE } from './grammars.ts';

/** The npm packages the update moves to their newest version: every grammar's, and the runtime. */
export const GRAMMAR_PACKAGES: readonly string[] = [
	'tree-sitter-go',
	'tree-sitter-java',
	'tree-sitter-javascript',
	'tree-sitter-python',
	'tree-sitter-rust',
	'tree-sitter-typescript',
	RUNTIME_PACKAGE
];

export interface GrammarPins {
	/** The commit Kotlin's grammar is built from. */
	readonly kotlin: CommitId;
	/** The tree-sitter CLI's release. */
	readonly cli: string;
	/** Each of `GRAMMAR_PACKAGES` with its pinned version. */
	readonly packages: ReadonlyMap<string, string>;
}

/** One pin that moved. */
export interface PinMove {
	/** What it pins, in words: `Kotlin's grammar`, `the tree-sitter CLI`, a package's name. */
	readonly what: string;
	readonly from: string;
	readonly to: string;
	/** Where to read what changed between the two, when there is such a place. */
	readonly changes?: string;
}

/** Kotlin's grammar's repository, for the address of what changed between two commits. */
const KOTLIN_REPOSITORY = 'https://github.com/fwcd/tree-sitter-kotlin';

/** Every pin that differs between `before` and `after`, Kotlin first, then the CLI, then packages by name. */
export function pinsMoved(before: GrammarPins, after: GrammarPins): readonly PinMove[] {
	const moves: PinMove[] = [];
	if (before.kotlin !== after.kotlin) {
		moves.push({
			what: "Kotlin's grammar",
			from: before.kotlin.slice(0, 12),
			to: after.kotlin.slice(0, 12),
			changes: `${KOTLIN_REPOSITORY}/compare/${before.kotlin}...${after.kotlin}`
		});
	}
	if (before.cli !== after.cli) {
		moves.push({ what: 'the tree-sitter CLI', from: before.cli, to: after.cli });
	}
	const names = [...new Set([...before.packages.keys(), ...after.packages.keys()])].sort();
	for (const name of names) {
		const from = before.packages.get(name) ?? 'none';
		const to = after.packages.get(name) ?? 'none';
		if (from !== to) moves.push({ what: name, from, to });
	}
	return moves;
}

/** The moves as Markdown lines, one each, for the console and the pull request. */
export function describeMoves(moves: readonly PinMove[]): string {
	if (moves.length === 0) return 'No grammar pin moved.';
	return moves
		.map((move) => {
			const line = `- ${move.what}: ${move.from} → ${move.to}`;
			return move.changes === undefined ? line : `${line} ([changes](${move.changes}))`;
		})
		.join('\n');
}
