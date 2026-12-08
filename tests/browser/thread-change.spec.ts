/**
 * A thread's change (DESIGN 6.5) in the dock, in the journey browser: the
 * dock is kept across versions, so a change read for one version is put
 * away once the page shows the next, and read again for it when asked; and
 * one on a line the change removes is drawn against what the next version
 * has in its place, with what became of it.
 */
import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

const cart = (body: string): string =>
	`export function total(items: number[]): number {\n${body}\n}\n`;

async function update(page: Page): Promise<void> {
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await page.getByRole('button', { name: 'Update', exact: true }).click();
}

test('a change read for one version is put away once the page shows the next', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);

		// Review 1 flags cart.ts's line 2; version 2 rewrites it.
		await page
			.getByRole('article', { name: 'src/cart.ts' })
			.getByRole('button', { name: /line 2, after/ })
			.focus();
		await page.keyboard.press('f');
		await page.getByRole('button', { name: 'Finish review' }).first().click();
		await page.getByRole('button', { name: 'Finish and copy' }).click();
		await expect(page.getByText(/Review 1/).first()).toBeVisible();
		await repo.write('src/cart.ts', cart('\treturn items.reduce((sum, item) => sum + item, 1);'));
		await update(page);

		const dock = page.getByRole('region', { name: 'Your review' });
		const show = dock.getByRole('button', { name: /^Show the change to / });
		const hide = dock.getByRole('button', { name: /^Hide the change to / });
		const change = dock.getByRole('table', {
			name: 'As it was in version 1, against this version'
		});
		await show.click();
		await expect(change).toContainText('return items.reduce((sum, item) => sum + item, 0);');
		await expect(change).toContainText('return items.reduce((sum, item) => sum + item, 1);');
		await expect(hide).toBeFocused();

		// Version 3 rewrites it again: what was read for version 2 is put away.
		await repo.write('src/cart.ts', cart('\treturn items.reduce((sum, item) => sum + item, 2);'));
		await update(page);
		await expect(page.getByRole('article', { name: 'src/cart.ts' })).toContainText('sum + item, 2');
		await expect(change).toHaveCount(0);
		await expect(hide).toHaveCount(0);
		// Asked again, it is read for version 3.
		await show.click();
		await expect(change).toContainText('return items.reduce((sum, item) => sum + item, 2);');
	} finally {
		await world.close();
	}
});

test('a flag on a removed line is drawn against what this version has in its place', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);

		// Review 1 flags the line cart.ts's change removes; version 2 keeps it after all.
		await page
			.getByRole('article', { name: 'src/cart.ts' })
			.getByRole('button', { name: /line 2, before/ })
			.focus();
		await page.keyboard.press('f');
		await page.getByRole('button', { name: 'Finish review' }).first().click();
		await page.getByRole('button', { name: 'Finish and copy' }).click();
		await expect(page.getByText(/Review 1/).first()).toBeVisible();
		await repo.write('src/cart.ts', cart('\t// Counts the items.\n\treturn items.length;'));
		await update(page);

		const dock = page.getByRole('region', { name: 'Your review' });
		await dock.getByRole('button', { name: /^Show the change to / }).click();
		const change = dock.getByRole('table', {
			name: 'As it was in version 1, against what this version has in its place'
		});
		await expect(change).toContainText('// Counts the items.');
		await expect(change).toContainText('return items.length;');
		await expect(change).toHaveAccessibleDescription('In this version: 1 line no longer removed.');
	} finally {
		await world.close();
	}
});
