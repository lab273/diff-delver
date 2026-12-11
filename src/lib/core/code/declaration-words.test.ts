/**
 * The words of Declarations changed (`declaration-words.ts`): each state as a
 * word, a header on one line and with its parameters shortened, and the
 * lines get_diff starts a file with.
 */
import { describe, expect, it } from 'vitest';
import { lineNumberOf } from '../line-number.tiny.ts';
import { RangeSet } from '../range-set.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { parseCodeHeader } from './code-header.tiny.ts';
import { parseCodeName } from './code-name.tiny.ts';
import {
	agentDeclarationsMissing,
	agentDeclarationLines,
	MOST_AGENT_ROWS,
	oneLine,
	shortParameters,
	stateWords
} from './declaration-words.ts';
import type { DeclarationRow, DeclarationState } from './declarations.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function named<T>(parsed: { ok: true; value: T } | { ok: false }): T {
	if (!parsed.ok) throw new Error('not parsed');
	return parsed.value;
}

const writePath = (p: RepoPath): string => `"${p}"`;

describe('the words of declarations changed', () => {
	it('says every state in words', () => {
		const states: readonly DeclarationState[] = [
			{ kind: 'added' },
			{ kind: 'removed' },
			{ kind: 'changed' },
			{ kind: 'signature changed', old: named(parseCodeHeader('fun a()')) },
			{ kind: 'renamed', from: named(parseCodeName('clear')) },
			{ kind: 'moved', from: { kind: 'file', path: path('a/Money.kt') } },
			{ kind: 'moved', from: { kind: 'container', name: named(parseCodeName('Receipt')) } },
			{ kind: 'moved', from: { kind: 'top' } }
		];
		expect(states.map((s) => stateWords(s, writePath))).toEqual([
			'Added',
			'Removed',
			'Changed',
			'Signature changed',
			'Renamed from clear',
			'Moved from "a/Money.kt"',
			'Moved from Receipt',
			'Moved from the top level'
		]);
	});

	it('puts a header on one line, and shortens its parameters, not those of its annotations', () => {
		const header = '@Deprecated("old")\nfun total(\n    discount: Discount? = null,\n): Money';
		expect(oneLine(header)).toBe(
			'@Deprecated("old") fun total( discount: Discount? = null, ): Money'
		);
		expect(shortParameters(header, 'total')).toBe('@Deprecated("old") fun total(…): Money');
		expect(shortParameters('fun clear()', 'clear')).toBe('fun clear()');
		expect(shortParameters('val total: Money', 'total')).toBe('val total: Money');
	});

	it('gives the agent one line a row, with what holds it, the old header and the lines', () => {
		const row: DeclarationRow = {
			kind: 'function',
			name: named(parseCodeName('total')),
			header: named(parseCodeHeader('fun total(discount: Discount)')),
			state: { kind: 'signature changed', old: named(parseCodeHeader('fun total()')) },
			containers: [
				{
					kind: 'class',
					name: named(parseCodeName('Cart')),
					header: named(parseCodeHeader('class Cart'))
				}
			],
			side: 'new',
			first: lineNumberOf(4),
			last: lineNumberOf(7),
			touched: { old: RangeSet.fromNumbers([4]), new: RangeSet.fromNumbers([4, 5, 6]) }
		};
		expect(agentDeclarationLines([row], writePath)).toEqual([
			'Declarations changed (found by diff delver from the code; not every change is a declaration):',
			'- Signature changed: fun total(discount: Discount), in class Cart; was: fun total() (+4..+6,-4)'
		]);
		expect(agentDeclarationLines([], writePath)).toEqual([]);
	});

	it('lists at most a few dozen rows for the agent, each cut short, and counts the rest', () => {
		const long = 'x'.repeat(200);
		const rows: DeclarationRow[] = Array.from({ length: 1_000 }, (_, i) => ({
			kind: 'property',
			name: named(parseCodeName(`p${String(i)}`)),
			header: named(parseCodeHeader(`val p${String(i)}: ${long}`)),
			state: {
				kind: 'signature changed',
				old: named(parseCodeHeader(`val p${String(i)}: ${long}`))
			},
			containers: Array.from({ length: 20 }, () => ({
				kind: 'object' as const,
				name: named(parseCodeName(long)),
				header: named(parseCodeHeader(`object ${long}`))
			})),
			side: 'new',
			first: lineNumberOf(i + 1),
			last: lineNumberOf(i + 1),
			touched: { old: RangeSet.fromNumbers([i + 1]), new: RangeSet.fromNumbers([i + 1]) }
		}));
		const lines = agentDeclarationLines(rows, writePath);
		expect(lines).toHaveLength(1 + MOST_AGENT_ROWS + 1);
		expect(lines.at(-1)).toBe(
			`- and ${String(1_000 - MOST_AGENT_ROWS)} more, not listed here: the diff below shows their lines.`
		);
		expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(500);
	});

	it("tells the agent when a file's declarations are not read yet, or cannot be", () => {
		expect(agentDeclarationsMissing('not read yet')).toEqual([
			'Declarations changed: not read yet; call get_diff again in a moment to have them.'
		]);
		expect(agentDeclarationsMissing('unreadable')).toEqual([
			"Declarations changed: none listed, since diff delver could not read this file's code."
		]);
	});
});
