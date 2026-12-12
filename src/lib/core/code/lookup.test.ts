/**
 * Going to a definition by name (`lookup.ts`): a local in scope first, then
 * the same file, what the file imports, the same package or folder and the
 * rest of the repository by nearer folders; equally near, what the Delve
 * changes first; the first shown with its code only when no other is as
 * near and it is local, in the same file or imported, or alone; and what can
 * be told of a name with no definition.
 */
import { describe, expect, it } from 'vitest';
import { lineNumberOf } from '../line-number.tiny.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { parseCodeHeader } from './code-header.tiny.ts';
import { parseCodeName, type CodeName } from './code-name.tiny.ts';
import {
	folderDistance,
	localsInScope,
	rankDefinitions,
	whyNoDefinition,
	type Candidate,
	type NamePlace
} from './lookup.ts';
import type { CodeDefinition, CodeTags, DefinitionKind } from './tags.ts';
import { parseTextHash } from './text-hash.tiny.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function name(text: string): CodeName {
	const parsed = parseCodeName(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

const HASH = (() => {
	const parsed = parseTextHash('0'.repeat(32));
	if (!parsed.ok) throw new Error('hash');
	return parsed.value;
})();

function definition(
	kind: DefinitionKind,
	called: string,
	first: number,
	last = first,
	more: { parent?: number; local?: boolean; scope?: readonly [number, number] } = {}
): CodeDefinition {
	const header = parseCodeHeader(`${kind} ${called}`);
	if (!header.ok) throw new Error(called);
	return {
		kind,
		name: name(called),
		parent: more.parent,
		local: more.local ?? false,
		first: lineNumberOf(first),
		last: lineNumberOf(last),
		...(more.scope === undefined
			? {}
			: { scope: { first: lineNumberOf(more.scope[0]), last: lineNumberOf(more.scope[1]) } }),
		header: header.value,
		text: HASH,
		shape: HASH
	};
}

function tags(
	definitions: readonly CodeDefinition[],
	more: { imports?: readonly string[]; package?: string } = {}
): CodeTags {
	return {
		definitions,
		references: [],
		imports: (more.imports ?? []).map(name),
		package: more.package === undefined ? undefined : name(more.package)
	};
}

/** `total` on line 6 of a function `checkout` (lines 4 to 9) with a parameter and a local. */
const CHECKOUT: CodeTags = tags(
	[
		definition('function', 'checkout', 4, 9),
		definition('parameter', 'total', 4, 4, { parent: 0, local: true }),
		definition('property', 'total', 7, 7, { parent: 0, local: true }),
		definition('function', 'other', 11, 14),
		definition('property', 'total', 12, 12, { parent: 3, local: true }),
		definition('function', 'total', 16)
	],
	{ imports: ['shop.money.total', 'shop.util.*'], package: 'shop.checkout' }
);

function place(line: number, at = 'src/shop/checkout/Checkout.kt', with_ = CHECKOUT): NamePlace {
	return { path: path(at), tags: with_, line: lineNumberOf(line) };
}

function candidate(
	at: string,
	pack: string | undefined,
	d: CodeDefinition,
	changed = false
): Candidate {
	return {
		file: { path: path(at), package: pack === undefined ? undefined : name(pack) },
		index: 0,
		definition: d,
		changed
	};
}

/** Each candidate as its file, line and nearness. */
function described(found: ReturnType<typeof rankDefinitions>): readonly string[] {
	return found.candidates.map((c) => `${c.file.path}:${String(c.definition.first)} ${c.nearness}`);
}

describe('going to a definition by name', () => {
	it('counts the folders between two files', () => {
		expect(folderDistance(path('a/b/C.kt'), path('a/b/D.kt'))).toBe(0);
		expect(folderDistance(path('a/b/C.kt'), path('a/D.kt'))).toBe(1);
		expect(folderDistance(path('a/b/C.kt'), path('a/c/D.kt'))).toBe(2);
		expect(folderDistance(path('C.kt'), path('x/y/D.kt'))).toBe(2);
	});

	it('finds the locals in scope, parameters on any line of theirs and variables once defined', () => {
		const at = (line: number): readonly number[] =>
			localsInScope(place(line), name('total')).map((c) => c.definition.first);
		expect(at(5)).toEqual([4]);
		expect(at(8)).toEqual([4, 7]);
		expect(at(12)).toEqual([12]);
		expect(at(15)).toEqual([]);
	});

	it('takes the latest of the variables in one scope, as Python assigns a name again', () => {
		// def f():            1
		//     total = 1       2
		//     log(total)      3
		//     total = 2       4
		//     log(total)      5
		const again = tags([
			definition('function', 'f', 1, 5),
			definition('variable', 'total', 2, 2, { parent: 0, local: true }),
			definition('variable', 'total', 4, 4, { parent: 0, local: true })
		]);
		const at = (line: number): readonly number[] =>
			localsInScope(place(line, 'f.py', again), name('total')).map((c) => c.definition.first);
		expect(at(3)).toEqual([2]);
		expect(at(5)).toEqual([4]);
	});

	it('keeps a local of a lambda or a block to its own lines, so outside them the name is found by name', () => {
		// fun f() {            1
		//     xs.map { item -> 2
		//         item.price   3
		//     }                4
		//     log(item)        5
		// }                    6
		// val item = 1         7
		const lambda = tags([
			definition('function', 'f', 1, 6),
			definition('parameter', 'item', 2, 2, { parent: 0, local: true, scope: [2, 4] }),
			definition('property', 'item', 7)
		]);
		const at = (line: number): ReturnType<typeof rankDefinitions> =>
			rankDefinitions(place(line, 'F.kt', lambda), name('item'), [
				candidate('F.kt', undefined, definition('property', 'item', 7))
			]);
		expect(described(at(3))).toEqual(['F.kt:2 local', 'F.kt:7 file']);
		expect(at(3).byName).toBe(false);
		expect(described(at(5))).toEqual(['F.kt:7 file']);
		expect(at(5).byName).toBe(true);
	});

	it('ranks a local first, then the same file, the imported, the package, the folder and the rest', () => {
		const found = rankDefinitions(place(8), name('total'), [
			candidate(
				'src/shop/checkout/Checkout.kt',
				'shop.checkout',
				CHECKOUT.definitions[5] ?? definition('function', 'x', 1)
			),
			candidate('lib/far/away/Total.kt', 'far', definition('function', 'total', 3)),
			candidate('src/shop/Total.kt', 'shop', definition('function', 'total', 2)),
			candidate('src/shop/checkout/Sums.kt', 'shop.sums', definition('function', 'total', 5)),
			candidate('src/other/Prices.kt', 'shop.checkout', definition('function', 'total', 9)),
			candidate('src/money/Money.kt', 'shop.money', definition('function', 'total', 1)),
			candidate('src/money/Wild.kt', 'shop.util', definition('function', 'total', 4))
		]);
		expect(described(found)).toEqual([
			'src/shop/checkout/Checkout.kt:4 local',
			'src/shop/checkout/Checkout.kt:7 local',
			'src/shop/checkout/Checkout.kt:16 file',
			'src/money/Money.kt:1 imported',
			'src/money/Wild.kt:4 imported',
			'src/other/Prices.kt:9 package',
			'src/shop/checkout/Sums.kt:5 folder',
			'src/shop/Total.kt:2 repository',
			'lib/far/away/Total.kt:3 repository'
		]);
		// Two locals are as near as each other: the innermost is not told apart from its sibling.
		expect(found.showFirst).toBe(false);
		expect(found.byName).toBe(true);
	});

	it('shows a local, the same file or an import first when no other is as near, and says found by name but for a local', () => {
		const local = rankDefinitions(place(5), name('total'), [
			candidate('src/money/Money.kt', 'shop.money', definition('function', 'total', 1))
		]);
		expect(local.showFirst).toBe(true);
		expect(local.byName).toBe(false);

		const imported = rankDefinitions(place(15), name('total'), [
			candidate('src/money/Money.kt', 'shop.money', definition('function', 'total', 1)),
			candidate('src/shop/Total.kt', 'shop', definition('function', 'total', 2))
		]);
		expect(imported.showFirst).toBe(true);
		expect(imported.byName).toBe(true);
	});

	it('shows the list when the nearest are equally near, or no nearer than the package', () => {
		const overloads = rankDefinitions(place(15), name('apply'), [
			candidate('src/a/Percent.kt', 'shop.a', definition('function', 'apply', 3)),
			candidate('src/b/Amount.kt', 'shop.b', definition('function', 'apply', 4))
		]);
		expect(overloads.showFirst).toBe(false);
		const packaged = rankDefinitions(place(15), name('apply'), [
			candidate('src/other/Prices.kt', 'shop.checkout', definition('function', 'apply', 3)),
			candidate('lib/Far.kt', undefined, definition('function', 'apply', 3))
		]);
		expect(packaged.showFirst).toBe(false);
		const alone = rankDefinitions(place(15), name('apply'), [
			candidate('lib/Far.kt', undefined, definition('function', 'apply', 3))
		]);
		expect(alone.showFirst).toBe(true);
		expect(alone.byName).toBe(true);
	});

	it('puts what the Delve changes first among the equally near', () => {
		const found = rankDefinitions(place(15), name('apply'), [
			candidate('src/x/A.kt', undefined, definition('function', 'apply', 3)),
			candidate('src/x/B.kt', undefined, definition('function', 'apply', 3), true),
			candidate('src/y/z/C.kt', undefined, definition('function', 'apply', 3), true)
		]);
		expect(described(found)).toEqual([
			'src/x/B.kt:3 repository',
			'src/x/A.kt:3 repository',
			'src/y/z/C.kt:3 repository'
		]);
	});

	it('leaves out locals of other files and definitions of other names', () => {
		const found = rankDefinitions(place(15), name('total'), [
			candidate('src/A.kt', undefined, definition('property', 'total', 3, 3, { local: true })),
			candidate('src/B.kt', undefined, definition('function', 'totals', 3))
		]);
		expect(found.candidates).toEqual([]);
	});

	it('tells a name imported from a package no file of the repository is in', () => {
		const imported = tags([], { imports: ['kotlin.math.max', 'shop.money.Money', 'kotlin.io.*'] });
		const packages = new Set(['shop.money']);
		expect(whyNoDefinition(imported, name('max'), packages, 0, []).library).toBe('kotlin.math.max');
		expect(whyNoDefinition(imported, name('Money'), packages, 0, []).library).toBeUndefined();
		expect(whyNoDefinition(imported, name('println'), packages, 2, ['Java'])).toEqual({
			library: undefined,
			notRead: 2,
			otherLanguages: ['Java']
		});
		// Not knowing the repository's packages, it cannot tell.
		expect(whyNoDefinition(imported, name('max'), undefined, 0, []).library).toBeUndefined();
	});

	it('reads an import as Rust writes it, by its paths', () => {
		const used = tags([], { imports: ['std::fmt::Display', 'core::ops::*'] });
		const packages = new Set<string>();
		expect(whyNoDefinition(used, name('Display'), packages, 0, []).library).toBe(
			'std::fmt::Display'
		);
		expect(whyNoDefinition(used, name('fmt'), packages, 0, []).library).toBeUndefined();
	});

	it('leaves a Rust impl block out of the definitions a name finds', () => {
		const found = rankDefinitions(place(15), name('Money'), [
			candidate('src/A.rs', undefined, definition('struct', 'Money', 3)),
			candidate('src/A.rs', undefined, definition('impl', 'Money', 5, 9))
		]);
		expect(found.candidates.map((c) => c.definition.kind)).toEqual(['struct']);
	});
});
