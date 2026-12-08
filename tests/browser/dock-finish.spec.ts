/**
 * Finish review in the dock's line (DESIGN 8.6): while the dock is open and Finish
 * and copy can be seen in it, the line leaves Finish review out, one way to it at
 * a time; once its body is scrolled past finishing, the line offers it again.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

const lineButton = (part: Locator, line: number) =>
	part.getByRole('button', {
		name: new RegExp(`^Comment on, flag or ask about line ${String(line)}, after`)
	});

async function ready(page: Page): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

// A wide window, where the line has no next step in Finish review's place, with
// comments enough beside finishing to scroll the dock's body.
test.use({ viewport: { width: 1280, height: 700 } });

test('the line offers Finish review again once finishing is scrolled out of view', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('shop');
		await page.goto((await world.command([], directory)).address);
		await ready(page);
		const discount = page.getByRole('article', { name: 'src/discount.ts' });
		const dock = page.getByRole('region', { name: 'Your review' });
		const toggle = dock.getByRole('button', { name: 'Your review', exact: true });

		const cart = page.getByRole('article', { name: 'src/cart.ts' });
		for (const [part, line] of [
			[discount, 1],
			[discount, 3],
			[discount, 4],
			[discount, 5],
			[cart, 1],
			[cart, 4],
			[cart, 5],
			[cart, 6]
		] as const) {
			await lineButton(part, line).click();
			await page
				.getByRole('button', { name: `Comment on After, line ${String(line)}`, exact: true })
				.click();
			await page.keyboard.type(`A comment on line ${String(line)}.`);
			await page.keyboard.press('Control+Enter');
			await expect(part.getByText(`A comment on line ${String(line)}.`)).toBeVisible();
		}

		await toggle.click();
		const finish = dock.getByRole('button', { name: 'Finish and copy', exact: true });
		const lineFinish = dock.getByRole('button', { name: 'Finish review', exact: true });
		await expect(finish).toBeInViewport();
		await expect(lineFinish).toHaveCount(0);

		const body = dock.locator('[data-footer-body]');
		await body.evaluate((element) => {
			element.scrollTop = element.scrollHeight;
		});
		await expect(finish).not.toBeInViewport();
		await expect(lineFinish).toBeVisible();

		await lineFinish.click();
		await expect(finish).toBeFocused();
		await expect(lineFinish).toHaveCount(0);
	} finally {
		await world.close();
	}
});
