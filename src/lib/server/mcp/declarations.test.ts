/**
 * `get_diff` starts each file in a language with a pack with its
 * Declarations changed (DESIGN 7.1, 8.7), one line each with its state, its
 * header and its change lines, which assign takes; a file with none starts
 * as before.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import { tempDirectory, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { kotlinShop } from '../../../../tests/support/kotlin-fixtures.ts';
import { mcpOverHttp, reportIn } from '../../../../tests/support/mcp-client.ts';

describe('declarations changed in get_diff', () => {
	it('starts each Kotlin file with its declarations changed, whose lines assign takes', async () => {
		const repo = await useFixture(kotlinShop);
		const daemon = await testDaemon({ dataDirectory: await tempDirectory() });
		const session = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => session.close());
		const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
		const diff = await session.call('get_diff', {
			report,
			files: ['src/main/kotlin/shop/Cart.kt']
		});
		const start = diff.text.slice(diff.text.indexOf('## '), diff.text.indexOf('\n@@ h1'));
		expect(start).toMatchInlineSnapshot(`
			"## src/main/kotlin/shop/Cart.kt
			modified
			Declarations changed (found by diff delver from the code; not every change is a declaration):
			- Signature changed: fun total(discount: Discount? = null): Money, in class Cart; was: fun total(): Money (+4,+6,-4,-6)
			- Changed: fun count(): Int, in class Cart (+9,-9)
			- Removed: fun isEmpty(): Boolean, in class Cart (-11)
			- Renamed from clear: fun emptied(): Cart, in class Cart (+11)
			- Added: fun add(item: Item): Cart, in class Cart (+13)"
		`);

		// The lines a row gives are labels assign takes.
		const row = /- Added: fun add\(item: Item\): Cart, in class Cart \((?<lines>[^)]+)\)/u.exec(
			diff.text
		);
		const lines = row?.groups?.['lines'];
		expect(lines).toBeDefined();
		const sections = await session.call('upsert_sections', {
			report,
			version: 1,
			sections: [{ id: 'cart', title: 'Cart' }]
		});
		expect(sections.refused).toBe(false);
		const assigned = await session.call('assign', {
			report,
			version: 1,
			items: [{ file: 'src/main/kotlin/shop/Cart.kt', lines, section: 'cart' }]
		});
		expect(assigned.refused).toBe(false);
	});
});
