/**
 * Going to a definition (DESIGN 8.7) in a real Kotlin diff, read by the real
 * code worker: the names a line uses; a name's definition found in the
 * diff's own files while the tree's index is built, held part way, and in
 * the whole tree once it is ready; ranked, with a local first and several
 * candidates listed; changed in this Delve; on the base for a removed line,
 * with the same definition on the other side; a name with no definition,
 * imported from a library; and a tree past the limit, not indexed.
 */
import { textColumnOf } from '#lib/core/code/text-column.tiny.ts';
import { describe, expect, it } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { parseCodeName, type CodeName } from '#lib/core/code/code-name.tiny.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import type { TreeIndexOptions } from '../code/tree-index.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import {
	buildKotlinToExplore,
	buildManyKotlinFiles,
	MANY_KOTLIN_FILES
} from '../../../../tests/support/kotlin-fixtures.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import type { DefinitionAnswer } from './definitions.ts';
import { ReportService } from './index.ts';
import type { GitRepo } from '../../../../tests/support/git-repo.ts';

const FIRST = value(parseRevisionNumber(1));

function path(text: string): RepoPath {
	return value(parseRepoPath(text));
}

function name(text: string): CodeName {
	return value(parseCodeName(text));
}

const CART = path('src/main/kotlin/shop/Cart.kt');
const CHECKOUT = path('src/main/kotlin/shop/checkout/Checkout.kt');

async function opened(
	build: (repo: GitRepo) => Promise<void>,
	codeIndex: TreeIndexOptions = {}
): Promise<{ service: ReportService; id: ReportId }> {
	const repo = await emptyRepo();
	await build(repo);
	const service = value(
		await ReportService.open({
			dataDirectory: await tempDirectory(),
			clock: settableClock(at(1_700_000_000_000)),
			ids: sequentialIds(),
			repository: { gitEnv: (await reviewer()).gitEnv },
			codeIndex
		})
	);
	const outcome = value(await service.open(repo.dir, value(parseGitSourceSpec('working-tree'))));
	if (outcome.kind !== 'created') throw new Error(`expected a new report, got ${outcome.kind}`);
	return { service, id: outcome.report.id };
}

/** Each candidate as its file, its containers and name, its line, its nearness and whether the Delve changes it. */
function listed(answer: DefinitionAnswer): readonly string[] {
	if (answer.found.kind !== 'found') return [answer.found.kind];
	return answer.found.candidates.map((c) => {
		const file = c.path.split('/').at(-1) ?? c.path;
		const changed = c.changedAt === undefined ? '' : ` changed at ${String(c.changedAt)}`;
		return `${file}:${String(c.first)} ${[...c.containers, c.name].join('.')} ${c.nearness}${changed}`;
	});
}

describe('going to a definition', () => {
	it('lists the names a line uses, each where it is written', async () => {
		const { service, id } = await opened(buildKotlinToExplore);
		const names = value(
			await service.readNames(id, FIRST, 'new', CHECKOUT, false, lineNumberOf(8), lineNumberOf(9))
		);
		expect(names).toEqual({
			kind: 'names',
			lines: [
				{
					line: 8,
					names: [
						{ name: 'cart', column: 14 },
						{ name: 'total', column: 19 },
						{ name: 'Percent', column: 25 }
					]
				},
				{
					line: 9,
					names: [
						{ name: 'println', column: 4 },
						{ name: 'due', column: 22 },
						{ name: 'cents', column: 26 }
					]
				}
			]
		});
		service.close();
	});

	it('answers from the diff’s own files while the index is built, and from the whole tree once it is', async () => {
		const held = Promise.withResolvers<undefined>();
		const { service, id } = await opened(buildKotlinToExplore, {
			beforeFile: (file) => (file >= 2 ? held.promise : Promise.resolve())
		});
		const find = (line: number, called: string, side: Side = 'new', file = CHECKOUT) =>
			service.findDefinition(id, FIRST, side, file, false, lineNumberOf(line), name(called));

		const total = value(await find(8, 'total'));
		expect(listed(total)).toEqual(['Cart.kt:4 Cart.total repository changed at 4']);
		expect(total.found).toMatchObject({ showFirst: true, byName: true, more: 0 });
		await expect
			.poll(async () => value(await find(8, 'total')).index)
			.toEqual({ kind: 'building', read: 2, files: 5 });
		// Receipt.kt is not in the diff: until the index has it, no file defines receipt.
		expect(value(await find(10, 'receipt')).found.kind).toBe('none');

		held.resolve(undefined);
		await expect.poll(async () => value(await find(8, 'total')).index).toEqual({ kind: 'ready' });
		const receipt = value(await find(10, 'receipt'));
		expect(listed(receipt)).toEqual(['Receipt.kt:5 receipt package']);
		expect(receipt.found).toMatchObject({ showFirst: true, byName: true });
		const [shown] = receipt.found.kind === 'found' ? receipt.found.candidates : [];
		// A file the diff does not change is the same before the changes.
		expect(shown?.other).toEqual({ path: shown?.path, first: 5, last: 6 });
		service.close();
	});

	it('colours a definition’s header as its code once its file’s colours are ready, never waiting for them', async () => {
		const { service, id } = await opened(buildKotlinToExplore);
		const find = () =>
			service.findDefinition(id, FIRST, 'new', CHECKOUT, false, lineNumberOf(8), name('total'));
		const first = (answer: DefinitionAnswer) =>
			answer.found.kind === 'found' ? answer.found.candidates[0] : undefined;
		const shown = first(value(await find()));
		// The first answer comes before Cart.kt's colours, begun by asking, are worked out.
		expect(shown?.colours ?? []).toEqual([]);
		await expect
			.poll(async () => {
				const again = first(value(await find()));
				return (again?.colours ?? []).map(
					(r) => `${again?.header.slice(r.start, r.start + r.length) ?? ''}:${r.kind}`
				);
			})
			.toContain('total:function');
		service.close();
	});

	it('ranks a local first, and lists several definitions as near as each other', async () => {
		const { service, id } = await opened(buildKotlinToExplore);
		const find = (line: number, called: string) =>
			service.findDefinition(id, FIRST, 'new', CART, false, lineNumberOf(line), name(called));
		const sum = value(await find(6, 'sum'));
		expect(listed(sum)).toEqual(['Cart.kt:5 Cart.total.sum local changed at 5']);
		expect(sum.found).toMatchObject({ showFirst: true, byName: false });

		await expect.poll(async () => value(await find(6, 'applyTo')).index).toEqual({ kind: 'ready' });
		const applyTo = value(await find(6, 'applyTo'));
		expect(listed(applyTo)).toEqual([
			'Discount.kt:12 Amount.applyTo package changed at 12',
			'Discount.kt:4 Discount.applyTo package',
			'Discount.kt:8 Percent.applyTo package'
		]);
		expect(applyTo.found).toMatchObject({ showFirst: false, byName: true });
		service.close();
	});

	it('lists an imported definition before many in the same package, however their paths sort', async () => {
		const { service, id } = await opened(async (repo) => {
			for (let n = 1; n <= 25; n += 1) {
				await repo.write(
					`src/a/Money${String(n)}.kt`,
					['package shop', '', 'class Money', ''].join('\n')
				);
			}
			await repo.write(
				'src/z/money/Money.kt',
				['package shop.money', '', 'class Money', ''].join('\n')
			);
			await repo.write('src/b/Use.kt', ['package shop', '', 'val price = 1', ''].join('\n'));
			await repo.commit('Add the money');
			await repo.write(
				'src/b/Use.kt',
				['package shop', '', 'import shop.money.Money', '', 'val price: Money? = null', ''].join(
					'\n'
				)
			);
		});
		const use = path('src/b/Use.kt');
		const find = () =>
			service.findDefinition(id, FIRST, 'new', use, false, lineNumberOf(5), name('Money'));
		await expect.poll(async () => value(await find()).index).toEqual({ kind: 'ready' });
		const money = value(await find());
		expect(listed(money)[0]).toBe('Money.kt:3 Money imported');
		expect(money.found).toMatchObject({ showFirst: true, more: 6 });
		service.close();
	});

	it('looks a name on a removed line up before the changes, and finds it after them too', async () => {
		const { service, id } = await opened(buildKotlinToExplore);
		const find = () =>
			service.findDefinition(id, FIRST, 'old', CART, false, lineNumberOf(5), name('ZERO'));
		await expect.poll(async () => value(await find()).index).toEqual({ kind: 'ready' });
		const zero = value(await find());
		expect(zero.side).toBe('old');
		expect(listed(zero)).toEqual(['Money.kt:8 Money.Companion.ZERO package']);
		const [shown] = zero.found.kind === 'found' ? zero.found.candidates : [];
		expect(shown?.other).toEqual({ path: shown?.path, first: 8, last: 8 });

		// A definition the change moves is found where it is on the other side.
		const total = value(
			await service.findDefinition(
				id,
				FIRST,
				'new',
				CHECKOUT,
				false,
				lineNumberOf(8),
				name('total')
			)
		);
		const [rewritten] = total.found.kind === 'found' ? total.found.candidates : [];
		expect(rewritten?.other).toEqual({ path: CART, first: 4, last: 7 });
		service.close();
	});

	it('says a name is imported from a package no file of the repository is in', async () => {
		const { service, id } = await opened(buildKotlinToExplore);
		const find = () =>
			service.findDefinition(id, FIRST, 'new', CHECKOUT, false, lineNumberOf(10), name('max'));
		await expect.poll(async () => value(await find()).index).toEqual({ kind: 'ready' });
		expect(value(await find()).found).toEqual({
			kind: 'none',
			library: 'kotlin.math.max',
			notRead: 0,
			otherLanguages: []
		});
		service.close();
	});

	it('does not index a tree past the limit, and still answers from the diff’s own files', async () => {
		const { service, id } = await opened(buildManyKotlinFiles, { mostFiles: 10 });
		const last = path(`src/main/kotlin/shop/Product${String(MANY_KOTLIN_FILES)}.kt`);
		const find = (called: string) =>
			service.findDefinition(id, FIRST, 'new', last, false, lineNumberOf(4), name(called));
		const product = value(await find('Product1'));
		expect(product.index).toEqual({ kind: 'too large', files: MANY_KOTLIN_FILES });
		expect(product.found.kind).toBe('none');
		expect(listed(value(await find('price')))).toEqual([
			`Product${String(MANY_KOTLIN_FILES)}.kt:3 Product${String(MANY_KOTLIN_FILES)}.price file changed at 3`
		]);
		service.close();
	});

	it('asks for a file outside the diff by its path on the side', async () => {
		const { service, id } = await opened(buildKotlinToExplore);
		const money = path('src/main/kotlin/shop/Money.kt');
		const names = value(
			await service.readNames(id, FIRST, 'new', money, true, lineNumberOf(8), lineNumberOf(8))
		);
		expect(names).toEqual({
			kind: 'names',
			lines: [{ line: 8, names: [{ name: 'Money', column: 19 }] }]
		});
		expect(
			await service.readNames(id, FIRST, 'new', money, false, lineNumberOf(8), lineNumberOf(8))
		).toMatchObject({ ok: false, error: { kind: 'FileNotInDiff' } });
		service.close();
	});

	it('names an impl by its trait’s arguments, finds a parameter that is a property, and takes no lifetime for a name', async () => {
		const { service, id } = await opened(async (repo) => {
			await repo.write('src/cents.rs', 'struct Cents(u64);\n');
			await repo.write('src/till.ts', 'export class Till {}\n');
			await repo.commit('Add the cents');
			await repo.write(
				'src/cents.rs',
				[
					'struct Cents(u64);',
					'',
					'impl From<u64> for Cents {',
					'    fn from(n: u64) -> Self { Cents(n) }',
					'}',
					'',
					'impl From<u32> for Cents {',
					'    fn from(n: u32) -> Self { Cents(n as u64) }',
					'}',
					'',
					"fn cents<'a>(c: &'a Cents) -> Cents { Cents::from(c.0) }",
					''
				].join('\n')
			);
			await repo.write(
				'src/till.ts',
				[
					'export class Till {',
					'  constructor(private drawer: number) {}',
					'  open(): number { return this.drawer; }',
					'}',
					''
				].join('\n')
			);
		});
		const rust = path('src/cents.rs');
		const from = value(
			await service.findDefinition(id, FIRST, 'new', rust, false, lineNumberOf(11), name('from'))
		);
		expect(listed(from)).toEqual([
			'cents.rs:4 From<u64> for Cents.from file changed at 4',
			'cents.rs:8 From<u32> for Cents.from file changed at 8'
		]);
		const names = value(
			await service.readNames(id, FIRST, 'new', rust, false, lineNumberOf(11), lineNumberOf(11))
		);
		expect(
			names.kind === 'names' ? names.lines.flatMap((l) => l.names.map((n) => n.name)) : []
		).toEqual(['Cents', 'Cents', 'Cents', 'from', 'c']);

		const till = path('src/till.ts');
		const drawer = value(
			await service.findDefinition(id, FIRST, 'new', till, false, lineNumberOf(3), name('drawer'))
		);
		expect(listed(drawer)).toEqual(['till.ts:2 Till.drawer file changed at 2']);
		service.close();
	});

	it('in Python, says a library only of a module the repository has no folder for, and takes a variable after its value', async () => {
		const { service, id } = await opened(async (repo) => {
			await repo.write('shop/__init__.py', '');
			await repo.write('shop/cart.py', 'def total(items):\n    return 0\n');
			await repo.commit('Add the shop');
			await repo.write(
				'shop/cart.py',
				[
					'from shop.model import Item',
					'from requests import get',
					'',
					'def total(items):',
					'    items = sorted(items)',
					'    get(Item)',
					'    return items[0]',
					''
				].join('\n')
			);
		});
		const cart = path('shop/cart.py');
		const find = (line: number, called: string, column?: number) =>
			service.findDefinition(
				id,
				FIRST,
				'new',
				cart,
				false,
				lineNumberOf(line),
				name(called),
				column === undefined ? undefined : textColumnOf(column)
			);
		await expect.poll(async () => value(await find(6, 'get')).index).toEqual({ kind: 'ready' });
		expect(value(await find(6, 'get')).found).toMatchObject({
			kind: 'none',
			library: 'requests.get'
		});
		// shop is a folder of the repository: Item may be in a file it did not read, so it says no more.
		expect(value(await find(6, 'Item')).found).toMatchObject({ kind: 'none', library: undefined });

		expect(listed(value(await find(7, 'items')))).toEqual([
			'cart.py:5 total.items local changed at 5'
		]);
		// In `sorted(items)`, the name is still the parameter's.
		expect(listed(value(await find(5, 'items', 19)))).toEqual(['cart.py:4 total.items local']);
		service.close();
	});

	it('in Java, says a library of a package no file is in, though a folder at the top has its name', async () => {
		const { service, id } = await opened(async (repo) => {
			await repo.write('android/Shim.java', 'package shim;\n\nclass Shim {}\n');
			await repo.write('app/Main.java', 'package app;\n\nclass Main {}\n');
			await repo.commit('Add the app');
			await repo.write(
				'app/Main.java',
				[
					'package app;',
					'',
					'import android.os.Bundle;',
					'',
					'class Main {',
					'    Bundle saved;',
					'}',
					''
				].join('\n')
			);
		});
		const main = path('app/Main.java');
		const find = () =>
			service.findDefinition(id, FIRST, 'new', main, false, lineNumberOf(6), name('Bundle'));
		await expect.poll(async () => value(await find()).index).toEqual({ kind: 'ready' });
		expect(value(await find()).found).toMatchObject({
			kind: 'none',
			library: 'android.os.Bundle'
		});
		service.close();
	});
});
