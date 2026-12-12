/**
 * For browser specs that measure where lines are drawn: waits for
 * Declarations changed above the files to be shown whole, which moves the
 * lines below it, so a line measured stays where it was measured.
 */
import { expect, type Page } from '@playwright/test';

/** Waits for Declarations changed to be shown, with nothing of it still coming. */
export async function declarationsShown(page: Page): Promise<void> {
	await expect(
		page.getByRole('region', { name: /^Declarations changed in / }).first()
	).toBeVisible();
	await expect(page.locator('[data-declarations][aria-busy="true"]')).toHaveCount(0);
	await expect(page.getByText('has not read the code of', { exact: false })).toHaveCount(0);
}
