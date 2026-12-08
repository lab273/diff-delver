import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// A shortcut held down that puts the keyboard in a field, as `/`, `v` and `t` do, opens
// it once and types nothing there: the presses the held key repeats are dropped.

/** Holds `key` down for a few repeats, as a key held a moment does, then lets it go. */
async function hold(page: Page, key: string): Promise<void> {
	// Playwright marks every press after the first of a key not yet let go as a repeat.
	for (let press = 0; press < 6; press++) await page.keyboard.down(key);
	await page.keyboard.up(key);
}

async function expectOpenedEmpty(field: Locator): Promise<void> {
	await expect(field).toBeFocused();
	await expect(field).toHaveValue('');
}

test('a held shortcut opens its field once and types nothing into it', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('shop');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toBeAttached();

		await hold(page, '/');
		const search = page.getByRole('search', { name: 'Search the diff' });
		await expectOpenedEmpty(search.getByRole('searchbox'));
		// Typed afterwards, the same key goes in as any other.
		await page.keyboard.press('/');
		await expect(search.getByRole('searchbox')).toHaveValue('/');
		await page.keyboard.press('Escape');
		await expect(search).toBeHidden();

		await hold(page, 'v');
		await expectOpenedEmpty(page.getByRole('textbox', { name: /^Your overall review/ }));
		await page.keyboard.press('Escape');

		await hold(page, 't');
		await expectOpenedEmpty(page.getByRole('combobox', { name: 'File name or path' }));
		await page.keyboard.press('Escape');
	} finally {
		await world.close();
	}
});
