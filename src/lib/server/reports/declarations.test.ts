/**
 * Declarations changed (DESIGN 8.7) of a real Kotlin diff, read by the real
 * code worker: what each changed file's rows say, where a group of the view
 * lists them, and that what was read is kept by blob for the next daemon,
 * whose store holds every such blob. (Git prunes a deleted Delve's blobs an
 * hour after by its own clock, so dropping is tested in `kept-code.test.ts`.)
 */
import { readdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import type { PartDeclarations } from '#lib/core/code/declaration-places.ts';
import { sequentialIds } from '#lib/core/ids.ts';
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
});
