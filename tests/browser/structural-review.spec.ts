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

test('reviewing a package includes separate tests but leaves the other section alone', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('kotlin');
		const { address } = await world.command([], repo);
		const report = new URL(address).pathname.split('/').at(-1);
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'receipt', title: 'Receipts', summary: 'Format receipts.' },
				{ id: 'cart', title: 'Cart', summary: 'Apply discounts.' }
			]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [
				{ file: 'src/main/kotlin/shop/Receipt.kt', section: 'receipt' },
				{ file: 'src/main/kotlin/shop/Cart.kt', section: 'cart' },
				{ file: 'src/main/kotlin/shop/Discount.kt', section: 'cart', role: 'test' }
			]
		});
		const marks: string[] = [];
		page.on('request', (r) => {
			if (r.url().endsWith('/reviewed')) marks.push(r.postData() ?? '');
		});
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await page.keyboard.press('T');
		await expect(page.getByRole('region', { name: 'Tests: Cart', exact: true })).toBeAttached();
		await page.getByRole('button', { name: /^View/ }).click();
		await page.getByRole('menuitemcheckbox', { name: /Structural review/ }).click();
		const region = page.getByRole('region', { name: 'Structural review' });
		const sections = region.getByRole('combobox', { name: 'Review section' });
		await sections.selectOption({ label: 'Cart' });
		await region.locator('.entry').getByRole('button', { name: /shop/ }).click();
		const title = region.getByRole('heading', { name: 'shop' });
		await expect(title).toBeFocused();
		await page.keyboard.press('r');
		await expect(title).toBeFocused();
		const box = region.getByRole('checkbox', { name: / · shop$/ });
		await box.check();
		await expect(box).toBeChecked();
		await expect(box).not.toHaveAttribute('aria-busy', 'true');
		await sections.selectOption({ label: 'Receipts' });
		await expect(box).not.toBeChecked();
		expect(marks).toHaveLength(2);
		expect(marks.join(' ')).toContain('Discount.kt');
		expect(marks.join(' ')).toContain('Cart.kt');
	} finally {
		await world.close();
	}
});
