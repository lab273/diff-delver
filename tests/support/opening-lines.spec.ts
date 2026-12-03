import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from './journey-world.ts';

// Lines still being opened when the reader goes to a comment among them are
// waited for, not said to be unavailable. Their answer is held, so it is late.
test('going to a comment in unchanged lines still being opened waits for them', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		const showAll = file.getByRole('button', { name: 'Show all 8 unchanged lines above' });
		const comment = file.getByRole('article', { name: 'Your comment on After, line 3' });

		// A comment on an unchanged line, which is folded away again when the page is loaded again.
		await showAll.click();
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 3, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 3', exact: true }).click();
		const box = page.getByRole('form', { name: 'New comment on After, line 3', exact: true });
		await box.getByRole('textbox', { name: 'Comment' }).fill('Among the unchanged lines.');
		await box.getByRole('button', { name: 'Save comment', exact: true }).click();
		await expect(comment).toBeVisible();
		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(comment).toHaveCount(0);

		const release = Promise.withResolvers<undefined>();
		const asked = Promise.withResolvers<undefined>();
		await page.route('**/api/diffs/*/lines?*', async (route) => {
			asked.resolve(undefined);
			await release.promise;
			await route.continue();
		});
		await showAll.click();
		await asked.promise;
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		await page
			.getByRole('region', { name: 'Draft comments' })
			.getByRole('button', { name: 'Go to its lines: src/lexer.ts, After, line 3' })
			.click();
		const unavailable = page.getByText('Those lines could not be shown', { exact: false });
		// The page has gone to the file, and had frames enough to say what it would of the lines.
		await expect(file.first()).toBeInViewport();
		await page.evaluate(
			() =>
				new Promise((done) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							done(0);
						});
					});
				})
		);
		await expect(unavailable).toHaveCount(0);
		release.resolve(undefined);
		await expect(comment).toBeInViewport();
		await expect(unavailable).toHaveCount(0);
	} finally {
		await world.close();
	}
});
