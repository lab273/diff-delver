import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// Declarations changed on a narrow window, edge to edge as a file's lines
// are (DESIGN 8.7): its rows start where the lines' code starts, with line
// numbers shown, in one column and side by side, which is drawn from 50rem.

test.use({ viewport: { width: 880, height: 900 } });

/** How far the panel's first row, and the first line's code under it, start from the left. */
async function starts(page: Page): Promise<{ row: number; code: number }> {
	const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
	const row = await panel.locator('li.row:not(.nested)').first().boundingBox();
	const code = await page
		.getByRole('article', { name: 'src/main/kotlin/shop/Cart.kt' })
		.locator('td.code')
		.first()
		.boundingBox();
	return { row: row?.x ?? Number.NaN, code: code?.x ?? Number.NaN };
}

async function choose(page: Page, group: string | undefined, name: string): Promise<void> {
	await page.getByRole('button', { name: /^View/ }).click();
	const menu = group === undefined ? page : page.getByRole('group', { name: group, exact: true });
	await menu.getByRole('menuitemradio', { name, exact: true }).click();
	await page.keyboard.press('Escape');
}

test('with line numbers shown, a panel’s rows start where the code starts, in one column and side by side', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin');
		await page.goto((await world.command([], shop)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await choose(page, 'Line numbers', 'Shown');
		await expect(page.locator('html[data-line-numbers="shown"]')).toHaveCount(1);
		// The panel takes the layout a moment after the lines: each comparison waits for it.
		await expect
			.poll(async () => {
				const at = await starts(page);
				return Math.abs(at.row - at.code);
			})
			.toBeLessThan(1);
		const unified = await starts(page);

		await choose(page, undefined, 'Side by side');
		await expect(page.locator('td.side-start').first()).toBeVisible();
		await expect
			.poll(async () => {
				const at = await starts(page);
				return Math.abs(at.row - at.code);
			})
			.toBeLessThan(1);
		await expect.poll(async () => (await starts(page)).code).toBeLessThan(unified.code);
	} finally {
		await world.close();
	}
});
