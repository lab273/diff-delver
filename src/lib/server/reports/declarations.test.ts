/**
 * Declarations changed (DESIGN 8.7) of a real Kotlin diff, and of one in every
 * language with a pack and one without, read by the real code worker: what
 * each changed file's rows say, where a group of the view
 * lists them, and that what was read is kept by blob for the next daemon,
 * whose store holds every such blob. (Git prunes a deleted Delve's blobs an
 * hour after by its own clock, so dropping is tested in `kept-code.test.ts`.)
 */
import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import type { PartDeclarations } from '#lib/core/code/declaration-places.ts';
import { NO_EDITS } from '#lib/core/edit-count.tiny.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { parseBlobId } from '#lib/core/blob-id.tiny.ts';
import { blobsHeld } from '#lib/server/store/index.ts';
import { CODE_FOLDER } from '../code/kept-code.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { buildKotlinShop } from '../../../../tests/support/kotlin-fixtures.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import { ReportService, type OpenOutcome } from './index.ts';

const FIRST = value(parseRevisionNumber(1));

function created(outcome: OpenOutcome): ReportId {
	if (outcome.kind !== 'created') throw new Error(`expected a new report, got ${outcome.kind}`);
	return outcome.report.id;
}

/** Each row as a line: its file, its containers and name, and its state. */
function said(parts: readonly PartDeclarations[]): readonly string[] {
	return parts.flatMap((part) =>
		part.rows.map(({ row }) => {
			const file = part.path.split('/').at(-1) ?? part.path;
			const name = [...row.containers.map((c) => c.name), row.name].join('.');
			const state = ((): string => {
				switch (row.state.kind) {
					case 'signature changed':
						return `signature changed from ${row.state.old}`;
					case 'renamed':
						return `renamed from ${row.state.from}`;
					case 'moved': {
						const { from } = row.state;
						switch (from.kind) {
							case 'file':
								return `moved from ${from.path}`;
							case 'container':
								return `moved from ${from.name}`;
							case 'top':
								return 'moved from the top';
						}
						break;
					}
					case 'added':
					case 'removed':
					case 'changed':
						return row.state.kind;
				}
				return '';
			})();
			return `${file}: ${row.kind} ${name}: ${state}`;
		})
	);
}

/** The files of what reading code found, under the data folder. */
async function keptFiles(data: string): Promise<readonly string[]> {
	const found = await readdir(join(data, CODE_FOLDER), { recursive: true }).catch(() => []);
	return found.filter((name) => name.endsWith('.json'));
}

describe('declarations changed', () => {
	it('labels changes since the finished review across updates, independently of read marks', async () => {
		const repo = await emptyRepo();
		const write = (...lines: string[]) => repo.write('shop.ts', [...lines, ''].join('\n'));
		const remove = 'function retired() { return 5; }';
		const same = 'function same() { return 7; }';
		const changed = 'function total() { return 1; }';
		await write(remove, 'function old() { return 8; }');
		await repo.commit('Start');
		await write(remove, same, changed);
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: (await reviewer()).gitEnv }
			})
		);
		try {
			const id = created(
				value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))))
			);
			const labels = async (version: number) => {
				const found = value(
					await service.readDeclarations(id, value(parseRevisionNumber(version)), 'sections')
				);
				return found.parts.flatMap((part) =>
					part.rows.map((placed) => ({ name: placed.row.name, ...found.read(part, placed) }))
				);
			};
			const first = await labels(1);
			expect(first.map((r) => r.newSince)).toEqual([null, null, null]);
			value(
				service.markDeclarationsRead(
					id,
					first.map((r) => r.token),
					true
				)
			);
			value(await service.finishReview(id, FIRST, { comments: [], overall: NO_EDITS }));
			await write('function same() { return 9; }', 'function total() { return 2; }');
			value(await service.update(id));
			// total changed in version 2 alone. The intervening edit to same is gone.
			await write('function added() { return 3; }', '', same, 'function total() { return 2; }');
			value(await service.update(id));
			const third = await labels(3);
			expect(Object.fromEntries(third.map((row) => [row.name, row.newSince]))).toEqual({
				retired: 1,
				old: null,
				added: 1,
				same: null,
				total: 1
			});
			expect(third.find((row) => row.name === 'total')?.read).toBe(true);
			value(
				await service.finishReview(id, value(parseRevisionNumber(3)), {
					comments: [],
					overall: NO_EDITS
				})
			);
			expect((await labels(3)).filter((row) => row.newSince !== null)).toEqual([]);
		} finally {
			service.close();
		}
	});

	it('reads a Kotlin diff and says what each declaration became', async () => {
		const repo = await emptyRepo();
		await buildKotlinShop(repo);
		const data = await tempDirectory();
		const clock = settableClock(at(1_700_000_000_000));
		const options = {
			dataDirectory: data,
			clock,
			ids: sequentialIds(),
			repository: { gitEnv: (await reviewer()).gitEnv }
		};
		const service = value(await ReportService.open(options));
		const id = created(
			value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))))
		);
		const { parts, unread } = value(await service.readDeclarations(id, FIRST, 'sections'));
		expect(unread).toEqual([]);
		// Nothing is sorted yet: every row is in one group.
		expect(new Set(parts.map((p) => p.group.kind))).toEqual(new Set(['uncategorised']));
		expect(said(parts)).toMatchInlineSnapshot(`
			[
			  "Cart.kt: function Cart.total: signature changed from fun total(): Money",
			  "Cart.kt: function Cart.count: changed",
			  "Cart.kt: function Cart.isEmpty: removed",
			  "Cart.kt: function Cart.emptied: renamed from clear",
			  "Cart.kt: function Cart.add: added",
			  "Discount.kt: interface Discount: added",
			  "Discount.kt: class Percent: added",
			  "Discount.kt: class Amount: added",
			  "Discount.kt: property SPRING: added",
			  "Discount.kt: property SUMMER: added",
			  "Discount.kt: property AUTUMN: added",
			  "Discount.kt: property WINTER: added",
			  "Discount.kt: property WELCOME: added",
			  "Discount.kt: property FRIEND: added",
			  "Discount.kt: property STAFF: added",
			  "Discount.kt: property BIRTHDAY: added",
			  "Discount.kt: function discountFor: added",
			  "Discount.kt: property CODES: added",
			  "Receipt.kt: function Receipt.formatLine: moved from the top",
			]
		`);
		// Two sides of Cart.kt and Receipt.kt, and Discount.kt: kept by blob.
		expect(await keptFiles(data)).toHaveLength(5);
		service.close();

		// Another daemon on the same folder takes what was kept, and reads nothing again.
		const again = value(await ReportService.open(options));
		expect(said(value(await again.readDeclarations(id, FIRST, 'sections')).parts)).toEqual(
			said(parts)
		);
		const kept = await keptFiles(data);
		expect(kept).toHaveLength(5);
		// Every blob kept is one the store holds, and a blob it has not is not: what a
		// collection asks before it drops a kept file (kept-code.test.ts drops one).
		const blobs = kept.map((name) => value(parseBlobId(basename(name, '.json'))));
		const unknown = value(parseBlobId('0123456789abcdef0123456789abcdef01234567'));
		expect(value(await blobsHeld(data, [...blobs, unknown]))).toEqual(new Set(blobs));
		again.close();
	});

	it('says a class’s val parameter whose type changed is a property with its signature changed', async () => {
		const repo = await emptyRepo();
		await repo.write(
			'Cart.kt',
			['package shop', '', 'class Cart(val items: List<Item>, size: Int)', ''].join('\n')
		);
		await repo.commit('Add the cart');
		await repo.write(
			'Cart.kt',
			['package shop', '', 'class Cart(val items: Set<Item>, size: Int)', ''].join('\n')
		);
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: (await reviewer()).gitEnv }
			})
		);
		const id = created(
			value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))))
		);
		const { parts } = value(await service.readDeclarations(id, FIRST, 'sections'));
		expect(said(parts)).toEqual([
			'Cart.kt: property Cart.items: signature changed from val items: List<Item>'
		]);
		service.close();
	});
	it('colours each header as the same code in its file, joined from several lines, past a comment', async () => {
		const repo = await emptyRepo();
		const cart = (signature: readonly string[]): string =>
			['package shop', '', 'class Cart {', ...signature, '        return 0', '    }', '}', ''].join(
				'\n'
			);
		await repo.write('Cart.kt', cart(['    fun total(items: List<Int>): Int {']));
		await repo.commit('Add the cart');
		await repo.write(
			'Cart.kt',
			cart([
				'    fun total(',
				'        items: List<Int>, // what is summed',
				'        rate: Double,',
				'    ): Int {'
			])
		);
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: (await reviewer()).gitEnv }
			})
		);
		const id = created(
			value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))))
		);
		const { parts } = value(await service.readDeclarations(id, FIRST, 'sections'));
		const row = parts[0]?.rows[0]?.row;
		expect(row?.state.kind).toBe('signature changed');
		const files = value(await service.readDeclarationColours(id, FIRST));
		const colours = files[0]?.rows[0];
		/** The words each run colours in `header`, with their kind. */
		const words = (header: string, runs: readonly ColourRun[] | undefined): readonly string[] =>
			(runs ?? []).map((r) => `${header.slice(r.start, r.start + r.length)}:${r.kind}`);
		const header = row?.header ?? '';
		expect(header).toBe('fun total(\n        items: List<Int>,\n        rate: Double,\n    ): Int');
		expect(words(header, colours?.header)).toContain('fun:keyword');
		expect(words(header, colours?.header)).toContain('total:function');
		// Nothing of the comment taken out, and Double after it coloured as it is in the file.
		expect(words(header, colours?.header).some((w) => w.includes('summed'))).toBe(false);
		const old = row?.state.kind === 'signature changed' ? row.state.old : '';
		expect(words(old, colours?.old)).toContain('fun:keyword');
		const holder = row?.containers[0]?.header ?? '';
		expect(words(holder, colours?.containers[0])).toContain('class:keyword');
		// Asked again, the same, from what was kept.
		expect(value(await service.readDeclarationColours(id, FIRST))).toEqual(files);
		service.close();
	});

	it('reads a diff in several languages, each by its own pack, and a file with none', async () => {
		const repo = await emptyRepo();
		const before = new Map([
			['src/Cart.java', 'class Cart {\n    int total() { return 0; }\n}\n'],
			['src/cart.py', 'class Cart:\n    def total(self):\n        return 0\n'],
			['src/cart.rs', 'struct Cart;\n\nimpl Cart {\n    fn total(&self) -> u32 { 0 }\n}\n'],
			['src/cart.ts', 'export interface Cart {\n  total(): number;\n}\n'],
			['src/Badge.tsx', 'export function Badge() {\n  return <b>0</b>;\n}\n'],
			['src/cart.js', 'export const total = () => 0;\n'],
			['src/cart.go', 'package cart\n\nfunc Total() int { return 0 }\n'],
			['src/cart.txt', 'An unchanged title\nA cart with nothing\n']
		]);
		const after = new Map([
			['src/Cart.java', 'class Cart {\n    long total() { return 0; }\n}\n'],
			['src/cart.py', 'class Cart:\n    def total(self, rate):\n        return 0\n'],
			['src/cart.rs', 'struct Cart;\n\nimpl Cart {\n    fn sum(&self) -> u32 { 0 }\n}\n'],
			['src/cart.ts', 'export interface Cart {\n  total(): number;\n  count: number;\n}\n'],
			['src/Badge.tsx', 'export function Badge() {\n  return <i>0</i>;\n}\n'],
			['src/cart.js', 'export const total = (rate) => 0;\n'],
			['src/cart.go', 'package cart\n\nfunc Total() int { return 1 }\n'],
			['src/cart.txt', 'An unchanged title\nA cart with one item\n']
		]);
		for (const [path, text] of before) await repo.write(path, text);
		await repo.commit('Add the carts');
		for (const [path, text] of after) await repo.write(path, text);
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: (await reviewer()).gitEnv }
			})
		);
		const id = created(
			value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))))
		);
		const { parts, unread, pending } = value(await service.readDeclarations(id, FIRST, 'sections'));
		expect(unread).toEqual([]);
		expect(pending).toEqual([]);
		expect(said(parts)).toMatchInlineSnapshot(`
			[
			  "Badge.tsx: function Badge: changed",
			  "Cart.java: method Cart.total: signature changed from int total()",
			  "cart.go: function Total: changed",
			  "cart.js: function total: signature changed from export const total = () =>",
			  "cart.py: method Cart.total: signature changed from def total(self)",
			  "cart.rs: method Cart.sum: renamed from total",
			  "cart.ts: property Cart.count: added",
			]
		`);
		service.close();
	});

	it('tells two impls of one trait apart, and reads a parameter that is a property and a union’s members', async () => {
		const repo = await emptyRepo();
		const rust = (n: string): string =>
			[
				'struct Cents(u64);',
				'',
				'impl From<u64> for Cents {',
				`    fn from(n: u64) -> Self { Cents(${n}) }`,
				'}',
				'',
				'impl From<u32> for Cents {',
				'    fn from(n: u32) -> Self { Cents(n as u64) }',
				'}',
				''
			].join('\n');
		const ts = (parameters: string, days: string): string =>
			[
				`export class Till {`,
				`  constructor(${parameters}) {}`,
				`}`,
				``,
				`export type Shipping =`,
				`  | { kind: 'post'; days: ${days} }`,
				`  | { kind: 'pickup'; store: string };`,
				``
			].join('\n');
		await repo.write('src/cents.rs', rust('n'));
		await repo.write('src/till.ts', ts('readonly opened: number', 'number'));
		await repo.commit('Add the till');
		await repo.write('src/cents.rs', rust('n * 100'));
		await repo.write(
			'src/till.ts',
			ts('readonly opened: number, private drawer: number', 'string')
		);
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				repository: { gitEnv: (await reviewer()).gitEnv }
			})
		);
		const id = created(
			value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))))
		);
		const { parts } = value(await service.readDeclarations(id, FIRST, 'sections'));
		expect(said(parts)).toMatchInlineSnapshot(`
			[
			  "cents.rs: method From<u64> for Cents.from: changed",
			  "till.ts: constructor Till.constructor: signature changed from constructor(readonly opened: number)",
			  "till.ts: property Till.drawer: added",
			  "till.ts: property Shipping.days: signature changed from days: number",
			]
		`);
		service.close();
	});
});
