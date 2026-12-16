/**
 * Declarations changed, matched from two sides' definitions (`declarations.ts`):
 * signature changes, changes, additions and removals, renames and moves,
 * within a file and across files; overloads paired by header, then in order;
 * declarations moved into a container the diff adds; locals left out;
 * containers listed only for their own lines, or their first or last line,
 * shared with what they hold, when their own change is there; and only
 * declarations whose lines the diff changes. A property holds for any
 * definitions: a file compared with itself has no rows, whichever lines are
 * said to have changed.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { textColumnOf } from './text-column.tiny.ts';
import { NO_LEAD } from './line-lead.tiny.ts';
import { lineNumberOf } from '../line-number.tiny.ts';
import { RangeSet } from '../range-set.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { parseCodeHeader } from './code-header.tiny.ts';
import { parseCodeName } from './code-name.tiny.ts';
import {
	declarationsOf,
	newDeclarations,
	type DeclarationRow,
	type FileTags
} from './declarations.ts';
import type { CodeDefinition, CodeTags, DefinitionKind } from './tags.ts';
import { parseTextHash } from './text-hash.tiny.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

/** A hash of words, for a test: the same words, the same hash. */
function hash(text: string): CodeDefinition['text'] {
	let h = 0n;
	for (const c of text) h = (h * 131n + BigInt(c.codePointAt(0) ?? 0)) % (1n << 64n);
	const parsed = parseTextHash(h.toString(16).padStart(16, '0'));
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

interface Def {
	readonly kind?: DefinitionKind;
	readonly name: string;
	readonly lines: readonly [number, number];
	readonly header?: string;
	/** Its body's text, which with its header makes its text. */
	readonly body?: string;
	readonly parent?: number;
	readonly local?: boolean;
}

function tags(...defs: readonly Def[]): CodeTags {
	return {
		definitions: defs.map((d): CodeDefinition => {
			const name = parseCodeName(d.name);
			const headerText = d.header ?? `fun ${d.name}()`;
			const header = parseCodeHeader(headerText);
			if (!name.ok || !header.ok) throw new Error(d.name);
			const text = `${headerText}{${d.body ?? ''}}`;
			return {
				kind: d.kind ?? 'function',
				name: name.value,
				parent: d.parent,
				local: d.local ?? false,
				first: lineNumberOf(d.lines[0]),
				last: lineNumberOf(d.lines[1]),
				header: header.value,
				headerAt: headerText.split('\n').map((_, i) => ({
					line: lineNumberOf(d.lines[0] + i),
					column: textColumnOf(0)
				})),
				headerLead: NO_LEAD,
				text: hash(text.replace(/\s/g, '')),
				shape: hash(text.replaceAll(d.name, '\u0000').replace(/\s/g, ''))
			};
		}),
		references: [],
		imports: [],
		package: undefined
	};
}

function lines(...numbers: readonly (number | readonly [number, number])[]): RangeSet {
	return RangeSet.fromIntervals(
		numbers.map((n) =>
			typeof n === 'number' ? { first: n, last: n } : { first: n[0], last: n[1] }
		)
	);
}

function file(
	name: string,
	old: CodeTags | undefined,
	now: CodeTags | undefined,
	changed: { old?: RangeSet; new?: RangeSet }
): FileTags {
	return {
		path: path(name),
		oldPath: old === undefined ? undefined : path(name),
		changed: { old: changed.old ?? lines(), new: changed.new ?? lines() },
		old,
		new: now
	};
}

/** Each row as a line: its containers and name, its state and where it is. */
function said(rows: readonly DeclarationRow[] | undefined): readonly string[] {
	return (rows ?? []).map((r) => {
		const name = [...r.containers.map((c) => c.name), r.name].join('.');
		const state = ((): string => {
			switch (r.state.kind) {
				case 'signature changed':
					return `signature changed from ${r.state.old}`;
				case 'renamed':
					return `renamed from ${r.state.from}`;
				case 'moved': {
					const { from } = r.state;
					return `moved from ${from.kind === 'file' ? from.path : from.kind === 'container' ? from.name : 'the top'}`;
				}
				case 'added':
				case 'removed':
				case 'changed':
					return r.state.kind;
			}
		})();
		return `${r.kind} ${name}: ${state} (${r.side} ${String(r.first)}-${String(r.last)})`;
	});
}

describe('declarations changed in a file', () => {
	it('matches overloads across a review and ignores a change confined to the base', () => {
		const a = { name: 'sum', header: 'fun sum(n: Int)', lines: [1, 2] } as const;
		const b = { name: 'sum', header: 'fun sum(n: Double)', lines: [3, 4] } as const;
		const reviewed = tags(a, b);
		const base = tags({ ...a, header: 'fun sum(n: Long)' }, { ...b, body: 'base' });
		const now = tags({ ...b, lines: [1, 2], body: 'updated' }, { ...a, lines: [3, 4] });
		const current = file('Sum.kt', base, now, { old: lines([1, 4]), new: lines([1, 4]) });
		const rows = declarationsOf([current]).get(current.path) ?? [];
		expect(rows.map((r) => r.state.kind)).toEqual(['changed', 'signature changed']);
		expect([...newDeclarations(rows, current, reviewed)]).toEqual([0]);
	});

	it('says what each declaration whose lines changed became, and leaves the rest out', () => {
		const old = tags(
			{ kind: 'class', name: 'Cart', lines: [1, 20], header: 'class Cart' },
			{ name: 'total', lines: [2, 5], parent: 0, header: 'fun total(): Int', body: 'a' },
			{ name: 'count', lines: [6, 8], parent: 0, body: 'b' },
			{ name: 'clear', lines: [9, 11], parent: 0, body: 'c' },
			{ name: 'old', lines: [12, 14], parent: 0, body: 'gone' },
			{ name: 'kept', lines: [15, 17], parent: 0, body: 'same' }
		);
		const now = tags(
			{ kind: 'class', name: 'Cart', lines: [1, 20], header: 'class Cart' },
			{ name: 'total', lines: [2, 5], parent: 0, header: 'fun total(tax: Int): Int', body: 'a' },
			{ name: 'count', lines: [6, 8], parent: 0, body: 'b2' },
			{ name: 'clear', lines: [9, 11], parent: 0, body: 'c' },
			{ name: 'fresh', lines: [12, 14], parent: 0, body: 'new' },
			{ name: 'kept', lines: [15, 17], parent: 0, body: 'same' }
		);
		const rows = declarationsOf([
			file('Cart.kt', old, now, { old: lines(2, 7, [12, 14]), new: lines(2, 7, [12, 14]) })
		]);
		expect(said(rows.get(path('Cart.kt')))).toEqual([
			'function Cart.total: signature changed from fun total(): Int (new 2-5)',
			'function Cart.count: changed (new 6-8)',
			'function Cart.old: removed (old 12-14)',
			'function Cart.fresh: added (new 12-14)'
		]);
	});

	it('compares headers white space aside, and lists a container only for its own lines', () => {
		const old = tags(
			{ kind: 'class', name: 'Cart', lines: [1, 9], header: 'class Cart(val a: Int)' },
			{ name: 'total', lines: [3, 5], parent: 0, header: 'fun total()' }
		);
		const now = tags(
			{
				kind: 'class',
				name: 'Cart',
				lines: [1, 9],
				header: 'class  Cart( val a : Int )',
				body: 'val b = 1'
			},
			{ name: 'total', lines: [3, 5], parent: 0, header: 'fun total()', body: 'x' }
		);
		expect(
			said(
				declarationsOf([file('A.kt', old, now, { old: lines(4), new: lines(4) })]).get(path('A.kt'))
			)
		).toEqual(['function Cart.total: changed (new 3-5)']);
		expect(
			said(
				declarationsOf([file('A.kt', old, now, { old: lines(1), new: lines(1) })]).get(path('A.kt'))
			)
		).toEqual(['class Cart: changed (new 1-9)']);
	});

	it('pairs overloads by header, then in order', () => {
		const old = tags(
			{ name: 'add', lines: [1, 1], header: 'fun add(a: Int)' },
			{ name: 'add', lines: [2, 2], header: 'fun add(a: Long)' },
			{ name: 'add', lines: [3, 3], header: 'fun add(a: Short)' }
		);
		const now = tags(
			{ name: 'add', lines: [1, 1], header: 'fun add(a: Long)' },
			{ name: 'add', lines: [2, 2], header: 'fun add(a: Int)', body: 'changed' },
			{ name: 'add', lines: [3, 3], header: 'fun add(a: Byte)' }
		);
		expect(
			said(
				declarationsOf([file('A.kt', old, now, { old: lines([1, 3]), new: lines([1, 3]) })]).get(
					path('A.kt')
				)
			)
		).toEqual([
			'function add: changed (new 2-2)',
			'function add: signature changed from fun add(a: Short) (new 3-3)'
		]);
	});

	it('leaves out locals, and what an added or removed declaration holds', () => {
		const now = tags(
			{ kind: 'class', name: 'Cart', lines: [1, 9], header: 'class Cart' },
			{ name: 'total', lines: [2, 8], parent: 0 },
			{ kind: 'property', name: 'sum', lines: [3, 3], parent: 1, local: true, header: 'val sum' }
		);
		expect(
			said(declarationsOf([file('A.kt', undefined, now, { new: lines([1, 9]) })]).get(path('A.kt')))
		).toEqual(['class Cart: added (new 1-9)']);
	});

	it('finds a renamed declaration, and one moved to another container', () => {
		const old = tags(
			{ kind: 'object', name: 'A', lines: [1, 5], header: 'object A' },
			{ name: 'total', lines: [2, 3], parent: 0, body: 'add up' },
			{ kind: 'object', name: 'B', lines: [6, 9], header: 'object B' },
			{ name: 'helper', lines: [10, 11], body: 'h' }
		);
		const now = tags(
			{ kind: 'object', name: 'A', lines: [1, 5], header: 'object A' },
			{ name: 'sum', lines: [2, 3], parent: 0, body: 'add up' },
			{ kind: 'object', name: 'B', lines: [6, 9], header: 'object B' },
			{ name: 'helper', lines: [7, 8], parent: 2, body: 'h' }
		);
		expect(
			said(
				declarationsOf([
					file('A.kt', old, now, { old: lines(2, [10, 11]), new: lines(2, [7, 8]) })
				]).get(path('A.kt'))
			)
		).toEqual([
			'function A.sum: renamed from total (new 2-3)',
			'function B.helper: moved from the top (new 7-8)'
		]);
	});

	it('says where each was in the base, and where what holds it is on each side', () => {
		const old = tags(
			{ kind: 'object', name: 'A', lines: [1, 5], header: 'object A' },
			{ name: 'total', lines: [2, 3], parent: 0, header: 'fun total()', body: 'add up' },
			{ name: 'count', lines: [4, 4], parent: 0, body: 'c' },
			{ name: 'gone', lines: [6, 7], body: 'g' }
		);
		const now = tags(
			{ kind: 'object', name: 'A', lines: [3, 9], header: 'object A' },
			{ name: 'sum', lines: [4, 5], parent: 0, header: 'fun sum()', body: 'add up' },
			{ name: 'count', lines: [6, 7], parent: 0, header: 'fun count(\n  n: Int\n)', body: 'c' },
			{ name: 'added', lines: [8, 8], parent: 0, body: 'a' }
		);
		const rows =
			declarationsOf([
				file('A.kt', old, now, { old: lines([2, 4], [6, 7]), new: lines([4, 8]) })
			]).get(path('A.kt')) ?? [];
		const described = rows.map((r) => ({
			name: r.name,
			at: r.headerAt.map((place) => place.line),
			before:
				r.before === undefined
					? undefined
					: `${r.before.path} ${r.before.header} ${r.before.headerAt.map((place) => String(place.line)).join(',')}`,
			containers: r.containers.map((c) => [c.lines.old, c.lines.new, c.column])
		}));
		expect(described).toEqual([
			{ name: 'sum', at: [4], before: 'A.kt fun total() 2', containers: [[1, 3, 0]] },
			{ name: 'count', at: [6, 7, 8], before: 'A.kt fun count() 4', containers: [[1, 3, 0]] },
			{ name: 'gone', at: [6], before: undefined, containers: [] },
			{ name: 'added', at: [8], before: undefined, containers: [[1, 3, 0]] }
		]);
	});

	it('takes the words of each language, as a method moved from one of Rust’s impls to another', () => {
		const old = tags(
			{ kind: 'struct', name: 'Cart', lines: [1, 1], header: 'struct Cart' },
			{ kind: 'impl', name: 'Cart', lines: [3, 7], header: 'impl Cart' },
			{ kind: 'method', name: 'fmt', lines: [4, 6], parent: 1, header: 'fn fmt(&self)', body: 'f' }
		);
		const now = tags(
			{ kind: 'struct', name: 'Cart', lines: [1, 1], header: 'struct Cart' },
			{ kind: 'impl', name: 'Cart', lines: [3, 3], header: 'impl Cart' },
			{ kind: 'impl', name: 'Display for Cart', lines: [5, 9], header: 'impl Display for Cart' },
			{ kind: 'method', name: 'fmt', lines: [6, 8], parent: 2, header: 'fn fmt(&self)', body: 'f' }
		);
		expect(
			said(
				declarationsOf([file('cart.rs', old, now, { old: lines([3, 7]), new: lines([3, 9]) })]).get(
					path('cart.rs')
				)
			)
		).toEqual([
			'impl Display for Cart: added (new 5-9)',
			'method Display for Cart.fmt: moved from Cart (new 6-8)'
		]);
	});

	it('finds a declaration moved to another file, listed where it is now', () => {
		const from = tags({
			kind: 'class',
			name: 'Money',
			lines: [3, 9],
			header: 'class Money',
			body: 'm'
		});
		const to = tags({
			kind: 'class',
			name: 'Money',
			lines: [1, 7],
			header: 'class Money',
			body: 'm'
		});
		const rows = declarationsOf([
			file('a/Money.kt', from, undefined, { old: lines([1, 9]) }),
			file('b/Money.kt', undefined, to, { new: lines([1, 7]) })
		]);
		expect(said(rows.get(path('a/Money.kt')))).toEqual([]);
		expect(said(rows.get(path('b/Money.kt')))).toEqual([
			'class Money: moved from a/Money.kt (new 1-7)'
		]);
	});

	it('lists a container whose own change is on a line it shares with what it holds', () => {
		// `fun interface Rule { fun check(c: Cart): Boolean }` became `fun interface Rule<T> { … }`.
		const old = tags(
			{ kind: 'interface', name: 'Rule', lines: [1, 1], header: 'fun interface Rule' },
			{ name: 'check', lines: [1, 1], parent: 0, header: 'fun check(c: Cart): Boolean' }
		);
		const now = tags(
			{ kind: 'interface', name: 'Rule', lines: [1, 1], header: 'fun interface Rule<T>' },
			{ name: 'check', lines: [1, 1], parent: 0, header: 'fun check(c: Cart): Boolean' }
		);
		expect(
			said(
				declarationsOf([file('A.kt', old, now, { old: lines(1), new: lines(1) })]).get(path('A.kt'))
			)
		).toEqual(['interface Rule: signature changed from fun interface Rule (new 1-1)']);
		// `object Config { const val X = 1 }` given a body of its own on the same line.
		const before = tags(
			{ kind: 'object', name: 'Config', lines: [1, 1], header: 'object Config' },
			{ kind: 'property', name: 'X', lines: [1, 1], parent: 0, header: 'const val X' }
		);
		const after = tags(
			{ kind: 'object', name: 'Config', lines: [1, 1], header: 'object Config', body: 'init' },
			{ kind: 'property', name: 'X', lines: [1, 1], parent: 0, header: 'const val X' }
		);
		expect(
			said(
				declarationsOf([file('A.kt', before, after, { old: lines(1), new: lines(1) })]).get(
					path('A.kt')
				)
			)
		).toEqual(['object Config: changed (new 1-1)']);
	});

	it('finds declarations moved into a container the diff adds', () => {
		// Top-level `fun a()` and `fun b()` wrapped in a new `object Utils { … }`.
		const old = tags(
			{ name: 'a', lines: [1, 1], body: 'one' },
			{ name: 'b', lines: [2, 2], body: 'two' },
			{ name: 'c', lines: [3, 3], body: 'three' }
		);
		const now = tags(
			{ kind: 'object', name: 'Utils', lines: [1, 4], header: 'object Utils' },
			{ name: 'a', lines: [2, 2], parent: 0, body: 'one' },
			{ name: 'b', lines: [3, 3], parent: 0, body: 'two' }
		);
		expect(
			said(
				declarationsOf([file('A.kt', old, now, { old: lines([1, 3]), new: lines([1, 4]) })]).get(
					path('A.kt')
				)
			)
		).toEqual([
			'object Utils: added (new 1-4)',
			'function Utils.a: moved from the top (new 2-2)',
			'function c: removed (old 3-3)',
			'function Utils.b: moved from the top (new 3-3)'
		]);
	});

	it('takes one moved into an added container by its name before one renamed at the top', () => {
		// `fun a()` wrapped in a new `object Utils`, beside a new top-level `fun z()` of the same shape.
		const old = tags({ name: 'a', lines: [1, 1], body: 'one' });
		const now = tags(
			{ kind: 'object', name: 'Utils', lines: [1, 3], header: 'object Utils' },
			{ name: 'a', lines: [2, 2], parent: 0, body: 'one' },
			{ name: 'z', lines: [4, 4], body: 'one' }
		);
		expect(
			said(
				declarationsOf([file('A.kt', old, now, { old: lines(1), new: lines([1, 4]) })]).get(
					path('A.kt')
				)
			)
		).toEqual([
			'object Utils: added (new 1-3)',
			'function Utils.a: moved from the top (new 2-2)',
			'function z: added (new 4-4)'
		]);
	});

	it('lists nothing for a file compared with itself, whatever its definitions', () => {
		const def = fc.record({
			kind: fc.constantFrom<DefinitionKind>('class', 'function', 'property'),
			name: fc.constantFrom('a', 'b', 'c'),
			start: fc.integer({ min: 1, max: 40 }),
			length: fc.integer({ min: 0, max: 10 }),
			body: fc.constantFrom('', 'x', 'y')
		});
		fc.assert(
			fc.property(
				fc.array(def, { maxLength: 12 }),
				fc.integer({ min: 1, max: 50 }),
				(defs, line) => {
					const side = tags(
						...defs.map((d) => ({
							kind: d.kind,
							name: d.name,
							lines: [d.start, d.start + d.length] as const,
							body: d.body
						}))
					);
					// Lines changed, though no definition's text did.
					const rows = declarationsOf([
						file('A.kt', side, side, { old: lines(line), new: lines(line) })
					]);
					expect(rows.get(path('A.kt'))).toEqual([]);
				}
			)
		);
	});
});
