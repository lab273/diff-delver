/**
 * The words a rewritten line changed (DESIGN 8.3): a removed line and the
 * added line beside it mark the words each removed and added, in one column
 * and side by side alike, and with white space hidden, a change of white
 * space alone is not marked.
 */
import { expect, test, type Locator } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('marks the words a rewritten line changed, in one column and side by side', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	const world = await makeJourneyWorld();
	try {
		// tools/total.ts: lines 2 to 6 re-indented with tabs, and `return sum;`
		// becoming `return Math.round(sum);`.
		const directory = await world.repository('reading');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const wordsIn = (cell: Locator, kind: 'ins' | 'del') =>
			cell.locator(`${kind}.changed-word`).allTextContents();
		const code = (table: Locator, text: string) =>
			table.locator('td.code').filter({ hasText: text });

		const unified = page.getByRole('table', { name: 'Lines of tools/total.ts', exact: true });
		await expect(unified).toBeVisible();
		// White space shown: the new indentation is marked too.
		await expect
			.poll(() => wordsIn(code(unified, 'Math.round'), 'ins'))
			.toEqual(['\t', 'Math.round(', ')']);
		await expect.poll(() => wordsIn(code(unified, 'return sum;'), 'del')).toEqual(['  ']);
		await expect.poll(() => wordsIn(code(unified, 'let sum').last(), 'ins')).toEqual(['\t']);

		// White space hidden: only the words.
		await page.keyboard.press('w');
		await expect(
			page.getByRole('button', { name: 'View: filtered, white-space changes hidden' })
		).toBeVisible();
		await expect
			.poll(() => wordsIn(code(unified, 'Math.round'), 'ins'))
			.toEqual(['Math.round(', ')']);
		await expect.poll(() => wordsIn(code(unified, 'return sum;'), 'del')).toEqual([]);

		await page.keyboard.press('s');
		const split = page.getByRole('table', { name: 'Lines side by side of tools/total.ts' });
		await expect(split).toBeVisible();
		await expect
			.poll(() => wordsIn(code(split, 'Math.round'), 'ins'))
			.toEqual(['Math.round(', ')']);
		await expect.poll(() => wordsIn(code(split, 'return sum;'), 'del')).toEqual([]);
		// Code keeps its colours inside a marked word.
		await expect(
			code(split, 'Math.round').locator('ins.changed-word [class^="code-"]')
		).not.toHaveCount(0);
	} finally {
		await world.close();
	}
});
