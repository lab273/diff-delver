/**
 * Side by side on a window too narrow for two sides: the lines are drawn in
 * one column, nothing lost, and side by side again once the window is wide
 * enough, without the person's setting changing. Journeys keep one window
 * size each, so the change of size is tested here.
 */
import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('side by side falls back to one column on a narrow window, and comes back when it widens', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const sideBySide = page.getByRole('table', { name: 'Lines side by side of src/cart.ts' });
		const oneColumn = page.getByRole('table', { name: 'Lines of src/cart.ts', exact: true });
		await expect(oneColumn).toBeVisible();

		await page.keyboard.press('s');
		await expect(sideBySide).toBeVisible();
		await expect(page.getByText('Changes are shown side by side', { exact: false })).toHaveCount(1);
		const numbers = (table: typeof sideBySide, side: string) =>
			table.getByRole('button', {
				name: new RegExp(`^Comment on, flag or ask about line \\d+, ${side}$`)
			});
		const before = await numbers(sideBySide, 'before').count();
		const after = await numbers(sideBySide, 'after').count();
		expect(before).toBeGreaterThan(0);
		expect(after).toBeGreaterThan(0);

		await page.setViewportSize({ width: 390, height: 844 });
		await expect(oneColumn).toBeVisible();
		await expect(sideBySide).toHaveCount(0);
		// Each line is still there, with its number, on its own side.
		await expect(numbers(oneColumn, 'before')).toHaveCount(before);
		await expect(numbers(oneColumn, 'after')).toHaveCount(after);

		await page.setViewportSize({ width: 1280, height: 800 });
		await expect(sideBySide).toBeVisible();
		await expect(oneColumn).toHaveCount(0);
	} finally {
		await world.close();
	}
});
