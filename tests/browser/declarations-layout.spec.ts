import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// How the rows of Declarations changed are laid out (DESIGN 8.7), with what
// can be long: a row split between sections, however long their names, is
// listed in each and names neither, and nothing in a panel is cut off or runs
// past its edge, on a phone and on a wide window; and on a wide window
// the heading is drawn as a file's header is, as tall, at the same place and
// with its count at the right, and each row is its header, then its state and
// its file at the right, the states standing as one even column, as wide in
// every panel as "Signature changed" needs, every chip filling it, level with
// its header's first line, and what a move was from written under its chip,
// wrapping within the column, the chip said as "Moved from …"; and on a phone
// each row's state and file under its header at the right, what a move was
// from after its chip, on its line, and "and N more" starting where the
// heading does.

/** As long as the names an agent gives sections can be. */
const LONG =
	'Delete by ID finds its cascade and removes spatial rows inside the write, then the cart’s other changes';

/** The Kotlin shop sorted as J33 sorts it, the cart's section with a long name. */
async function sortTheShop(page: Page): Promise<JourneyWorld> {
	const world = await makeJourneyWorld();
	const shop = await world.repository('kotlin');
	const address = (await world.command([], shop)).address;
	const report = new URL(address).pathname.split('/').at(-1) ?? '';
	await world.agentCall('upsert_sections', {
		report,
		version: 1,
		sections: [
			{ id: 'discounts', title: 'A cart takes a discount', summary: 'Discounts.' },
			{ id: 'cart', title: LONG, summary: 'The cart.' },
			{ id: 'receipt', title: 'A receipt formats its own lines', summary: 'The receipt.' }
		]
	});
	await world.agentCall('assign', {
		report,
		version: 1,
		items: [
			{ file: 'src/main/kotlin/shop/Discount.kt', section: 'discounts' },
			{ file: 'src/main/kotlin/shop/Cart.kt', lines: '+4,-4', section: 'discounts' },
			{
				file: 'src/main/kotlin/shop/Cart.kt',
				lines: '+6,+9,+11,+13,-6,-9,-11,-13',
				section: 'cart'
			},
			{ file: 'src/main/kotlin/shop/Receipt.kt', section: 'receipt' }
		]
	});
	await page.goto(address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	return world;
}

// A filter's `has` is looked for inside each row: by role from the page, not from the panel.
function panelOf(page: Page, section: string): Locator {
	return page.getByRole('region', { name: `Declarations changed in ${section}`, exact: true });
}

/** Opens a panel that starts folded. */
async function unfold(panel: Locator): Promise<void> {
	const toggle = panel.getByRole('button', { name: /^Declarations changed, \d+ declarations?$/ });
	if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
	await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

/** What in a panel is drawn past its ground's edges, or cut off inside its own box. */
function outside(panel: Locator): Promise<readonly string[]> {
	return panel.evaluate((section) => {
		const ground = section.querySelector('.panel')?.getBoundingClientRect();
		if (ground === undefined) return ['no panel'];
		const out: string[] = [];
		for (const each of section.querySelectorAll<HTMLElement>('.panel *')) {
			const box = each.getBoundingClientRect();
			// What is only read out, clipped to nothing, is not drawn.
			if (box.width <= 1 || getComputedStyle(each).visibility === 'hidden') continue;
			const past = box.left < ground.left - 0.5 || box.right > ground.right + 0.5;
			const cut =
				each.scrollWidth > each.clientWidth + 1 && getComputedStyle(each).overflow !== 'visible';
			if (past || cut)
				out.push(
					`${each.tagName.toLowerCase()}.${each.className}: ${each.textContent.slice(0, 40)}`
				);
		}
		return out;
	});
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 800 }
]) {
	test.describe(`${String(viewport.width)} pixels wide`, () => {
		test.use({ viewport });

		test('a row split between sections is listed in each, naming neither, and nothing in the panel runs past its edge', async ({
			page
		}) => {
			const world = await sortTheShop(page);
			try {
				const discounts = panelOf(page, 'A cart takes a discount');
				const cart = panelOf(page, LONG);
				await unfold(cart);
				const total = /^Signature changed: function total,/;
				await expect(discounts.getByRole('button', { name: total })).toBeVisible();
				await expect(cart.getByRole('button', { name: total })).toBeVisible();
				await expect(discounts.getByRole('link', { name: /also in/i })).toHaveCount(0);
				await expect(cart.getByRole('link', { name: /also in/i })).toHaveCount(0);
				expect(await outside(discounts)).toEqual([]);
				const receipt = panelOf(page, 'A receipt formats its own lines');
				await unfold(receipt);
				expect(await outside(receipt)).toEqual([]);
				expect(await outside(cart)).toEqual([]);
				expect(
					await page.evaluate(
						() => document.documentElement.scrollWidth - document.documentElement.clientWidth
					)
				).toBe(0);
			} finally {
				await world.close();
			}
		});
	});
}

test.describe('on a wide window', () => {
	test.use({ viewport: { width: 1280, height: 800 } });

	test('the heading is drawn as a file’s header is, with its count at the right', async ({
		page
	}) => {
		const world = await sortTheShop(page);
		try {
			const discounts = panelOf(page, 'A cart takes a discount');
			const head = discounts.locator('header');
			const fileHead = page
				.getByRole('article', { name: 'src/main/kotlin/shop/Discount.kt' })
				.locator('header')
				.first();
			await expect(head.locator('.file-head-end')).toHaveText('14 declarations');
			const box = async (target: Locator) =>
				target.evaluate((element) => {
					const at = element.getBoundingClientRect();
					const style = getComputedStyle(element);
					return {
						left: Math.round(at.left),
						right: Math.round(at.right),
						height: Math.round(at.height),
						background: style.backgroundColor,
						rule: style.borderBottomWidth,
						font: style.fontSize
					};
				});
			const panelHead = await box(head);
			const partHead = await box(fileHead);
			// As tall, as wide, at the same place, on the same ground, with the rule under it.
			expect(panelHead).toEqual(partHead);
			// The chevron where the file's is, the count at the right, where the file's counts end.
			const chevrons = await Promise.all([
				head.locator('.chevron').boundingBox(),
				fileHead.locator('.chevron').boundingBox()
			]);
			expect(Math.abs((chevrons[0]?.x ?? 0) - (chevrons[1]?.x ?? Number.NaN))).toBeLessThan(1);
			const ends = await Promise.all([
				head.locator('.file-head-end').boundingBox(),
				fileHead.locator('.file-head-end').boundingBox()
			]);
			expect(
				Math.abs(
					(ends[0]?.x ?? 0) + (ends[0]?.width ?? 0) - (ends[1]?.x ?? 0) - (ends[1]?.width ?? 0)
				)
			).toBeLessThan(1);
			// The title in the text's typeface, not the code's, in the path's weight.
			const title = head.getByRole('button', { name: /^Declarations changed, 14 declarations$/ });
			await expect(title).toHaveCSS('font-weight', '600');
			const family = await title.evaluate((element) => getComputedStyle(element).fontFamily);
			expect(family).toBe(await page.evaluate(() => getComputedStyle(document.body).fontFamily));
		} finally {
			await world.close();
		}
	});

	test('each row’s state and file are at the right after its header, the states one even column in every panel, a move’s origin under its chip', async ({
		page
	}) => {
		const world = await sortTheShop(page);
		try {
			const discounts = panelOf(page, 'A cart takes a discount');
			const receipt = panelOf(page, 'A receipt formats its own lines');
			await unfold(receipt);
			const columns = async (panel: Locator) =>
				panel.evaluate((section) =>
					[...section.querySelectorAll('li.row:not(.container)')].map((row) => {
						const chip = row.querySelector('button.chip')?.getBoundingClientRect();
						const header = row.querySelector('.header')?.getBoundingClientRect();
						const file = row.querySelector('.file .name')?.getBoundingClientRect();
						const line = row.querySelector('.code-line')?.getBoundingClientRect();
						return {
							chip: Math.round(chip?.left ?? 0),
							width: Math.round(chip?.width ?? 0),
							afterHeader: (chip?.left ?? 0) >= (header?.right ?? Number.NaN),
							beforeFile: (chip?.right ?? 0) <= (file?.left ?? Number.NaN),
							level: Math.abs((chip?.top ?? 0) - (line?.top ?? Number.NaN)) <= 1
						};
					})
				);
			// Every row drawn, the discounts' eight before "and 6 more" and the receipt's one: each
			// chip after its header and before its file, level with its first line, one width in
			// every panel, and one column in each.
			await expect
				.poll(async () => {
					const inDiscounts = await columns(discounts);
					const inReceipt = await columns(receipt);
					const all = [...inDiscounts, ...inReceipt];
					return [
						inDiscounts.length,
						inReceipt.length,
						new Set(inDiscounts.map((each) => each.chip)).size,
						new Set(all.map((each) => each.width)).size,
						all.every((each) => each.afterHeader && each.beforeFile && each.level)
					];
				})
				.toEqual([8, 1, 1, 1, true]);
			// As wide as "Signature changed" needs, its word centred on it.
			const signature = discounts.getByRole('button', {
				name: /^Signature changed: function total,/
			});
			await expect(signature).toHaveCSS('text-align', 'center');
			const word = await signature.evaluate((chip) => {
				const range = document.createRange();
				range.selectNodeContents(chip);
				return {
					text: range.getBoundingClientRect().width,
					chip: chip.getBoundingClientRect().width
				};
			});
			expect(word.chip - word.text).toBeLessThan(20);

			// "Moved", with what it was from under it, within the column; said in full.
			const moved = receipt.getByRole('button', { name: /^Moved from the top level: / });
			await expect(moved).toHaveText('Moved');
			const from = receipt
				.locator('li.row')
				.filter({ has: page.getByRole('button', { name: /^Moved from the top level: / }) })
				.locator('.from');
			await expect(from).toHaveText('from the top level');
			const chipBox = await moved.boundingBox();
			const fromBox = await from.boundingBox();
			expect(fromBox?.y ?? 0).toBeGreaterThan(chipBox?.y ?? 0);
			expect(fromBox?.x ?? 0).toBeGreaterThanOrEqual((chipBox?.x ?? 0) - 0.5);
			expect((fromBox?.x ?? 0) + (fromBox?.width ?? 0)).toBeLessThanOrEqual(
				(chipBox?.x ?? 0) + (chipBox?.width ?? 0) + 0.5
			);
		} finally {
			await world.close();
		}
	});
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('each row’s state and file are under its header at the right, what a move was from follows its chip on its line, and “and 6 more” starts where the heading does', async ({
		page
	}) => {
		const world = await sortTheShop(page);
		try {
			const receipt = panelOf(page, 'A receipt formats its own lines');
			await unfold(receipt);
			const placed = await panelOf(page, 'A cart takes a discount').evaluate((section) =>
				[...section.querySelectorAll('li.row:not(.container)')].map((row) => {
					const box = row.getBoundingClientRect();
					const header = row.querySelector('.header')?.getBoundingClientRect();
					const chip = row.querySelector('button.chip')?.getBoundingClientRect();
					const file = row.querySelector('.file')?.getBoundingClientRect();
					return (
						(chip?.top ?? 0) >= (header?.bottom ?? Number.NaN) - 1 &&
						Math.abs((file?.right ?? 0) - box.right) < 1 &&
						(chip?.right ?? 0) <= (file?.left ?? Number.NaN) + 1
					);
				})
			);
			expect(placed.length).toBeGreaterThan(0);
			expect(placed.every(Boolean)).toBe(true);
			const moved = receipt.getByRole('button', { name: /^Moved from the top level: / });
			await expect(moved).toHaveText('Moved');
			const from = receipt
				.locator('li.row')
				.filter({ has: page.getByRole('button', { name: /^Moved from the top level: / }) })
				.locator('.from');
			await expect(from).toHaveText('from the top level');
			const chipBox = await moved.boundingBox();
			const fromBox = await from.boundingBox();
			const middle = (box: { y: number; height: number } | null): number =>
				(box?.y ?? Number.NaN) + (box?.height ?? Number.NaN) / 2;
			// On the chip's line, starting past its right edge.
			expect(Math.abs(middle(fromBox) - middle(chipBox))).toBeLessThan(4);
			expect(fromBox?.x ?? 0).toBeGreaterThan((chipBox?.x ?? 0) + (chipBox?.width ?? 0));

			// "and 6 more" starts where the heading's toggle does.
			const discounts = panelOf(page, 'A cart takes a discount');
			const more = await discounts.getByRole('button', { name: 'and 6 more' }).boundingBox();
			const toggle = await discounts
				.getByRole('button', { name: /^Declarations changed, \d+ declarations$/ })
				.boundingBox();
			expect(Math.abs((more?.x ?? 0) - (toggle?.x ?? Number.NaN))).toBeLessThan(1);
		} finally {
			await world.close();
		}
	});
});
