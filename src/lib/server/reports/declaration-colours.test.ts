/**
 * The colours of Declarations changed, kept by snapshot and file: a file
 * whose sides were coloured is kept, and one whose colourer failed, by
 * throwing, gives plain rows, rejects nothing and is not kept, so it is
 * coloured again when next asked for. The colourer is a stand-in passed in.
 */
import { textColumnOf } from '#lib/core/code/text-column.tiny.ts';
import { NO_LEAD } from '#lib/core/code/line-lead.tiny.ts';
import { describe, expect, it } from 'vitest';
import { parseCodeHeader } from '#lib/core/code/code-header.tiny.ts';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import type { DeclarationRow } from '#lib/core/code/declarations.ts';
import { characterCount } from '#lib/core/character-count.tiny.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { RangeSet } from '#lib/core/range-set.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { DeclarationColours, type SideColourer } from './declaration-colours.ts';

const path = value(parseRepoPath('src/Cart.kt'));
const row: DeclarationRow = {
	kind: 'function',
	name: value(parseCodeName('total')),
	header: value(parseCodeHeader('fun total(): Int')),
	state: { kind: 'changed' },
	containers: [],
	headerAt: [{ line: lineNumberOf(1), column: textColumnOf(0) }],
	headerLead: NO_LEAD,
	before: undefined,
	side: 'new',
	first: lineNumberOf(1),
	last: lineNumberOf(1),
	touched: { old: RangeSet.empty, new: RangeSet.empty }
};
const found = {
	rows: new Map([[path, [row]]]),
	tags: new Map([[path, { old: undefined, new: undefined }]])
};
const sides = () => ({ old: path, new: path });

describe('the colours of Declarations changed', () => {
	it('keep a file whose sides were coloured', async () => {
		let asked = 0;
		const colourer: SideColourer<string> = () => {
			asked += 1;
			return Promise.resolve(() => [
				{ start: characterCount(0), length: characterCount(3), kind: 'keyword' as const }
			]);
		};
		const colours = new DeclarationColours<string>((snapshot) => snapshot, colourer);
		const first = await colours.of('one', sides, found);
		expect(first[0]?.rows[0]?.header).toEqual([{ start: 0, length: 3, kind: 'keyword' }]);
		expect(await colours.of('one', sides, found)).toEqual(first);
		expect(asked).toBe(2);
	});

	it('give plain rows where a colourer throws, and colour them again when next asked for', async () => {
		let asked = 0;
		const colourer: SideColourer<string> = () => {
			asked += 1;
			return Promise.reject(new Error('the store could not be read'));
		};
		const colours = new DeclarationColours<string>((snapshot) => snapshot, colourer);
		const plain = [{ path, rows: [{ number: 0, header: [], old: [], containers: [] }] }];
		expect(await colours.of('one', sides, found)).toEqual(plain);
		// Its file was dropped once it failed, so asking again colours it again.
		expect(await colours.of('one', sides, found)).toEqual(plain);
		expect(asked).toBe(4);
	});

	it('colour a header in the base from its lines there, when it is in the same file', async () => {
		const asked: string[] = [];
		const colourer: SideColourer<string> = (_snapshot, side) =>
			Promise.resolve((header, first, last) => {
				asked.push(`${side} ${header} ${String(first)}-${String(last)}`);
				return [{ start: characterCount(0), length: characterCount(3), kind: 'keyword' as const }];
			});
		const before = (from: string) => ({
			path: value(parseRepoPath(from)),
			header: value(parseCodeHeader('fun clear(): Int')),
			headerAt: [
				{ line: lineNumberOf(7), column: textColumnOf(4) },
				{ line: lineNumberOf(8), column: textColumnOf(0) }
			],
			headerLead: NO_LEAD
		});
		const renamed: DeclarationRow = {
			...row,
			state: { kind: 'renamed', from: value(parseCodeName('clear')) },
			before: before('src/Cart.kt')
		};
		const elsewhere: DeclarationRow = { ...renamed, before: before('src/Other.kt') };
		const colours = new DeclarationColours<string>((snapshot) => snapshot, colourer);
		const files = await colours.of('one', sides, {
			rows: new Map([[path, [renamed, elsewhere]]]),
			tags: found.tags
		});
		expect(files[0]?.rows.map((each) => each.old.length)).toEqual([1, 0]);
		expect(asked).toContain('old fun clear(): Int 7-8');
	});
});
