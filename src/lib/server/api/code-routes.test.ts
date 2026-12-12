/**
 * Going to a definition through the API (DESIGN 8.7), against a real daemon
 * through the typed client: the names a line uses, and where one is defined,
 * with how far the side's index has got; a file outside the diff named by
 * its path on the side; and a name the page cannot read refused in plain
 * words.
 */
import { describe, expect, it, vi } from 'vitest';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { clientOf, testDaemon } from '../../../../tests/support/daemons.ts';
import { useFixture } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { kotlinToExplore } from '../../../../tests/support/kotlin-fixtures.ts';

const version = value(parseRevisionNumber(1));
const path = (text: string) => escapedRepoPath(value(parseRepoPath(text)));
const CHECKOUT = path('src/main/kotlin/shop/checkout/Checkout.kt');

describe('the routes of going to a definition', () => {
	it('give a line’s names and a name’s definition', async () => {
		const repo = await useFixture(kotlinToExplore);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;

		const names = value(
			await client.readNames(id, {
				version,
				side: 'new',
				path: CHECKOUT,
				first: lineNumberOf(10),
				last: lineNumberOf(10)
			})
		);
		expect(names).toEqual({
			kind: 'names',
			lines: [
				{
					line: 10,
					names: [
						{ name: 'receipt', column: 11 },
						{ name: 'cart', column: 19 },
						{ name: 'max', column: 25 },
						{ name: 'cart', column: 29 },
						{ name: 'count', column: 34 }
					]
				}
			]
		});

		const receipt = {
			version,
			side: 'new' as const,
			path: CHECKOUT,
			line: lineNumberOf(10),
			name: value(parseCodeName('receipt'))
		};
		await vi.waitFor(async () => {
			expect(value(await client.findDefinition(id, receipt)).index).toEqual({ kind: 'ready' });
		});
		const found = value(await client.findDefinition(id, receipt));
		expect(found.found).toMatchObject({
			kind: 'found',
			showFirst: true,
			byName: true,
			candidates: [
				{
					kind: 'function',
					name: 'receipt',
					header: 'fun receipt(cart: Cart, copies: Int): String',
					path: 'src/main/kotlin/shop/checkout/Receipt.kt',
					first: 5,
					last: 6,
					nearness: 'package',
					changedAt: null
				}
			]
		});

		// The file the definition is in is not in the diff: its names are asked for by its path.
		const exact = value(
			await client.readNames(id, {
				version,
				side: 'new',
				path: path('src/main/kotlin/shop/checkout/Receipt.kt'),
				exact: '1',
				first: lineNumberOf(5),
				last: lineNumberOf(5)
			})
		);
		expect(exact.kind).toBe('names');
		const refused = await client.readNames(id, {
			version,
			side: 'new',
			path: path('src/main/kotlin/shop/checkout/Receipt.kt'),
			first: lineNumberOf(5),
			last: lineNumberOf(5)
		});
		expect(refused.ok).toBe(false);
	});
});
