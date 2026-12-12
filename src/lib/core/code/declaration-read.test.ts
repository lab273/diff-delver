/**
 * What makes a row of Declarations changed the same row to read
 * (`declaration-read.ts`): what it says and where it is listed, never its lines.
 */
import { describe, expect, it } from 'vitest';
import { lineNumberOf } from '../line-number.tiny.ts';
import { RangeSet } from '../range-set.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { parseSectionId, type SectionId } from '../section-id.tiny.ts';
import { parseCodeHeader, type CodeHeader } from './code-header.tiny.ts';
import { parseCodeName } from './code-name.tiny.ts';
import { declarationReadText } from './declaration-read.ts';
import type { DeclarationRow } from './declarations.ts';
import { NO_LEAD } from './line-lead.tiny.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function section(text: string): SectionId {
	const parsed = parseSectionId(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function header(text: string): CodeHeader {
	const parsed = parseCodeHeader(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function row(over: Partial<DeclarationRow> = {}): DeclarationRow {
	const name = parseCodeName('total');
	if (!name.ok) throw new Error('total');
	return {
		kind: 'function',
		name: name.value,
		header: header('fun total(): Money'),
		state: { kind: 'changed' },
		containers: [],
		headerAt: [],
		headerLead: NO_LEAD,
		before: undefined,
		side: 'new',
		first: lineNumberOf(4),
		last: lineNumberOf(6),
		touched: { old: RangeSet.fromNumbers([]), new: RangeSet.fromNumbers([5]) },
		...over
	};
}

const discounts = { kind: 'section', section: section('discounts') } as const;
const cart = path('src/Cart.kt');

describe('the text a row of Declarations changed is read by', () => {
	it('is the same for the same row on other lines', () => {
		expect(declarationReadText(discounts, cart, row())).toBe(
			declarationReadText(discounts, cart, row({ first: lineNumberOf(9) }))
		);
	});

	it('is the same for a section and its tests shown apart', () => {
		expect(declarationReadText(discounts, cart, row())).toBe(
			declarationReadText({ kind: 'tests', section: section('discounts') }, cart, row())
		);
	});

	it('differs when the row says something else, or is listed elsewhere', () => {
		const once = declarationReadText(discounts, cart, row());
		for (const other of [
			declarationReadText(discounts, cart, row({ state: { kind: 'added' } })),
			declarationReadText(
				discounts,
				cart,
				row({ header: header('fun total(d: Discount): Money') })
			),
			declarationReadText({ kind: 'uncategorised' }, cart, row()),
			declarationReadText(discounts, path('src/Till.kt'), row())
		]) {
			expect(other).not.toBe(once);
		}
	});
});
