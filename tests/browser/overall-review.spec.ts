import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('overall review autosaves words typed while an earlier save is in flight', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	const release = Promise.withResolvers<undefined>();
	try {
		await page.clock.install({ time: 0 });
		await page.clock.pauseAt(60_000);
		const directory = await world.repository('shop');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toBeAttached();
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		const words = page.getByRole('textbox', { name: /^Your overall review/ });
		const finish = page.getByRole('button', { name: 'Finish and copy', exact: true });
		await expect(words).toBeVisible();
		const editor = await words.boundingBox();
		await words.fill('A saved beginning.');
		await page.clock.fastForward(600);
		await expect(finish).toBeEnabled();

		const firstSave = Promise.withResolvers<undefined>();
		await page.route(
			'**/overall',
			async (route) => {
				firstSave.resolve(undefined);
				await release.promise;
				await route.continue();
			},
			{ times: 1 }
		);
		await words.fill('The first words.');
		await page.clock.fastForward(600);
		await firstSave.promise;
		await expect(page.locator('form.overall').getByRole('status')).toHaveText('Saving…');
		expect(await words.boundingBox()).toEqual(editor);
		await expect(finish).toBeDisabled();
		await words.fill('The first words. One more thought.');
		release.resolve(undefined);
		// Only when the held save has finished is the next autosave scheduled.
		await expect(page.locator('form.overall')).toHaveAttribute('aria-busy', 'false');
		await page.clock.fastForward(600);
		const dock = page.getByRole('region', { name: 'Your review' });
		await expect(dock.getByText('Not saved', { exact: true })).toBeHidden();
		await expect(finish).toBeEnabled();
		await expect(dock.getByText('Draft saved')).toBeVisible();
		expect(await words.boundingBox()).toEqual(editor);
		await page.reload();
		await expect(words).toHaveValue('The first words. One more thought.');
	} finally {
		release.resolve(undefined);
		await world.close();
	}
});
