/**
 * The dock's line on a phone (DESIGN 8.6): put away, it stays one row however
 * much it has to say. What it counts is said shortly and cut short, and in full
 * in the open dock, so the way on, here "Start reviewing", is never pushed onto a row
 * of its own or cut short, and the bars and the line take as little of the
 * screen as they can. Its words are still all there for a screen reader.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

const lineButton = (part: Locator, line: number) =>
	part.getByRole('button', {
		name: new RegExp(`^Comment on, flag or ask about line ${String(line)}, after`)
	});

async function ready(page: Page): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test('the dock’s line stays one row on a phone, with its way on whole', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('shop');
		await page.goto((await world.command([], directory)).address);
		await ready(page);
		const discount = page.getByRole('article', { name: 'src/discount.ts' });
		const dock = page.getByRole('region', { name: 'Your review' });
		const toggle = dock.getByRole('button', { name: 'Your review', exact: true });

		// Review 1: a comment on line 4, finished.
		await lineButton(discount, 4).click();
		await page.getByRole('button', { name: 'Comment on After, line 4', exact: true }).click();
		await page.keyboard.type('What happens with a code nobody knows?');
		await page.keyboard.press('Control+Enter');
		await expect(discount.getByText('What happens with a code nobody knows?')).toBeVisible();
		await toggle.click();
		await page.getByRole('button', { name: 'Finish and copy', exact: true }).click();
		await expect(page.getByText('Review 1 finished', { exact: false })).toBeVisible();
		await toggle.click();

		// A private draft is still pending even without a saved comment for review 2.
		await lineButton(discount, 1).click();
		await page.getByRole('button', { name: 'Comment on After, line 1', exact: true }).click();
		await page.keyboard.type('Check this again.');
		await toggle.click();
		await expect(dock).toContainText('Review 1 complete. Private draft in progress.');
		await toggle.click();
		await discount.getByRole('button', { name: 'Discard', exact: true }).click();

		// The author changes the code; the reviewer updates, replies to the earlier
		// comment and flags a line, so the line has a lot to say.
		const repo = GitRepo.open(absolutePath(directory));
		const text = await readFile(join(directory, 'src/discount.ts'), 'utf8');
		await repo.write('src/discount.ts', text.replace('sum * (1 -', 'sum * (1.0 -'));
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await page.getByRole('button', { name: 'Update', exact: true }).click();
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);
		const earlier = page.getByRole('article', { name: /^Comment from review 1/ });
		await earlier.getByRole('button', { name: /^Reply to the comment from review 1/ }).click();
		await page.keyboard.type('Thanks, that answers it.');
		await page.keyboard.press('Control+Enter');
		await expect(earlier.getByRole('article', { name: /^Your reply/ })).toBeVisible();
		await lineButton(discount, 1).click();
		await page.getByRole('button', { name: /^Flag .* to look at again$/ }).click();
		await expect(dock).toContainText('1 flag and 1 reply');
		await expect(dock).toContainText('1 earlier comment open');

		await page.evaluate(() => {
			window.scrollTo(0, 0);
		});
		const action = dock.getByRole('button', { name: 'Start reviewing', exact: true });
		await expect(action).toBeVisible();
		const line = await dock.boundingBox();
		const head = await toggle.boundingBox();
		const actionBox = await action.boundingBox();
		if (line === null || head === null || actionBox === null) throw new Error('Not drawn.');

		// One row: the action is beside the toggle, not under it, and the line is no
		// taller than a row, a tap target's on a touch screen, with its padding and border.
		expect(Math.abs(actionBox.y + actionBox.height / 2 - (head.y + head.height / 2))).toBeLessThan(
			2
		);
		expect(line.height).toBeLessThanOrEqual(head.height + 9.5);
		// What it counts is said shortly.
		await expect(dock.getByText('1 open', { exact: true })).toBeVisible();
		// The full words are only read out, taking no room.
		const full = await dock.getByText('1 earlier comment open', { exact: true }).boundingBox();
		expect(full?.width ?? 0).toBeLessThanOrEqual(1);
		// The action is whole, within the window, and its words are not cut short.
		expect(actionBox.x + actionBox.width).toBeLessThanOrEqual(390);
		expect(await action.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
		// Nothing reaches past the window.
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
		// The toggle is described by the line in full, so a reader who Tabs on to the
		// way on has heard it.
		await expect(toggle).toHaveAccessibleDescription(/1 flag and 1 reply.*1 earlier comment open/);

		// On the narrowest phones still one row, with the way on whole.
		await page.setViewportSize({ width: 320, height: 640 });
		const narrowHead = await toggle.boundingBox();
		const narrowAction = await action.boundingBox();
		if (narrowHead === null || narrowAction === null) throw new Error('Not drawn.');
		expect(
			Math.abs(narrowAction.y + narrowAction.height / 2 - (narrowHead.y + narrowHead.height / 2))
		).toBeLessThan(2);
		expect(narrowAction.x + narrowAction.width).toBeLessThanOrEqual(320);
		expect(await action.evaluate((button) => button.scrollWidth <= button.clientWidth)).toBe(true);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		await toggle.click();
		await expect(dock.getByRole('button', { name: 'Comments', exact: true })).toBeInViewport();
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
		await page.setViewportSize({ width: 390, height: 844 });

		// Open, the dock says all of it in full.
		await expect(dock.getByRole('heading', { name: /^Draft comments: .*1 flag/ })).toBeVisible();
		await expect(dock.getByRole('heading', { name: /^From earlier reviews/ })).toBeVisible();
		const pageTop = await page.evaluate(() => window.scrollY);
		await dock.getByRole('button', { name: 'Comments', exact: true }).click();
		const comments = dock.getByRole('heading', { name: /^Draft comments/ });
		await expect(comments).toBeFocused();
		await expect(comments).toBeInViewport();
		await dock.getByRole('button', { name: 'Overview', exact: true }).click();
		const editor = dock.getByRole('textbox', { name: 'Your overall review' });
		await expect(editor).toBeFocused();
		await expect(editor).toBeInViewport();
		expect(await page.evaluate(() => window.scrollY)).toBe(pageTop);
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
	} finally {
		await world.close();
	}
});
