import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// J8 reopens a Delve whose overall review was refused as closed. A comment's
// box refused so says why only until the page reads the Delve open again,
// keeps its words and saves them when Save is pressed, never by itself.
test('a comment refused because the Delve was closed stops saying so once it is reopened', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('shop');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toBeAttached();
		const line = page
			.getByRole('button', { name: /^Comment on, flag or ask about line \d+, after$/ })
			.first();
		await line.scrollIntoViewIfNeeded();
		await line.focus();
		await page.keyboard.press('c');
		const box = page.locator('form[data-writing-comment]');
		await box.getByRole('textbox', { name: 'Comment' }).fill('Check the rounding.');

		// Another tab closes it before this page learns it.
		const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
		const post = (action: string) =>
			page.evaluate(
				async (to) =>
					(
						await fetch(to, {
							method: 'POST',
							headers: { accept: 'application/json', 'content-type': 'application/json' }
						})
					).status,
				`/api/diffs/${id}/${action}`
			);
		expect(await post('close')).toBe(200);
		await box.getByRole('button', { name: 'Save comment' }).click();
		const refusal = box.getByRole('alert');
		await expect(refusal).toContainText('closed');

		// Coming back to the page, it learns it was closed; reopened, the refusal goes.
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await expect(box.getByText('This Delve is closed, so nothing can be saved.')).toBeVisible();
		await page.getByRole('button', { name: 'This Delve is closed' }).click();
		await page.getByRole('button', { name: 'Reopen', exact: true }).click();
		await expect(page.getByRole('button', { name: 'This Delve is closed' })).toBeHidden();
		await expect(box.getByRole('textbox', { name: 'Comment' })).toHaveValue('Check the rounding.');
		await expect(box.getByText('This Delve is closed, so nothing can be saved.')).toBeHidden();
		// Read once the page shows it open, as the box may be drawn again meanwhile.
		expect(await box.innerText()).not.toContain('closed');
		await expect(refusal).toHaveCount(0);
		await box.getByRole('button', { name: 'Save comment' }).click();
		await expect(box).toBeHidden();
		await expect(page.getByText('Check the rounding.').first()).toBeVisible();
	} finally {
		await world.close();
	}
});
