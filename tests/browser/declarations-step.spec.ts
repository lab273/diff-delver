import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// The panel of Declarations changed as a step of reading (DESIGN 8.1, 8.7),
// beside what J0, J22 and J33 walk through: Tab passing through a panel does
// not read it, only being taken there and going on does; and once read, it
// stays read when the page is loaded again.

test('Tab through a panel leaves it unread; n from it reads it, and a reload keeps it read', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin');
		await page.goto((await world.command([], shop)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const outline = page.getByRole('complementary', { name: 'Outline' });
		const unread = outline.getByRole('link', { name: 'Declarations changed, not read' });
		const read = outline.getByRole('link', { name: 'Declarations changed, read' });
		const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
		await expect(unread).toBeVisible();

		// Tab into the panel's rows and on, into the first file: the panel is still to read.
		const first = panel.getByRole('button', { name: /Go to its lines$/ }).first();
		await first.focus();
		await expect(first).toBeFocused();
		const inFile = page.locator('article :focus');
		for (let presses = 0; presses < 5 && (await inFile.count()) === 0; presses += 1) {
			await page.keyboard.press('Tab');
		}
		await expect(inFile).toHaveCount(1);
		await expect(unread).toBeVisible();

		// Taken there from the outline, then n: it is read.
		await unread.click();
		await expect(panel).toBeFocused();
		await page.keyboard.press('n');
		await expect(read).toBeVisible();
		await expect(outline.getByText(/list of declarations/)).toHaveCount(0);

		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(read).toBeVisible();
	} finally {
		await world.close();
	}
});
