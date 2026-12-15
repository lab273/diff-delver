/**
 * Going to a definition through the API (DESIGN 8.7), against a real daemon
 * through the typed client: the names a line uses, and where one is defined,
 * with how far the side's index has got; a file outside the diff named by
 * its path on the side; where on the line a name is written, which tells
 * Python's `items = sorted(items)` apart; a name or a column the page
 * cannot read refused in plain words; the colours of Declarations
 * changed, for a version the Delve has, a version it has not refused; and
 * its rows read, remembered by the token each is sent with.
 */
import { describe, expect, it } from 'vitest';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseTextColumn, type TextColumn } from '#lib/core/code/text-column.tiny.ts';
import { clientOf, rawRequest, testDaemon } from '../../../../tests/support/daemons.ts';
import { defineFixture, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { kotlinToExplore } from '../../../../tests/support/kotlin-fixtures.ts';

const version = value(parseRevisionNumber(1));
const path = (text: string) => escapedRepoPath(value(parseRepoPath(text)));
const CHECKOUT = path('src/main/kotlin/shop/checkout/Checkout.kt');

/** A Python function whose parameter a variable of the same name takes the place of. */
const pythonCart = defineFixture('python-cart-column', async (repo) => {
	await repo.write('shop/cart.py', 'def total(items):\n    return 0\n');
	await repo.commit('Add the cart');
	await repo.write(
		'shop/cart.py',
		['def total(items):', '    items = sorted(items)', '    return items[0]', ''].join('\n')
	);
});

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
		await expect
			.poll(async () => value(await client.findDefinition(id, receipt)).index)
			.toEqual({ kind: 'ready' });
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

	it('take where on the line a name is written, and refuse a column that is no whole number from 0', async () => {
		const repo = await useFixture(pythonCart);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		const items = {
			version,
			side: 'new' as const,
			path: path('shop/cart.py'),
			line: lineNumberOf(2),
			name: value(parseCodeName('items'))
		};
		const firstOf = async (query: typeof items & { column?: TextColumn }) => {
			const found = value(await client.findDefinition(id, query)).found;
			return found.kind === 'found'
				? found.candidates.map((c) => `${c.kind} ${String(c.first)}`)
				: [];
		};
		// The variable assigned on the line, unless the name is the one in its value, the parameter.
		expect(await firstOf(items)).toEqual(['variable 2']);
		expect(await firstOf({ ...items, column: value(parseTextColumn(19)) })).toEqual([
			'parameter 1'
		]);

		const auth = { authorization: `Bearer ${daemon.token}` };
		for (const column of ['-1', '1.5', 'x']) {
			const refused = await rawRequest(daemon.port, {
				path: `/api/diffs/${id}/definition?version=1&side=new&path=shop/cart.py&line=2&name=items&column=${column}`,
				headers: auth
			});
			expect(refused.status).toBe(400);
			expect(JSON.parse(refused.body)).toEqual({
				error: {
					kind: 'BadRequest',
					message:
						'diff delver could not read this request (column: is not a whole number). Reload the page and try again.'
				}
			});
		}
	});

	it('give the colours of Declarations changed for a version, and refuse a version there is not', async () => {
		const repo = await useFixture(kotlinToExplore);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;

		const coloured = value(await client.readDeclarationColours(id, version));
		const checkout = coloured.files.find((file) => file.path === CHECKOUT);
		expect(checkout?.rows.length).toBeGreaterThan(0);
		expect(checkout?.rows.some((row) => row.header.some((run) => run.kind === 'keyword'))).toBe(
			true
		);

		const refused = await rawRequest(daemon.port, {
			path: `/api/diffs/${id}/declarations/colours?version=9`,
			headers: { authorization: `Bearer ${daemon.token}` }
		});
		expect(refused.status).toBe(409);
		expect(JSON.parse(refused.body)).toEqual({
			error: {
				kind: 'VersionNotFound',
				message:
					'This Delve has no version 9: its newest is version 1, so nothing was changed. Reload the page to see the current version, then do it again there.'
			}
		});
	});

	it('remember the rows of Declarations changed read, by the token each is sent with', async () => {
		const repo = await useFixture(kotlinToExplore);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;

		const rows = async () =>
			value(await client.readDeclarations(id, { version, view: 'sections' })).parts.flatMap(
				(part) => part.rows
			);
		const before = await rows();
		expect(before.length).toBeGreaterThan(1);
		expect(before.every((row) => !row.read)).toBe(true);
		expect(new Set(before.map((row) => row.token)).size).toBe(before.length);

		const [first, ...rest] = before;
		if (first === undefined) throw new Error('No rows.');
		expect(value(await client.markDeclarationsRead(id, { tokens: [first.token] }))).toEqual({
			read: true
		});
		const after = await rows();
		expect(after.find((row) => row.token === first.token)?.read).toBe(true);
		expect(after.filter((row) => row.read)).toHaveLength(1);
		expect(rest.every((row) => after.find((r) => r.token === row.token)?.read === false)).toBe(
			true
		);

		// Unticking is repeatable, and keeps the other read rows of the Delve.
		value(await client.markDeclarationsRead(id, { tokens: rest.map((row) => row.token) }));
		for (let attempt = 0; attempt < 2; attempt += 1) {
			expect(
				value(await client.markDeclarationsRead(id, { tokens: [first.token], read: false }))
			).toEqual({ read: false });
		}
		expect((await rows()).filter((row) => !row.read)).toEqual([first]);

		const refused = await rawRequest(daemon.port, {
			method: 'POST',
			path: `/api/diffs/${id}/declarations/read`,
			headers: {
				authorization: `Bearer ${daemon.token}`,
				'content-type': 'application/json'
			},
			body: JSON.stringify({ tokens: ['not a token'] })
		});
		expect(refused.status).toBe(400);
	});
});
