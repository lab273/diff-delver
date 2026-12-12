/**
 * Finding references by name (`references.ts`): a local's uses only in its
 * scope and where it is the innermost; another definition's everywhere but
 * where a local of the name is in scope; grouped as the diff's changed
 * lines, its files' other lines and the rest of the repository; each group's
 * files ranked by nearness to the definition; a line used twice listed once;
 * cut at the limit; and what the list says.
 */
import { textColumnOf } from './text-column.tiny.ts';
import { NO_LEAD } from './line-lead.tiny.ts';
import { describe, expect, it } from 'vitest';
import { lineNumberOf, type LineNumber } from '../line-number.tiny.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { parseCodeHeader } from './code-header.tiny.ts';
import { parseCodeName, type CodeName } from './code-name.tiny.ts';
import {
	describeReferences,
	notReadYetWords,
	rankReferences,
	rankUnread,
	referencesIn,
	type ReferredDefinition,
	type ReferringFile
} from './references.ts';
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
		headerAt: [{ line: lineNumberOf(first), column: textColumnOf(0) }],
		headerLead: NO_LEAD,
		text: HASH,
		shape: HASH
	};
}

function tags(
	definitions: readonly CodeDefinition[],
	uses: readonly (readonly [string, number, number])[],
	more: { imports?: readonly string[]; package?: string } = {}
): CodeTags {
	return {
		definitions,
		references: uses.map(([used, line, column]) => ({
			name: name(used),
			line: lineNumberOf(line),
			column: textColumnOf(column)
		})),
		imports: (more.imports ?? []).map((each) => ({ name: name(each), member: false })),
		package: more.package === undefined ? undefined : name(more.package)
	};
}

function file(
	at: string,
	fileTags: CodeTags,
	changed?: readonly number[]
): ReferringFile & { readonly path: RepoPath } {
	return {
		path: path(at),
		tags: fileTags,
		changed: changed === undefined ? undefined : (line: LineNumber) => changed.includes(line)
	};
}

/** `Money`, a class in `shop/Money.kt`, used in its own file and others. */
const MONEY_TAGS = tags(
	[definition('class', 'Money', 3, 6), definition('function', 'plus', 4, 4, { parent: 0 })],
	[
		['Money', 4, 20],
		['Money', 4, 30]
	],
	{ package: 'shop' }
);
const MONEY: ReferredDefinition = { path: path('shop/Money.kt'), tags: MONEY_TAGS, index: 0 };

/** Lines of a ranking, as `group file:line@columns`. */
function listed(found: ReturnType<typeof rankReferences>): readonly string[] {
	return found.groups.flatMap(({ group, files }) =>
		files.flatMap((each) =>
			each.lines.map(
				(line) => `${group} ${each.path}:${String(line.line)}@${line.columns.join(',')}`
			)
		)
	);
}

describe('finding references', () => {
	it('groups the diff’s changed lines, its files’ other lines and the rest, nearest files first', () => {
		const cart = file(
			'shop/Cart.kt',
			tags(
				[],
				[
					['Money', 4, 10],
					['Money', 9, 12],
					['items', 9, 1]
				],
				{ package: 'shop' }
			),
			[4]
		);
		const far = file(
			'web/far/Page.kt',
			tags([], [['Money', 2, 0]], { imports: ['shop.Money'], package: 'web.far' })
		);
		const near = file('shop/report/Report.kt', tags([], [['Money', 7, 3]], { package: 'shop.x' }));
		const own = file('shop/Money.kt', MONEY_TAGS);
		const found = rankReferences(MONEY, name('Money'), [far, near, cart, own]);
		expect(listed(found)).toEqual([
			'changed shop/Cart.kt:4@10',
			'diff shop/Cart.kt:9@12',
			'repository shop/Money.kt:4@20,30',
			'repository web/far/Page.kt:2@0',
			'repository shop/report/Report.kt:7@3'
		]);
		expect(found.lines).toBe(5);
		expect(found.files).toBe(5);
		expect(found.cut).toBe(false);
	});

	it('leaves out uses a local of the same name takes', () => {
		const shadowed = file(
			'shop/Other.kt',
			tags(
				[
					definition('function', 'pay', 1, 5),
					definition('parameter', 'Money', 1, 1, { parent: 0, local: true })
				],
				[
					['Money', 3, 4],
					['Money', 8, 0]
				]
			)
		);
		expect(referencesIn(MONEY, name('Money'), shadowed).map((each) => each.line)).toEqual([8]);
	});

	it('keeps a local’s uses to its scope, where it is the innermost of its name', () => {
		const code = tags(
			[
				definition('function', 'pay', 1, 12),
				definition('property', 'sum', 2, 2, { parent: 0, local: true }),
				definition('property', 'sum', 6, 6, { parent: 0, local: true, scope: [5, 8] })
			],
			[
				['sum', 3, 4],
				['sum', 7, 4],
				['sum', 10, 4],
				['sum', 14, 0]
			]
		);
		const outer: ReferredDefinition = { path: path('Pay.kt'), tags: code, index: 1 };
		const inner: ReferredDefinition = { path: path('Pay.kt'), tags: code, index: 2 };
		const own = file('Pay.kt', code);
		expect(referencesIn(outer, name('sum'), own).map((each) => each.line)).toEqual([3, 10]);
		expect(referencesIn(inner, name('sum'), own).map((each) => each.line)).toEqual([7]);
		// Another file never uses a local.
		expect(referencesIn(outer, name('sum'), file('Other.kt', code))).toEqual([]);
	});

	it('keeps the first lines at the limit, in rank order, and says it was cut', () => {
		const many = file(
			'shop/Many.kt',
			tags(
				[],
				[1, 2, 3, 4].map((line) => ['Money', line, 0] as const)
			),
			[1]
		);
		const found = rankReferences(MONEY, name('Money'), [many], 2);
		expect(listed(found)).toEqual(['changed shop/Many.kt:1@0', 'diff shop/Many.kt:2@0']);
		expect(found.lines).toBe(2);
		expect(found.cut).toBe(true);
	});

	it('reads the rest of the repository in the order it lists it: its own file, an importer however far, its package, nearer folders', () => {
		const at = { path: path('shop/Money.kt'), package: name('shop') };
		const unread = (
			where: string,
			more: { imports?: readonly string[]; package?: string } = {}
		) => ({
			path: path(where),
			tags: {
				imports: (more.imports ?? []).map((each) => ({ name: name(each), member: false })),
				package: more.package === undefined ? undefined : name(more.package)
			}
		});
		const files = [
			unread('web/far/away/Page.kt', { imports: ['shop.Money'] }),
			unread('web/Near.kt'),
			unread('other/Same.kt', { package: 'shop' }),
			unread('shop/Money.kt', { package: 'shop' }),
			unread('shop/Beside.kt')
		];
		expect(rankUnread(at, name('Money'), files).map((each) => String(each.path))).toEqual([
			'shop/Money.kt',
			'web/far/away/Page.kt',
			'other/Same.kt',
			'shop/Beside.kt',
			'web/Near.kt'
		]);
	});

	it('says what it found and where it stopped', () => {
		expect(describeReferences({ lines: 0, files: 0, stopped: undefined })).toBe('No uses found.');
		expect(describeReferences({ lines: 3, files: 2, stopped: undefined })).toBe(
			'Used on 3 lines in 2 files.'
		);
		expect(describeReferences({ lines: 500, files: 40, stopped: 'lines' })).toBe(
			'Showing the first 500 lines, nearest first, in 40 files.'
		);
		expect(describeReferences({ lines: 0, files: 0, stopped: 'time' })).toBe(
			'Stopped after 5 seconds with no uses found yet. Try again.'
		);
		expect(describeReferences({ lines: 12, files: 1, stopped: 'time' })).toBe(
			'Stopped after 5 seconds: showing the 12 lines found by then, nearest first, in 1 file.'
		);
	});

	it('says when files’ code is not read yet, and whether it asks again', () => {
		expect(notReadYetWords(1, true)).toBe(
			'diff delver has not read the code of 1 file yet; it asks again in a moment.'
		);
		expect(notReadYetWords(3, false)).toBe(
			'diff delver has not read the code of 3 files yet. Find references again to try again.'
		);
	});
});
