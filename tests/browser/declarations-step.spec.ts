import { expect, test, type Page } from '@playwright/test';
import {
	DeclarationsSchema,
	DeclarationsReadRequestSchema,
	MOST_ROWS_READ
} from '../../src/lib/api/schemas.ts';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// The panel of Declarations changed as a step of reading (DESIGN 8.1, 8.7),
// beside what J0, J22 and J33 walk through: Tab passing through a panel does
// not read it, only being taken there and going on does; and once read, it
// stays read when the page is loaded again; and a panel the reader is taken
// to and leaves for a file of another section stays unread, while going on by
// their own move into a file of its own section, by Tab or a click, reads
// it, as using one of its rows' chips does. And a header's
// names, open under a row, stay as they are while the page takes a new frame.

test('the declaration header stays below search until the last row scrolls past', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin');
		await page.goto((await world.command([], shop)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
		const header = panel.locator('header');
		await expect(header).toBeVisible();
		await page.keyboard.press('/');
		const search = page.getByRole('search');
		await expect(search).toBeVisible();
		for (const width of [1280, 390]) {
			await page.setViewportSize({ width, height: 760 });
			await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
			const start = await search.evaluate((el) => el.getBoundingClientRect().bottom);
			await panel.evaluate((el, top) => {
				const box = el.getBoundingClientRect();
				window.scrollBy(0, box.top + box.height / 3 - top);
			}, start);
			const edge = await search.evaluate((el) => el.getBoundingClientRect().bottom);
			expect(await panel.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(edge);
			expect(await header.evaluate((el) => el.getBoundingClientRect().top)).toBeCloseTo(edge, 0);
			await expect(header.getByRole('checkbox')).toBeInViewport();
			await panel.evaluate((el, top) => {
				window.scrollBy(0, el.getBoundingClientRect().bottom - top);
			}, edge);
			expect(await header.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(
				edge + 1
			);
		}
	} finally {
		await world.close();
	}
});

test('Tab through a panel leaves it unread; n from it reads it, and a reload keeps it read', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin');
		await page.goto((await world.command([], shop)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const outline = page.getByRole('complementary', { name: 'Outline' });
		const unread = outline.getByRole('link', { name: 'Declarations changed, not read' });
		const read = outline.getByRole('link', { name: 'Declarations changed, read' });
		const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
		await expect(unread).toBeVisible();

		// Tab into the panel's rows and on, into the first file: the panel is still to read.
		const first = panel.getByRole('button', { name: /Comment on, flag or ask about it$/ }).first();
		await first.focus();
		await expect(first).toBeFocused();
		const inFile = page.locator('article :focus');
		for (let presses = 0; presses < 5 && (await inFile.count()) === 0; presses += 1) {
			await page.keyboard.press('Tab');
		}
		await expect(inFile).toHaveCount(1);
		await expect(unread).toBeVisible();

		// Taken there from the outline, then n: it is read.
		await unread.click();
		await expect(panel).toBeFocused();
		await page.keyboard.press('n');
		await expect(read).toBeVisible();
		await expect(outline.getByText(/list of declarations/)).toHaveCount(0);

		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(read).toBeVisible();
		await expect(panel.getByRole('checkbox')).toBeChecked();
	} finally {
		await world.close();
	}
});

/** The Kotlin shop sorted as J33 sorts it: the discounts over Cart.kt and Discount.kt, the cart's rest, the receipt. */
async function openSortedShop(page: Page): Promise<JourneyWorld> {
	const world = await makeJourneyWorld();
	const shop = await world.repository('kotlin');
	const address = (await world.command([], shop)).address;
	const report = new URL(address).pathname.split('/').at(-1) ?? '';
	await world.agentCall('upsert_sections', {
		report,
		version: 1,
		sections: [
			{ id: 'discounts', title: 'A cart takes a discount', summary: 'Discounts.' },
			{ id: 'cart', title: 'The cart’s other changes', summary: 'The cart.' },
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

test('a panel taken to and left for a file of another section stays unread; Tab on into a file of its own reads it', async ({
	page
}) => {
	const world = await openSortedShop(page);
	try {
		const outline = page.getByRole('complementary', { name: 'Outline' });
		const unread = outline.getByRole('link', { name: 'Declarations changed, not read' });
		const panel = page.getByRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		await expect(unread).toBeVisible();
		await unread.click();
		await expect(panel).toBeFocused();
		await expect(panel).toHaveAccessibleDescription('Not read yet');

		// Into the receipt's lines, another section's: the panel is left, not read.
		const receipt = page.getByRole('table', { name: 'Lines of src/main/kotlin/shop/Receipt.kt' });
		await receipt.scrollIntoViewIfNeeded();
		await receipt
			.getByRole('button', { name: /^Comment on, flag or ask about line/ })
			.first()
			.click();
		await expect(
			outline.getByText('Left to read: 41 changes, 3 summaries, 3 lists of declarations', {
				exact: true
			})
		).toBeVisible();

		// Taken there again, then Tab on, past its rows, into its section's first file: read.
		await page.keyboard.press('Escape');
		await outline.getByRole('link', { name: 'A cart takes a discount', exact: true }).click();
		await unread.click();
		await expect(panel).toBeFocused();
		const inFile = page.locator('article :focus');
		for (let presses = 0; presses < 6 && (await inFile.count()) === 0; presses += 1) {
			await page.keyboard.press('Tab');
		}
		await expect(
			page.getByRole('article', { name: 'src/main/kotlin/shop/Cart.kt' }).first().locator(':focus')
		).toHaveCount(1);
		await expect(outline.getByRole('link', { name: 'Declarations changed, read' })).toBeVisible();
		await expect(panel).toHaveAccessibleDescription('Read');
	} finally {
		await world.close();
	}
});

test('skip a long list, return through Sections and keep declarations unread', async ({ page }) => {
	const world = await openSortedShop(page);
	try {
		const panel = page.getByRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		const first = page.getByRole('article', { name: 'src/main/kotlin/shop/Cart.kt' }).first();
		for (const width of [1280, 390]) {
			await page.setViewportSize({ width, height: 800 });
			await panel
				.getByRole('listitem', { name: 'src/main/kotlin/shop/Cart.kt', exact: true })
				.click();
			await expect(panel).toBeFocused();
			const skip = panel.getByRole('button', { name: 'Skip to files' });
			await skip.focus();
			await page.keyboard.press('Enter');
			await expect(
				first.getByRole('button', {
					name: 'src/main/kotlin/shop/Cart.kt, part 1 of 2',
					exact: true
				})
			).toBeFocused();
			await expect(first).toBeInViewport();
			await expect(panel.getByRole('checkbox')).not.toBeChecked();
			if (width === 390) await page.getByRole('button', { name: 'Sections', exact: true }).click();
			await page.getByRole('link', { name: 'Declarations changed, not read' }).first().click();
			await expect(panel).toBeFocused();
			await expect(panel.getByRole('checkbox')).not.toBeChecked();
		}
	} finally {
		await world.close();
	}
});

for (const key of ['r', 'n']) {
	test(`clicking a declaration path then pressing ${key} reads the panel and moves to its first file`, async ({
		page
	}) => {
		const world = await openSortedShop(page);
		const release = Promise.withResolvers<undefined>();
		try {
			await page.route('**/declarations/read', async (route) => {
				await release.promise;
				await route.continue();
			});
			const panel = page.getByRole('region', {
				name: 'Declarations changed in A cart takes a discount'
			});
			const path = 'src/main/kotlin/shop/Cart.kt';
			await panel.getByRole('listitem', { name: path, exact: true }).click();
			await expect(panel).toBeFocused();
			await expect(panel.getByRole('checkbox')).not.toBeChecked();
			await page.keyboard.press(key);
			const box = panel.getByRole('checkbox');
			await expect(box).toBeChecked();
			await expect(box).toHaveAttribute('aria-busy', 'true');
			const toggle = panel.getByRole('button', { name: /^Declarations changed,/ });
			await expect(toggle).toHaveAttribute('aria-expanded', 'false');
			await expect(page.getByRole('article', { name: path }).first().locator(':focus')).toHaveCount(
				1
			);
			await expect(page.locator('article input:checked')).toHaveCount(0);
			await toggle.click();
			release.resolve(undefined);
			await expect(box).not.toHaveAttribute('aria-busy', 'true');
			await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		} finally {
			release.resolve(undefined);
			await world.close();
		}
	});
}

test('a click into a file of its own section reads a panel it was taken to', async ({ page }) => {
	const world = await openSortedShop(page);
	try {
		const outline = page.getByRole('complementary', { name: 'Outline' });
		const unread = outline.getByRole('link', { name: 'Declarations changed, not read' });
		const read = outline.getByRole('link', { name: 'Declarations changed, read' });
		const discounts = page.getByRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});

		// Taken to the discounts' panel, then a click on a line of Cart.kt, in its section: read.
		await unread.click();
		await expect(discounts).toBeFocused();
		const cart = page.getByRole('table', { name: 'Lines of src/main/kotlin/shop/Cart.kt' }).first();
		await cart
			.getByRole('button', { name: /^Comment on, flag or ask about line/ })
			.first()
			.click();
		await expect(read).toBeVisible();
		await expect(discounts).toHaveAccessibleDescription('Read');
	} finally {
		await world.close();
	}
});

test('the names of a header, open under a row, are not read again when the frame comes again', async ({
	page
}) => {
	const world = await openSortedShop(page);
	try {
		const panel = page.getByRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		const total = panel.getByRole('button', { name: /^Signature changed: function total,/ });
		// Reading a row keeps the panel open, even when the agent updates the overview.
		await total.click();
		await expect(panel.getByRole('checkbox')).toBeChecked();
		await page.keyboard.press('Escape');
		await expect(total).toBeFocused();
		await page.keyboard.press('g');
		const discount = panel
			.getByRole('group', { name: /^Names in the header of total/ })
			.getByRole('button', { name: 'Discount', exact: true });
		await expect(discount).toBeFocused();
		const shown = await discount.elementHandle();

		// The agent writes an overview: a new frame, which the page takes and draws.
		const frame = page.locator('main[data-frame]');
		const before = await frame.getAttribute('data-frame');
		const report = new URL(page.url()).pathname.split('/').at(-1) ?? '';
		await world.agentCall('set_overview', {
			report,
			version: 1,
			markdown: 'The cart takes discounts.'
		});
		// Returning to the page requests the same refresh as the periodic timer.
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await expect(frame).not.toHaveAttribute('data-frame', before ?? '');
		await expect(page.getByText('The cart takes discounts.')).toBeVisible();

		// The same names, the same button, with the keyboard still on it.
		expect(await shown.evaluate((button) => button.isConnected)).toBe(true);
		await expect(discount).toBeFocused();
	} finally {
		await world.close();
	}
});

test('opening a row’s menu from its chip reads its panel, never taken to', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin');
		await page.goto((await world.command([], shop)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
		await expect(panel).toHaveAccessibleDescription('Not read yet');
		await panel
			.getByRole('button', { name: /Comment on, flag or ask about it$/ })
			.first()
			.click();
		await expect(panel.getByRole('button', { name: /^Show the change to / })).toBeVisible();
		await expect(panel).toHaveAccessibleDescription('Read');
		await expect(
			page
				.getByRole('complementary', { name: 'Outline' })
				.getByRole('link', { name: 'Declarations changed, read' })
		).toBeVisible();
	} finally {
		await world.close();
	}
});

test('the declaration checkbox reviews only that reading step, folds before syncing and can be undone after a reload', async ({
	page
}) => {
	const world = await openSortedShop(page);
	const release = Promise.withResolvers<undefined>();
	try {
		const panel = page.getByRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		const tick = panel.getByRole('checkbox', {
			name: 'Reviewed: Declarations changed in A cart takes a discount'
		});
		const toggle = panel.getByRole('button', { name: /^Declarations changed,/ });
		const outline = page.getByRole('complementary', { name: 'Outline' });
		const unread = outline.getByRole('link', { name: 'Declarations changed, not read' });
		const read = outline.getByRole('link', { name: 'Declarations changed, read' });
		await expect(tick).not.toBeChecked();
		const single = page.getByRole('region', {
			name: 'Declarations changed in The cart’s other changes'
		});
		await expect(single.getByRole('checkbox')).not.toBeChecked();
		await expect(single.getByRole('button', { name: /^Declarations changed,/ })).toHaveAttribute(
			'aria-expanded',
			'true'
		);
		await page.route(
			'**/declarations/read',
			async (route) => {
				await release.promise;
				await route.continue();
			},
			{ times: 1 }
		);
		await tick.click();
		await expect(tick).toBeChecked();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await expect(read).toBeVisible();
		await expect(panel.locator('[data-sync-spinner]')).toBeVisible();
		await expect(tick).toBeFocused();
		await page.keyboard.press('Space');
		await expect(tick).toBeChecked();
		await expect(page.locator('article input:checked')).toHaveCount(0);
		release.resolve(undefined);
		await expect(tick).not.toHaveAttribute('aria-busy', 'true');
		await page.reload();
		await expect(tick).toBeChecked();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await expect(outline.getByRole('button', { name: 'Next unread' })).toBeVisible();
		await read.click();
		await expect(panel).toBeFocused();
		await expect(read).toHaveAttribute('aria-current', 'location');
		await tick.uncheck();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await expect(unread).toBeVisible();
		await expect(tick).not.toHaveAttribute('aria-busy', 'true');
		const cart = page.getByRole('article', { name: 'src/main/kotlin/shop/Cart.kt' }).first();
		await cart
			.getByRole('button', { name: /^Comment on, flag or ask about line/ })
			.first()
			.click();
		await expect(unread).toBeVisible();
		await page.reload();
		await expect(unread).toBeVisible();
		await expect(tick).not.toBeChecked();
	} finally {
		release.resolve(undefined);
		await world.close();
	}
});

test('a refused declaration tick restores the panel and its previous read state', async ({
	page
}) => {
	// One row of a previous version has already been read.
	await page.route('**/declarations?*', async (route) => {
		const response = await route.fetch();
		const declarations = DeclarationsSchema.parse(await response.json());
		const part = declarations.parts.find(
			(part) =>
				part.group.kind === 'section' && part.group.section === 'discounts' && part.rows.length > 1
		);
		if (part?.rows[0] !== undefined) part.rows[0].read = true;
		await route.fulfill({ response, json: declarations });
	});
	const world = await openSortedShop(page);
	try {
		const panel = page.getByRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		await page.route('**/declarations/read', (route) => route.fulfill({ status: 400, json: {} }));
		const tick = panel.getByRole('checkbox');
		await expect(tick).toBeChecked({ indeterminate: true });
		await tick.click();
		await expect(panel.getByRole('alert')).toContainText('Could not save');
		await expect(tick).toBeChecked({ indeterminate: true });
		await expect(panel.getByRole('button', { name: /^Declarations changed,/ })).toHaveAttribute(
			'aria-expanded',
			'true'
		);
		await expect(panel).toHaveAccessibleDescription('Not read yet');
	} finally {
		await world.close();
	}
});

test('a large declaration list keeps saved rows when its last batch fails', async ({ page }) => {
	await page.route('**/declarations?*', async (route) => {
		const response = await route.fetch();
		const declarations = DeclarationsSchema.parse(await response.json());
		const part = declarations.parts.find(
			(p) => p.group.kind === 'section' && p.group.section === 'discounts' && p.rows.length > 0
		);
		const row = part?.rows[0];
		if (part === undefined || row === undefined) throw new Error('Missing discount declarations');
		const rows = Array.from({ length: MOST_ROWS_READ + 1 }, (_, index) => ({
			...row,
			token: index.toString(16).padStart(64, '0')
		}));
		await route.fulfill({ response, json: { ...declarations, parts: [{ ...part, rows }] } });
	});
	const sizes: number[] = [];
	await page.route('**/declarations/read', async (route) => {
		const request = DeclarationsReadRequestSchema.parse(route.request().postDataJSON());
		sizes.push(request.tokens.length);
		if (sizes.length === 2) await route.fulfill({ status: 400, json: {} });
		else await route.continue();
	});
	const world = await openSortedShop(page);
	try {
		const panel = page.getByRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		const tick = panel.getByRole('checkbox');
		await tick.click();
		await expect(panel.getByRole('alert')).toContainText('Could not save');
		await expect(tick).toBeChecked({ indeterminate: true });
		await tick.click();
		await expect(tick).not.toHaveAttribute('aria-busy', 'true');
		await expect(tick).toBeChecked();
		await expect(panel.getByRole('alert')).toHaveCount(0);
		expect(sizes).toEqual([MOST_ROWS_READ, 1, 1]);
	} finally {
		await world.close();
	}
});
