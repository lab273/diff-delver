import { expect, test, type Locator, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// How the rows of Declarations changed are laid out (DESIGN 8.7), with what
// can be long: a row split between sections, however long their names, is
// listed in each and names neither, and nothing in a panel is cut off or runs
// past its edge, on a phone and on a wide window; and on a wide window
// the heading is drawn as a file's header is, as tall, at the same place and
// with its count at the right, each file named once over its rows, quiet,
// in the code's typeface, a rule above the next file's, and each row is its
// header, then its state at the right, the states standing as one even
// column, as wide in every panel as "Signature changed" needs, every chip
// filling it, level with its header's first line, and what a move was from
// written under its word, wrapping within the column, the chip said as
// "Moved from …"; and on a phone each state at the right, above the code
// for signature changes and beside it for the shorter states, what
// a move was from under its header, and "and N more" starting where the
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
			await expect(head.locator('.file-head-end .muted')).toHaveText('14 declarations');
			await expect(
				head.getByRole('checkbox', {
					name: 'Reviewed: Declarations changed in A cart takes a discount'
				})
			).toBeVisible();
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

	test('each file is named once over its rows, and each row’s state is at the right after its header, the states one even column in every panel, a move’s origin under its word', async ({
		page
	}) => {
		const world = await sortTheShop(page);
		try {
			const discounts = panelOf(page, 'A cart takes a discount');
			const receipt = panelOf(page, 'A receipt formats its own lines');
			await unfold(receipt);

			// Each file once, where its rows start, quiet and whole when pointed at; a rule above the
			// second; no row names a file, and no file's name is a Tab stop.
			const names = discounts.locator('li.file .name');
			await expect(names).toHaveText([
				'src/main/kotlin/shop/Cart.kt',
				'src/main/kotlin/shop/Discount.kt'
			]);
			await expect(names.first()).toHaveAttribute('title', 'src/main/kotlin/shop/Cart.kt');
			await expect(names.last()).toHaveAttribute('title', 'src/main/kotlin/shop/Discount.kt');
			await expect(discounts.locator('li.file').first()).toHaveCSS('border-top-width', '0px');
			await expect(discounts.locator('li.file').last()).toHaveCSS('border-top-width', '1px');
			await expect(discounts.locator('li.file').last()).toHaveCSS(
				'font-family',
				await discounts
					.locator('.code-line')
					.first()
					.evaluate((e) => getComputedStyle(e).fontFamily)
			);
			await expect(discounts.locator('li.row .file')).toHaveCount(0);
			await expect(discounts.locator('li.file').locator('button, a, [tabindex]')).toHaveCount(0);
			const order = await discounts.evaluate((section) =>
				[...section.querySelectorAll('li.file, li.row:not(.container)')].map((each) =>
					each.matches('.file') ? (each.querySelector('.name')?.textContent ?? '') : 'row'
				)
			);
			expect(order.slice(0, 4)).toEqual([
				'src/main/kotlin/shop/Cart.kt',
				'row',
				'src/main/kotlin/shop/Discount.kt',
				'row'
			]);

			const columns = async (panel: Locator) =>
				panel.evaluate((section) =>
					[...section.querySelectorAll('li.row:not(.container)')].map((row) => {
						const chip = row.querySelector('button.chip')?.getBoundingClientRect();
						const header = row.querySelector('.header')?.getBoundingClientRect();
						const line = row.querySelector('.code-line')?.getBoundingClientRect();
						const word = row.querySelector('.word');
						const shown = word !== null && getComputedStyle(word).visibility === 'visible';
						const wordTop = word?.getBoundingClientRect().top ?? Number.NaN;
						return {
							chip: Math.round(chip?.left ?? 0),
							width: Math.round(chip?.width ?? 0),
							afterHeader: (chip?.left ?? 0) >= (header?.right ?? Number.NaN),
							// A word shown level with the header's first line; a stretch of a run beside it.
							level: shown
								? Math.abs(wordTop - (line?.top ?? Number.NaN)) <= 1
								: (chip?.top ?? Number.NaN) <= (line?.top ?? 0) + 0.5 &&
									(chip?.bottom ?? Number.NaN) >= (line?.bottom ?? 0) - 0.5
						};
					})
				);
			// Every row drawn, the discounts' eight before "and 6 more" and the receipt's one: each
			// chip after its header, level with its first line, one width in every panel, and one
			// column in each.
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
						all.every((each) => each.afterHeader && each.level)
					];
				})
				.toEqual([8, 1, 1, 1, true]);
			// As wide as "Signature changed" needs, its word centred on it.
			const signature = discounts.getByRole('button', {
				name: /^Signature changed: function total,/
			});
			await expect(signature).toHaveCSS('text-align', 'center');
			const word = await signature.locator('.word').evaluate((chip) => {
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
			await expect(moved.locator('.word')).toHaveText('Moved');
			const from = moved.locator('.from');
			await expect(from).toHaveText('from the top level');
			const chipBox = await moved.locator('.word').boundingBox();
			const fromBox = await from.boundingBox();
			expect(fromBox?.y ?? 0).toBeGreaterThanOrEqual((chipBox?.y ?? 0) + (chipBox?.height ?? 0));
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

	test('states sit at the right, signature changes above the code, origins under the header and “and 6 more” where the heading starts', async ({
		page
	}) => {
		const world = await sortTheShop(page);
		try {
			const receipt = panelOf(page, 'A receipt formats its own lines');
			await unfold(receipt);
			const discounts = panelOf(page, 'A cart takes a discount');
			// Each file still named once, over its rows.
			await expect(discounts.locator('li.file .name')).toHaveText([
				'src/main/kotlin/shop/Cart.kt',
				'src/main/kotlin/shop/Discount.kt'
			]);
			const placed = await discounts.evaluate((section) =>
				[...section.querySelectorAll('li.row:not(.container)')].map((row) => {
					const box = row.getBoundingClientRect();
					const header = row.querySelector('.header')?.getBoundingClientRect();
					const line = row.querySelector('.code-line')?.getBoundingClientRect();
					const chip = row.querySelector('button.chip')?.getBoundingClientRect();
					const word = row.querySelector('.word');
					const range = document.createRange();
					if (word !== null) range.selectNodeContents(word);
					return {
						state: row.querySelector('button.chip')?.getAttribute('aria-label')?.split(':')[0],
						right: Math.abs((chip?.right ?? 0) - box.right) < 1,
						above: (chip?.bottom ?? Number.NaN) <= (line?.top ?? 0),
						fullWidth: Math.abs(box.right - (header?.right ?? 0)) < 1,
						beside: (chip?.left ?? 0) >= (header?.right ?? Number.NaN) - 0.5,
						onFirstLine:
							(chip?.top ?? Number.NaN) <= (line?.top ?? 0) + 2.5 &&
							(chip?.bottom ?? Number.NaN) >= (line?.top ?? 0),
						width: Math.round(chip?.width ?? 0),
						spare: (chip?.width ?? 0) - range.getBoundingClientRect().width
					};
				})
			);
			expect(placed.length).toBeGreaterThan(2);
			for (const each of placed) {
				expect(each.right).toBe(true);
				if (each.state === 'Signature changed') expect(each.above && each.fullWidth).toBe(true);
				else expect(each.beside && each.onFirstLine).toBe(true);
			}
			// As wide as its word, with the chip's padding: never the widest state's width.
			expect(placed.every((each) => each.spare < 20)).toBe(true);
			const added = placed.filter((each) => each.state === 'Added');
			expect(added.length).toBeGreaterThan(1);
			expect(new Set(added.map((each) => each.width)).size).toBe(1);
			expect(added[0]?.width).toBeLessThan(placed[0]?.width ?? 0);

			const moved = receipt.getByRole('button', { name: /^Moved from the top level: / });
			await expect(moved.locator('.word')).toHaveText('Moved');
			await expect(moved.locator('.from')).toBeHidden();
			const row = receipt
				.locator('li.row')
				.filter({ has: page.getByRole('button', { name: /^Moved from the top level: / }) });
			const origin = row.locator('.phone-origin');
			await expect(origin).toHaveText('from the top level');
			const line = await row.locator('.code-line').last().boundingBox();
			const box = await origin.boundingBox();
			expect(box?.y ?? 0).toBeGreaterThanOrEqual((line?.y ?? 0) + (line?.height ?? 0));
			expect(box?.x).toBe(line?.x);

			// "and 6 more" starts where the heading's toggle does.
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

test('long signature changes share one chip above the code and a narrow, clickable bracket on phones', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('readme');
		const repo = GitRepo.open(absolutePath(shop));
		const before = ['charge', 'refund']
			.map(
				(name) => `fun ${name}(
    account: String,
    currency: String,
    reference: String,
    description: String,
    recipient: String,
    amount: Int,
) = amount
`
			)
			.join('');
		await repo.write('Checkout.kt', before);
		await repo.commit('Add payment functions');
		await repo.write('Checkout.kt', before.replaceAll('Int', 'Long'));
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto((await world.command([], shop)).address);
		const panel = panelOf(page, 'Not sorted yet');
		await unfold(panel);
		const chips = panel.getByRole('button', { name: /^Signature changed: function / });
		await expect(chips).toHaveCount(2);
		await expect(chips.first().locator('.word')).toBeVisible();
		await expect(chips.last().locator('.word')).toBeHidden();
		await expect(panel.locator('del.changed-word')).toHaveText(['Int', 'Int']);
		await expect(panel.locator('ins.changed-word')).toHaveText(['Long', 'Long']);
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 844 });
			const [first, last] = await chips.evaluateAll((buttons) =>
				buttons.map((button) => {
					const row = button.closest('li');
					const code = row?.querySelector('.code-line')?.getBoundingClientRect();
					if (!row || !code) throw new Error('Missing declaration');
					const box = row.getBoundingClientRect();
					const chip = button.getBoundingClientRect();
					const bar = getComputedStyle(button, '::before');
					return {
						gutter: box.right - code.right,
						above: chip.bottom <= code.top && chip.right === box.right,
						barRight: chip.right - Number.parseFloat(bar.right),
						barBottom: box.top + Number.parseFloat(bar.top) + Number.parseFloat(bar.height),
						top: box.top
					};
				})
			);
			expect(first?.above).toBe(true);
			expect(first?.gutter).toBeLessThanOrEqual(32);
			expect(first?.gutter).toBeGreaterThanOrEqual(24);
			expect(last?.gutter).toEqual(first?.gutter);
			expect(first?.barRight).toBe(last?.barRight);
			expect(first?.barBottom).toBe(last?.top);
			expect(await outside(panel)).toEqual([]);
		}
		await chips.first().scrollIntoViewIfNeeded();
		const badge = await chips.first().boundingBox();
		if (!badge) throw new Error('Missing signature chip');
		await page.mouse.click(badge.x + badge.width - 12, badge.y + badge.height + 16);
		await expect(chips.first()).toHaveAttribute('aria-expanded', 'true');
		await page.keyboard.press('Escape');
		await expect(chips.first()).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(chips.last()).toBeFocused();
	} finally {
		await world.close();
	}
});

test('moved declarations share a long source path on phones until the origin changes', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('readme');
		const repo = GitRepo.open(absolutePath(shop));
		const source = 'integrations/src/commonMain/kotlin/shop/integrations/checkout/PaymentSource.kt';
		const other = 'shop/Delivery.kt';
		const payment = 'fun charge() = 1\nfun refund() = 2\n';
		const delivery = 'fun ship() = 3\n';
		const checkout = 'fun checkout() = 0\n';
		await repo.write('Checkout.kt', checkout);
		await repo.write(source, payment + 'fun keep() = 4\n');
		await repo.write(other, delivery + 'fun stay() = 5\n');
		await repo.commit('Add payment and delivery');
		await repo.write(source, 'fun keep() = 4\n');
		await repo.write(other, 'fun stay() = 5\n');
		await repo.write('Checkout.kt', checkout + payment + delivery);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto((await world.command([], shop)).address);
		const panel = panelOf(page, 'Not sorted yet');
		await unfold(panel);
		const moves = panel.getByRole('button', { name: 'Moved from ' + source });
		await expect(moves).toHaveCount(2);
		const origins = panel.locator('.phone-origin');
		await expect(origins).toHaveText(['from ' + source, 'from ' + other]);
		for (const width of [390, 320]) {
			await page.setViewportSize({ width, height: 844 });
			const box = await origins.first().boundingBox();
			expect(box?.width).toBeGreaterThan(width * 0.6);
			expect(box?.height).toBeLessThan(90);
			expect(await outside(panel)).toEqual([]);
		}
		await page.setViewportSize({ width: 1280, height: 844 });
		await expect(origins.first()).toBeHidden();
		await expect(moves.locator('.from')).toHaveText(['from ' + source, 'from ' + source]);
		await expect(moves.first().locator('.from')).toBeVisible();
	} finally {
		await world.close();
	}
});

test('a file path keeps both ends when it is too long and expands when the window widens', async ({
	page
}) => {
	const path =
		'src/main/kotlin/shop/online/checkout/special-offers/discount-calculator/Discount.kt';
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin');
		const repo = GitRepo.open(absolutePath(shop));
		await repo.write(path, 'fun discount() = 0\n');
		await repo.git('add', '--', path);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto((await world.command([], shop)).address);
		const panel = panelOf(page, 'Not sorted yet');
		await unfold(panel);
		await panel.getByRole('button', { name: /^and \d+ more$/ }).click();
		const heading = panel.getByRole('listitem', { name: path, exact: true }).locator('.name');
		await expect(heading).toHaveText(/^src\/main\/.+….+\/Discount\.kt$/);
		await expect(heading).toHaveAttribute('title', path);
		expect(await outside(panel)).toEqual([]);

		await page.setViewportSize({ width: 1280, height: 844 });
		await expect(heading).toHaveText(path);
	} finally {
		await world.close();
	}
});
