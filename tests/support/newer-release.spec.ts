/**
 * What the pages and the command say when a newer release of diff delver is
 * out (DESIGN 2, "Upgrades"), which no journey shows, since a journey's build
 * is no release and never asks: the daemon here is release 0.2.0, and the
 * stand-in GitHub names 0.3.0 (`release-stand-in.ts`). The words beside the
 * build and the Delve's More menu open one dialog with the command that
 * upgrades; on a phone the list's header keeps the words and the More menu
 * still has them; and the switch in the dialog stops the asking, which the
 * list of Delves offers to turn on again.
 */
import { expect, test } from '@playwright/test';
import { UPGRADE_COMMAND } from '../../src/lib/core/cli/upgrade.ts';
import { makeJourneyWorld } from './journey-world.ts';

test('a newer release is said quietly, opens the command that upgrades, and can be turned off', async ({
	page
}) => {
	const world = await makeJourneyWorld({ release: { running: '0.2.0', newest: '0.3.0' } });
	try {
		await world.releaseLooksAgain();
		const repo = await world.repository('feature-branch');
		const opened = await world.command([], repo);
		expect(opened.output).toContain(
			'diff delver 0.3.0 is out; this is 0.2.0. To move to it, see "Upgrading" in the README'
		);

		await page.goto(opened.address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		// In a Delve's bar, beside the build: a button the keyboard reaches.
		const bar = page.getByRole('banner');
		const words = bar.getByRole('button', { name: 'diff delver 0.3.0 is out', exact: true });
		await words.focus();
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: 'diff delver 0.3.0 is out' });
		await expect(dialog).toContainText(
			'This is diff delver 0.2.0. To move to 0.3.0, run this in a terminal:'
		);
		await expect(dialog.locator('code')).toHaveText(UPGRADE_COMMAND);
		await expect(
			dialog.getByRole('link', { name: 'What 0.3.0 brings, on GitHub' })
		).toHaveAttribute('href', 'https://github.com/lab273/diff-delver/releases/tag/v0.3.0');
		await expect(dialog.getByRole('checkbox', { name: 'Check for new releases' })).toBeChecked();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(words).toBeFocused();

		// On a phone the bar puts the build away; the More menu says it instead.
		await page.setViewportSize({ width: 390, height: 800 });
		await expect(words).toBeHidden();
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: 'diff delver 0.3.0 is out' }).click();
		await expect(dialog).toBeVisible();
		await dialog.getByRole('button', { name: 'Close' }).click();

		// The list's header keeps it at that width.
		await page.goto(new URL('/', page.url()).href);
		await expect(page.getByRole('heading', { level: 1, name: 'Your Delves' })).toBeVisible();
		const header = page
			.getByRole('banner')
			.getByRole('button', { name: 'diff delver 0.3.0 is out', exact: true });
		await expect(header).toBeVisible();
		await header.click();

		// Turned off, nothing is said of it, and the list offers to turn it on again.
		await dialog.getByRole('checkbox', { name: 'Check for new releases' }).uncheck();
		await expect(dialog).toContainText('diff delver no longer asks GitHub about new releases.');
		await expect(header).toBeHidden();
		await dialog.getByRole('button', { name: 'Close' }).click();
		const main = page.getByRole('main');
		await expect(main).toContainText('diff delver does not check for new releases.');
		const again = (await world.command([], repo)).output;
		expect(again).not.toContain('is out');

		await main.getByRole('button', { name: 'Check once a day' }).click();
		await expect(header).toBeVisible();
		await expect(main).not.toContainText('diff delver does not check for new releases.');
	} finally {
		await world.close();
	}
});
