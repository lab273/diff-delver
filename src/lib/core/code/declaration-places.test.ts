/**
 * Where Declarations changed lists each row (`declaration-places.ts`): in
 * every group of the view that holds one of its changed lines, going to its
 * first one there, with the other groups named; never in Ignored.
 */
import { textColumnOf } from './text-column.tiny.ts';
import { NO_LEAD } from './line-lead.tiny.ts';
import { describe, expect, it } from 'vitest';
import { syntheticDiff } from '../../../../tests/support/synthetic-diff.ts';
import { assign, type AssignRequest } from '../diff/assign.ts';
import { groupKeyId } from '../diff/slices.ts';
import { initialState } from '../diff/state.ts';
import { lineNumberOf } from '../line-number.tiny.ts';
import { RangeSet } from '../range-set.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { parseCodeHeader } from './code-header.tiny.ts';
import { parseCodeName } from './code-name.tiny.ts';
import { placeDeclarations, type PartDeclarations } from './declaration-places.ts';
import type { DeclarationRow, DiffDeclarations } from './declarations.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

// Cart.kt: +1..+6 added and -1..-2 removed, in one hunk.
const diff = syntheticDiff([
	{
		path: 'Cart.kt',
		change: 'modified',
		hunks: [{ gap: 0, lines: ['-', '-', '+', '+', '+', '+', '+', '+'] }]
	}
]);

function row(name: string, touched: { old?: RangeSet; new?: RangeSet }): DeclarationRow {
	const parsedName = parseCodeName(name);
	const header = parseCodeHeader(`fun ${name}()`);
	if (!parsedName.ok || !header.ok) throw new Error(name);
	return {
		kind: 'function',
		name: parsedName.value,
		header: header.value,
		state: { kind: 'changed' },
		containers: [],
		headerAt: [{ line: lineNumberOf(1), column: textColumnOf(0) }],
		headerLead: NO_LEAD,
		before: undefined,
		side: 'new',
		first: lineNumberOf(1),
		last: lineNumberOf(6),
		touched: {
			old: touched.old ?? RangeSet.fromNumbers([]),
			new: touched.new ?? RangeSet.fromNumbers([])
		}
	};
}

const declarations: DiffDeclarations = new Map([
	[
		path('Cart.kt'),
		[
			row('split', { old: RangeSet.fromNumbers([1]), new: RangeSet.fromNumbers([2, 5]) }),
			row('ignored', { new: RangeSet.fromNumbers([6]) })
		]
	]
]);

/** Each part's rows as `group: name at side line, also others`. */
function said(parts: readonly PartDeclarations[]): readonly string[] {
	return parts.flatMap((part) =>
		part.rows.map(({ row: r, at, others }) => {
			const also = others.map((g) => groupKeyId(g)).join(' ');
			return `${groupKeyId(part.group)}: ${r.name} at ${at.side} ${String(at.line)}${also === '' ? '' : `, also ${also}`}`;
		})
	);
}

describe('placing declarations changed', () => {
	it('lists a row in each group with its changed lines, added lines first, and never in Ignored', () => {
		const requests: readonly AssignRequest[] = [
			{ file: 'Cart.kt', lines: '+1..+2', section: 'one' },
			{ file: 'Cart.kt', lines: '+3..+5,-1..-2', section: 'two' },
			{ file: 'Cart.kt', lines: '+6', section: 'ignored', reason: 'generated' }
		];
		const state = assign(diff, initialState(diff), requests).state;
		expect(said(placeDeclarations(declarations, diff, state, 'sections'))).toMatchInlineSnapshot(`
			[
			  "section:one: split at new 2, also section:two",
			  "section:two: split at new 5, also section:one",
			]
		`);
	});

	it('lists every row once in a file no one has sorted', () => {
		const state = initialState(diff);
		expect(said(placeDeclarations(declarations, diff, state, 'sections'))).toMatchInlineSnapshot(`
			[
			  "uncategorised: split at new 2",
			  "uncategorised: ignored at new 6",
			]
		`);
	});
});

describe('the order of a group’s rows', () => {
	it('places each row at its first change in the group among its file’s lines, a removed line before the added ones', () => {
		// The hunk shows -1, -2, then +1..+6: places 0 to 7.
		const requests: readonly AssignRequest[] = [
			{ file: 'Cart.kt', lines: '+1..+6,-1..-2', section: 'one' }
		];
		const state = assign(diff, initialState(diff), requests).state;
		const orders = placeDeclarations(declarations, diff, state, 'sections').flatMap((part) =>
			part.rows.map(({ row: r, order }) => `${r.name} ${String(order)}`)
		);
		// `split` goes to its added line +2, but is read first at its removed line -1.
		expect(orders).toEqual(['split 0', 'ignored 7']);
	});

	/** Each listing as `group: name order`. */
	function orders(parts: readonly PartDeclarations[]): readonly string[] {
		return parts.flatMap((part) =>
			part.rows.map(({ row: r, order }) => `${groupKeyId(part.group)}: ${r.name} ${String(order)}`)
		);
	}

	it('gives a row split between two groups its own place in each, where its first change in that group is', () => {
		// The hunk shows -1, -2, then +1..+6: places 0 to 7.
		const requests: readonly AssignRequest[] = [
			{ file: 'Cart.kt', lines: '+1..+2', section: 'one' },
			{ file: 'Cart.kt', lines: '+3..+6,-1..-2', section: 'two' }
		];
		const state = assign(diff, initialState(diff), requests).state;
		// In one, `split` is first read at +2; in two, at its removed line -1.
		expect(orders(placeDeclarations(declarations, diff, state, 'sections'))).toEqual([
			'section:one: split 3',
			'section:two: split 0',
			'section:two: ignored 7'
		]);
	});

	it('places a row of a section and its tests once with them together, and in each group with the tests apart', () => {
		const requests: readonly AssignRequest[] = [
			{ file: 'Cart.kt', lines: '+1..+2', section: 'one', role: 'code' },
			{ file: 'Cart.kt', lines: '+3..+6,-1..-2', section: 'one', role: 'test' }
		];
		const state = assign(diff, initialState(diff), requests).state;
		expect(orders(placeDeclarations(declarations, diff, state, 'sections'))).toEqual([
			'section:one: split 0',
			'section:one: ignored 7'
		]);
		expect(orders(placeDeclarations(declarations, diff, state, 'tests-separate'))).toEqual([
			'section:one: split 3',
			'tests:one: split 0',
			'tests:one: ignored 7'
		]);
	});
});
