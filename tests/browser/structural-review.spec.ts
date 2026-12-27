import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('structural review is opt-in, stays usable while Kotlin indexes, and shares marks with the diff', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('kotlin');
		const region = page.getByRole('region', { name: 'Structural review' });
		const toggle = async () => {
			await page.getByRole('button', { name: /^View/ }).click();
			await page.getByRole('menuitemcheckbox', { name: /Structural review/ }).click();
		};
		const requests: string[] = [];
		await page.route('**/structure?*', async (route) => {
			requests.push(route.request().url());
			const response = await route.fetch();
			const real: unknown = await response.json();
			if (typeof real !== 'object' || real === null || !('packages' in real))
				throw Error('No structure');
			await route.fulfill({
				response,
				json: { ...real, analysis: { phase: 'indexing', percent: 38, links: [] } }
			});
		});
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(region).toHaveCount(0);
		expect(requests).toHaveLength(0);
		await toggle();
		await expect(region).toContainText('Indexing Kotlin 38%');
		const tree = region.getByRole('navigation', { name: 'Package tree' });
		await expect(tree).toBeVisible();
		await region.locator('.entry').getByRole('button', { name: /shop/ }).first().click();
		await region
			.locator('.entry')
			.getByRole('button', { name: /Cart.kt/ })
			.click();
		await expect(region.getByRole('button', { name: /total.*Signature changed/ })).toBeVisible();
		await page.setViewportSize({ width: 370, height: 740 });
		await expect(tree).toBeHidden();
		await expect(region.getByRole('button', { name: 'View line diff' })).toBeVisible();
		await region.getByRole('checkbox', { name: /Cart.kt/ }).check();
		await expect(region.getByRole('checkbox', { name: /Cart.kt/ })).toBeChecked();
		await page.unrouteAll({ behavior: 'wait' });
		await page.reload();
		await expect(region).toContainText('Kotlin LSP off');
		await region.locator('.entry').getByRole('button', { name: /shop/ }).first().click();
		await expect(region.getByRole('checkbox', { name: /Cart.kt/ })).toBeChecked();
		await toggle();
		await expect(region).toHaveCount(0);
	} finally {
		await world.close();
	}
});
