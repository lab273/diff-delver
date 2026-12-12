/**
 * Finding references (DESIGN 8.7) in a real Kotlin diff, read by the real
 * code worker: a definition's uses grouped as the diff's changed lines, its
 * files' other lines and the rest of the repository, from the diff's own
 * files while the tree's index is built and from the whole tree once it is;
 * a local's within its scope; each line shortened and marked as the
 * repository search's; and stopped by the time limit.
 */
import { describe, expect, it, vi } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { parseCodeName, type CodeName } from '#lib/core/code/code-name.tiny.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import type { TreeIndexOptions } from '../code/tree-index.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { buildKotlinToExplore } from '../../../../tests/support/kotlin-fixtures.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import type { ReferencesAnswer } from './references.ts';
import { ReportService } from './index.ts';

const FIRST = value(parseRevisionNumber(1));

function path(text: string): RepoPath {
	return value(parseRepoPath(text));
}

function name(text: string): CodeName {
	return value(parseCodeName(text));
}

const MONEY = path('src/main/kotlin/shop/Money.kt');
const CART = path('src/main/kotlin/shop/Cart.kt');

async function opened(
	codeIndex: TreeIndexOptions = {}
): Promise<{ service: ReportService; id: ReportId }> {
	const repo = await emptyRepo();
	await buildKotlinToExplore(repo);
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

/** Each line found, as `group file:line text`, its uses in brackets. */
function listed(answer: ReferencesAnswer): readonly string[] {
	if (answer.found.kind !== 'found') return [answer.found.kind];
	return answer.found.groups.flatMap(({ group, files }) =>
		files.flatMap((file) =>
			file.lines.map((line) => {
				let text = '';
				let from = 0;
				for (const mark of line.marks) {
					text += `${line.text.slice(from, mark.start)}[${line.text.slice(mark.start, mark.start + mark.length)}]`;
					from = mark.start + mark.length;
				}
				text += line.text.slice(from);
				const shortName = file.path.split('/').at(-1) ?? file.path;
				return `${group} ${shortName}:${String(line.number)} ${text.trim()}`;
			})
		)
	);
}

describe('finding references', () => {
	it('finds a definition’s uses in the diff’s files while the index is built, and everywhere once it is', async () => {
		const held = Promise.withResolvers<undefined>();
		const { service, id } = await opened({
			beforeFile: (file) => (file >= 2 ? held.promise : Promise.resolve())
		});
		const find = () =>
			service.findReferences(id, FIRST, 'new', MONEY, lineNumberOf(3), name('Money'));
		await vi.waitFor(async () => {
			expect(value(await find()).index).toEqual({ kind: 'building', read: 2, files: 5 });
		});
		const early = value(await find());
		expect(listed(early)).toEqual([
			'changed Cart.kt:4 fun total(discount: Discount? = null): [Money] {',
			'changed Cart.kt:9 fun subtotal(): [Money] = items.fold([Money].ZERO) { all, item -> all + item.price }',
			'changed Discount.kt:11 data class Amount(val off: [Money]) : Discount {',
			'changed Discount.kt:12 override fun applyTo(sum: [Money]) = [Money](maxOf(0, sum.cents - off.cents))',
			'diff Discount.kt:4 fun applyTo(sum: [Money]): [Money]',
			'diff Discount.kt:8 override fun applyTo(sum: [Money]) = [Money](sum.cents * (100 - rate) / 100)',
			'repository Money.kt:5 operator fun plus(other: [Money]) = [Money](cents + other.cents)',
			'repository Money.kt:8 val ZERO = [Money](0)',
			'repository Money.kt:12 data class Item(val name: String, val price: [Money])'
		]);
		expect(early.found).toMatchObject({ local: false, stopped: undefined, lines: 9, files: 4 });

		held.resolve(undefined);
		await vi.waitFor(async () => {
			expect(value(await find()).index).toEqual({ kind: 'ready' });
		});
		// No other file of the repository uses Money: the list is the same.
		expect(listed(value(await find()))).toEqual(listed(early));
		service.close();
	});

	it('finds the files outside the diff that use a name once the index is ready', async () => {
		const { service, id } = await opened();
		const find = () =>
			service.findReferences(id, FIRST, 'new', CART, lineNumberOf(3), name('Cart'));
		await vi.waitFor(async () => {
			expect(value(await find()).index).toEqual({ kind: 'ready' });
		});
		expect(listed(value(await find()))).toEqual([
			'changed Checkout.kt:4 import shop.[Cart]',
			'changed Checkout.kt:7 fun checkout(cart: [Cart]): String {',
			'repository Receipt.kt:3 import shop.[Cart]',
			'repository Receipt.kt:5 fun receipt(cart: [Cart], copies: Int): String ='
		]);
		service.close();
	});

	it('keeps a local’s uses to its scope', async () => {
		const { service, id } = await opened();
		const sum = value(
			await service.findReferences(id, FIRST, 'new', CART, lineNumberOf(5), name('sum'))
		);
		expect(listed(sum)).toEqual(['changed Cart.kt:6 return discount?.applyTo([sum]) ?: [sum]']);
		expect(sum.found).toMatchObject({ local: true });
		service.close();
	});

	it('stops reading the rest of the repository when the time is up', async () => {
		const { service, id } = await opened();
		const find = (timeLimitMs?: number) =>
			service.findReferences(
				id,
				FIRST,
				'new',
				CART,
				lineNumberOf(3),
				name('Cart'),
				timeLimitMs === undefined ? {} : { timeLimitMs }
			);
		await vi.waitFor(async () => {
			expect(value(await find()).index).toEqual({ kind: 'ready' });
		});
		const stopped = value(await find(-1));
		expect(stopped.found).toMatchObject({ stopped: 'time' });
		expect(listed(stopped).every((line) => !line.startsWith('repository'))).toBe(true);
		service.close();
	});

	it('says when no definition of the name starts on the line', async () => {
		const { service, id } = await opened();
		const gone = value(
			await service.findReferences(id, FIRST, 'new', CART, lineNumberOf(2), name('Cart'))
		);
		expect(gone.found).toEqual({ kind: 'gone' });
		service.close();
	});
});
