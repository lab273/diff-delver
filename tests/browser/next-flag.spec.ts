import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// J6 walks `F` in one column. Side by side, an added line is beside the removed
// line it replaces, so flags are read in the rows drawn, not the unified order.
test('F goes to the flags side by side in the order their rows are drawn', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await page.keyboard.press('s');
		const file = page.getByRole('article', { name: 'src/pairs.ts' });
		await expect(
			file.getByRole('table', { name: 'Lines side by side of src/pairs.ts' })
		).toBeVisible();
		const line = (number: number, side: 'before' | 'after') =>
			file.getByRole('button', {
				name: `Comment on, flag or ask about line ${String(number)}, ${side}`,
				exact: true
			});
		const flag = (words: string) =>
			file.getByRole('article', { name: `Your flag on ${words}`, exact: true });

		// Lines 5 and 6 before are replaced by lines 5 to 7 after: rows (5, 5), (6, 6), (–, 7).
		for (const [number, side, words] of [
			[7, 'after', 'After, line 7'],
			[6, 'before', 'Before, line 6'],
			[5, 'after', 'After, line 5']
		] as const) {
			await line(number, side).scrollIntoViewIfNeeded();
			await line(number, side).focus();
			await page.keyboard.press('f');
			await expect(flag(words)).toBeVisible();
		}

		await line(5, 'after').focus();
		await page.keyboard.press('F');
		await expect(flag('After, line 5')).toBeFocused();
		// One column would read line 6 before above line 5 after, and go on to line 7 after.
		await page.keyboard.press('F');
		await expect(flag('Before, line 6')).toBeFocused();
		await page.keyboard.press('F');
		await expect(flag('After, line 7')).toBeFocused();
		await page.keyboard.press('F');
		await expect(flag('After, line 5')).toBeFocused();
		await expect(page.getByText('Back to the first flag.')).toBeVisible();
	} finally {
		await world.close();
	}
});
