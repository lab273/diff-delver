import { expect, test } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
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
		const packages = Promise.withResolvers<undefined>();
		await page.route('**/structure?*', async (route) => {
			requests.push(route.request().url());
			await packages.promise;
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
		const tree = region.getByRole('navigation', { name: 'Package tree' });
		try {
			await expect(region).toContainText('Reading packages');
			await expect(tree).toHaveCount(0);
		} finally {
			packages.resolve(undefined);
		}
		await expect(region).toContainText('Indexing Kotlin 38%');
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
				{ file: 'src/main/kotlin/shop/Cart.kt', lines: '+13', section: 'cart', role: 'test' },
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
		await region
			.locator('.entry')
			.getByRole('button', { name: /Cart.kt/ })
			.click();
		for (const role of ['Code', 'Tests']) {
			await expect(region.getByRole('button', { name: role + ' · View line diff' })).toBeVisible();
			await expect(region.getByRole('checkbox', { name: 'Cart.kt · ' + role })).toBeVisible();
		}
		await region.getByRole('button', { name: '← shop' }).click();
		const box = region.getByRole('checkbox', { name: / · shop$/ });
		await box.check();
		await expect(box).toBeChecked();
		await expect(box).not.toHaveAttribute('aria-busy', 'true');
		await sections.selectOption({ label: 'Receipts' });
		await expect(box).not.toBeChecked();
		expect(marks).toHaveLength(3);
		expect(marks.join(' ')).toContain('Discount.kt');
		expect(marks.join(' ')).toContain('Cart.kt');
	} finally {
		await world.close();
	}
});

test('compare packages keeps multiple scopes open, counts direct declarations and offers Kotlin setup', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('kotlin');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'src/main/kotlin/shop/model/Stock.kt',
			'package shop.model\nclass Stock\nfun reserve() = true\n'
		);
		await repo.write(
			'src/main/kotlin/shop/model/local/Entry.kt',
			'package shop.model.local\nclass Entry\n'
		);
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await page.getByRole('button', { name: /^View/ }).click();
		await page.getByRole('menuitemcheckbox', { name: /Structural review/ }).click();
		const region = page.getByRole('region', { name: 'Structural review' });
		await expect(region.getByText('Structure ready')).toBeVisible();
		await expect(region.locator('.entry')).toContainText('5 new types');
		await region.getByRole('button', { name: 'Compare packages' }).click();
		const groups = region.locator('.package');
		await expect(groups).toHaveCount(3);
		const shop = groups.filter({ has: page.getByText('shop', { exact: true }) });
		const model = groups.filter({ has: page.getByText('shop.model', { exact: true }) });
		await expect(model.getByText('1 new type', { exact: true })).toBeVisible();
		await expect(model.getByText('1 new function', { exact: true })).toBeVisible();
		await shop.getByRole('button', { expanded: false }).click();
		await model.getByRole('button', { expanded: false }).click();
		const cart = shop.locator('.class-heading').filter({ hasText: 'class Cart' });
		await expect(cart).toContainText('1 new function');
		await expect(cart).toContainText('2 edited');
		await expect(cart).toContainText('1 renamed');
		await expect(cart).toContainText('1 removed');
		await page.setViewportSize({ width: 360, height: 780 });
		await region.getByRole('button', { name: 'Only expanded (2)' }).click();
		await expect(groups).toHaveCount(2);
		await expect(cart).toBeVisible();
		await expect(model.getByRole('button', { name: /reserve.*Added/ })).toBeVisible();
		await region.getByRole('button', { name: 'Set up Kotlin LSP' }).click();
		await expect(region.getByRole('button', { name: 'Copy command' })).toBeVisible();
		await expect(region.locator('pre')).toHaveText(
			/^node scripts\/kotlin-review\.ts --snapshot ~\/data kotlin-shop-[a-f0-9]+ [a-f0-9]{32}$/
		);
		expect(await region.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
		await region.getByRole('button', { name: 'Browse' }).click();
		await region.getByRole('button', { name: 'Compare packages' }).click();
		await expect(cart).toBeVisible();
		await model.getByRole('button', { expanded: true }).click();
		await shop.getByRole('button', { expanded: true }).click();
		await expect(groups).toHaveCount(3);
	} finally {
		await world.close();
	}
});

test('a split file lists declarations once and keeps its reading steps independently reviewable', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const { address } = await world.command([], await world.repository('shop'));
		const report = new URL(address).pathname.split('/').at(-1);
		const base = { report, version: 1 };
		await world.agentCall('upsert_sections', {
			...base,
			sections: [{ id: 'cart', title: 'Cart', summary: 'Apply discounts.' }]
		});
		const file = 'src/cart.ts';
		await world.agentCall('assign', { ...base, items: [{ file, section: 'cart' }] });
		await world.agentCall('set_reading_order', {
			...base,
			section: 'cart',
			steps: [{ file, lines: '-3..-4,+4..+6' }, { file }]
		});
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await page.getByRole('button', { name: /^View/ }).click();
		await page.getByRole('menuitemcheckbox', { name: /Structural review/ }).click();
		const region = page.getByRole('region', { name: 'Structural review' });
		await region.getByRole('combobox', { name: 'Review section' }).selectOption({ label: 'Cart' });
		await region.getByRole('button', { name: 'Compare packages' }).click();
		await region.locator('.package').getByRole('button', { expanded: false }).click();
		const total = region.getByRole('button', { name: /function total/ });
		await expect(total).toBeVisible();
		const step = region.getByRole('checkbox', { name: /cart.ts · Step 1/ });
		await step.check();
		await expect(step).toBeChecked();
		await expect(region.getByRole('checkbox', { name: /cart.ts · Step 2/ })).not.toBeChecked();
		await region.getByRole('button', { name: 'Browse' }).click();
		await region.locator('.entry').getByRole('button', { name: /src/ }).click();
		await region
			.locator('.entry')
			.getByRole('button', { name: /cart.ts/ })
			.click();
		await expect(step).toBeChecked();
		await expect(total).toBeVisible();
	} finally {
		await world.close();
	}
});
