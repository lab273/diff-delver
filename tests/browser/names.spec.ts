import { expect, test, type Locator, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// Choosing a name in the code to see where it is defined (DESIGN 8.7), with
// the pointer and a finger, which the journeys (J34, J35) leave to the
// keyboard: a name is underlined only while the pointer is over it, and a
// click peeks; Escape closes the peek with the keyboard back on the line,
// and Back closes it too. A tap takes the nearest name, and the sheet it
// opens lists the line's other names.

const CHECKOUT = 'src/main/kotlin/shop/checkout/Checkout.kt';

/** Opens the shop to explore, with every file of its trees read. */
async function openShop(page: Page): Promise<JourneyWorld> {
	const world = await makeJourneyWorld();
	const shop = await world.repository('kotlin-explore');
	await page.goto((await world.command([], shop)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	// What comes after the page, which moves its lines, has come: Declarations changed.
	await expect(page.getByRole('button', { name: /^Declarations changed/ })).toHaveCount(1);
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	return world;
}

/** The code of the line of the checkout that holds `text`. */
function codeOf(page: Page, text: string): Locator {
	return page
		.getByRole('article', { name: CHECKOUT })
		.getByRole('row', { name: text, exact: false })
		.locator('td.code');
}

/** Where on the screen the character at `column` of a line's code is drawn, at its middle. */
async function pointAt(code: Locator, column: number): Promise<{ x: number; y: number }> {
	await code.scrollIntoViewIfNeeded();
	return code.evaluate((cell, at) => {
		const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
		let seen = 0;
		for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
			const length = node.textContent?.length ?? 0;
			if (at < seen + length) {
				const range = document.createRange();
				range.setStart(node, at - seen);
				range.setEnd(node, at - seen + 1);
				const box = range.getBoundingClientRect();
				return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
			}
			seen += length;
		}
		throw new Error(`The line has no column ${String(at)}.`);
	}, column);
}

/** The text the pointer's underline is on, if any. */
function underlined(page: Page): Promise<string | undefined> {
	return page.evaluate(() => {
		const highlight = CSS.highlights.get('code-name');
		if (highlight === undefined) return undefined;
		return [...highlight].map((range) => (range instanceof Range ? range.toString() : '')).join('');
	});
}

/**
 * Points at the character at `column` of a line's code until the name
 * `name` is underlined there, and gives where: the page may still move as
 * what it asks for comes, so the point is found again each time.
 */
async function pointOver(
	page: Page,
	code: Locator,
	column: number,
	name: string | undefined
): Promise<{ x: number; y: number }> {
	await expect
		.poll(async () => {
			const point = await pointAt(code, column);
			await page.mouse.move(point.x, point.y);
			return underlined(page);
		})
		.toBe(name);
	return pointAt(code, column);
}

test('a Go diff shows a changed method signature and finds the definition and references of its result type', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		const file = 'checkout/cart.go';
		await repo.write('checkout/money.go', 'package checkout\n\ntype Money int\n');
		await repo.write(
			file,
			'package checkout\n\ntype Cart struct{ cents int }\n\nfunc (c Cart) Total() int {\n\treturn c.cents\n}\n'
		);
		await repo.commit('Add a cart and its amount');
		await repo.write(
			file,
			'package checkout\n\ntype Cart struct{ cents int }\n\nfunc (c Cart) Total() Money {\n\treturn Money(c.cents)\n}\n'
		);
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
		await expect(
			panel.getByRole('button', { name: /^Signature changed: method Total,/ })
		).toBeVisible();
		await expect(panel).toContainText('func (c Cart) Total() Money');

		const code = page
			.getByRole('article', { name: file })
			.getByRole('row', { name: /return Money\(c\.cents\)/ })
			.locator('td.code');
		// Keep the name clear of the sticky review controls on either platform.
		await code.evaluate((cell) => {
			cell.scrollIntoView({ block: 'center' });
		});
		const point = await pointOver(page, code, 10, 'Money');
		await page.mouse.click(point.x, point.y);
		const peek = page.getByRole('dialog', { name: 'Definition of Money' });
		await expect(peek).toContainText('type Money int');
		await peek.getByRole('button', { name: /^Find references to / }).click();
		const references = page.getByRole('dialog', { name: 'References to Money' });
		await expect(references).toContainText('return Money(c.cents)');
		await expect(references).toContainText('func (c Cart) Total() Money');
	} finally {
		await world.close();
	}
});

test('a name is underlined while the pointer is over it, and a click peeks at its definition', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		// `    val due = cart.total(Percent(10))`: total is at column 19.
		const due = codeOf(page, 'val due = cart.total');
		await pointOver(page, due, 21, 'total');
		// Between names, nothing is.
		await pointOver(page, due, 12, undefined);

		const total = await pointOver(page, due, 21, 'total');
		await page.mouse.click(total.x, total.y);
		const peek = page.getByRole('dialog', { name: 'Definition of total' });
		await expect(peek).toBeVisible();
		await expect(peek).toContainText('fun total(discount: Discount? = null): Money');

		const context = peek.getByRole('region', { name: 'Definition and surrounding code' });
		await expect(context).toContainText('package shop');
		await expect(context).toContainText('fun subtotal');
		await expect(context.locator('[aria-current]')).toContainText('fun total');
		const above = peek.getByRole('button', { name: /Lines above/ });
		const below = peek.getByRole('button', { name: /Lines below/ });
		await above.click();
		await expect(above).toBeDisabled();
		await expect(context.getByText('package shop')).toBeInViewport();
		await below.click();
		await expect(below).toBeDisabled();
		await expect(context.getByText('fun count', { exact: false })).toBeInViewport();
		await peek.getByRole('button', { name: 'Definition', exact: true }).click();
		await expect(context.locator('[aria-current]')).toBeInViewport();
		await page.mouse.click(8, 8);
		await expect(peek).toBeHidden();
		const reopened = await pointOver(page, due, 21, 'total');
		await page.mouse.click(reopened.x, reopened.y);
		await expect(peek).toBeVisible();

		// Escape closes it, and the keyboard is on the line it came from.
		await page.keyboard.press('Escape');
		await expect(peek).toBeHidden();
		await expect(
			page
				.getByRole('article', { name: CHECKOUT })
				.getByRole('button', { name: 'Comment on, flag or ask about line 8, after', exact: false })
		).toBeFocused();

		// The peek is a history entry: Back closes it, and the page stays as it was.
		const again = await pointOver(page, due, 21, 'total');
		await page.mouse.click(again.x, again.y);
		await expect(peek).toBeVisible();
		const before = await page.evaluate(() => window.scrollY);
		await page.goBack();
		await expect(peek).toBeHidden();
		expect(await page.evaluate(() => window.scrollY)).toBe(before);
		await expect(page.getByRole('article', { name: CHECKOUT })).toBeVisible();
	} finally {
		await world.close();
	}
});

test('in the file reader, a click on a name peeks over it, and opening it is a step of the trail', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		const total = await pointOver(page, codeOf(page, 'val due = cart.total'), 21, 'total');
		await page.mouse.click(total.x, total.y);
		await page
			.getByRole('dialog', { name: 'Definition of total' })
			.getByRole('button', { name: /^Open .+ at line [0-9]+$/ })
			.click();
		const reader = page.getByRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
		await expect(reader).toBeVisible();

		// `        val sum = subtotal()`: subtotal is at column 18.
		const sum = reader.locator('.reader-row', { hasText: 'val sum = subtotal()' }).locator('code');
		const subtotal = await pointOver(page, sum, 20, 'subtotal');
		await page.mouse.click(subtotal.x, subtotal.y);
		const peek = page.getByRole('dialog', { name: 'Definition of subtotal' });
		await peek.getByRole('button', { name: /^Open .+ at line [0-9]+$/ }).click();
		await expect(peek).toBeHidden();
		const trail = reader.getByRole('navigation', { name: 'Trail' });
		await expect(trail).toContainText('Cart.kt:4');
		await expect(trail).toContainText('Cart.kt:9');

		await reader.getByRole('button', { name: /Back to Cart.kt:4/ }).click();
		await expect(trail.getByRole('link')).toHaveCount(0);
		await expect(trail.locator('[aria-current]')).toHaveText('Cart.kt:4');
		await page.goForward();
		await expect(trail.getByRole('link')).toHaveCount(1);

		// The other side of the file is the same step, which then names the file alone.
		await reader.getByRole('button', { name: 'Show before' }).click();
		await expect(trail.locator('[aria-current="location"] .path')).toHaveText('Cart.kt');
		await expect(trail.getByRole('link')).toHaveText(['Cart.kt:4']);

		// Back goes a step back along it; Back to the review leaves the reader in one press.
		await page.goBack();
		await expect(trail.getByRole('link')).toHaveCount(0);
		await reader.getByRole('button', { name: 'Back to the review' }).click();
		await expect(reader).toBeHidden();
	} finally {
		await world.close();
	}
});

/** Clicks the name `name` at `column` of the reader's line that holds `text`, and opens its definition. */
async function openFromReader(
	page: Page,
	reader: Locator,
	text: string,
	column: number,
	name: string
): Promise<void> {
	const code = reader.locator('.reader-row', { hasText: text }).locator('code');
	const point = await pointOver(page, code, column, name);
	await page.mouse.click(point.x, point.y);
	const peek = page.getByRole('dialog', { name: `Definition of ${name}` });
	await peek.getByRole('button', { name: /^Open .+ at line [0-9]+$/ }).click();
	await expect(peek).toBeHidden();
}

test('a step of the trail goes back to that step, after a file opened first, and Back to the review leaves', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		// A file opened by name is an entry before the trail begins.
		await page.keyboard.press('t');
		await page.getByRole('combobox', { name: 'File name or path' }).fill('Checkout.kt');
		await expect(
			page.getByRole('option', { name: `${CHECKOUT} Changed`, exact: true })
		).toBeVisible();
		await page.keyboard.press('Enter');
		const checkout = page.getByRole('dialog', { name: CHECKOUT });
		await expect(checkout).toBeVisible();

		await openFromReader(page, checkout, 'val due = cart.total', 21, 'total');
		const reader = page.getByRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
		await openFromReader(page, reader, 'val sum = subtotal()', 20, 'subtotal');
		const trail = reader.getByRole('navigation', { name: 'Trail' });
		await expect(trail.getByRole('link')).toHaveText(['Cart.kt:4']);

		// The first step is one entry back, not the file opened before it.
		await trail.getByRole('link', { name: 'Cart.kt:4' }).click();
		await expect(trail.getByRole('link')).toHaveCount(0);
		await expect(trail).toContainText('Cart.kt:4');
		await expect(reader).toBeVisible();

		await reader.getByRole('button', { name: 'Back to the review' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(new URL(page.url()).searchParams.has('file')).toBe(false);
	} finally {
		await world.close();
	}
});

test('Back to the review reaches the Delve from a trail begun in a reader an address opened', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		const address = new URL(page.url());
		address.searchParams.set('file', CHECKOUT);
		address.searchParams.set('side', 'new');
		address.searchParams.set('version', '1');
		await page.goto(address.href);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const checkout = page.getByRole('dialog', { name: CHECKOUT });
		await expect(checkout).toBeVisible();
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

		await openFromReader(page, checkout, 'val due = cart.total', 21, 'total');
		const reader = page.getByRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
		await expect(reader).toBeVisible();
		await reader.getByRole('button', { name: 'Back to the review' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(new URL(page.url()).searchParams.has('file')).toBe(false);
		await expect(page.getByRole('article', { name: CHECKOUT })).toBeVisible();
	} finally {
		await world.close();
	}
});

/** From the diff, peeks at `total` on the checkout's line 8 and opens it, then `subtotal` from there: two steps. */
async function twoSteps(page: Page): Promise<Locator> {
	const total = await pointOver(page, codeOf(page, 'val due = cart.total'), 21, 'total');
	await page.mouse.click(total.x, total.y);
	await page
		.getByRole('dialog', { name: 'Definition of total' })
		.getByRole('button', { name: /^Open .+ at line [0-9]+$/ })
		.click();
	const reader = page.getByRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
	await expect(reader).toBeVisible();
	await openFromReader(page, reader, 'val sum = subtotal()', 20, 'subtotal');
	await expect(reader.getByRole('navigation', { name: 'Trail' }).getByRole('link')).toHaveText([
		'Cart.kt:4'
	]);
	return reader;
}

test('Show in diff from a later step of the trail goes to the review, at that file’s change', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		const reader = await twoSteps(page);
		await reader.getByRole('button', { name: 'Show in diff' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(new URL(page.url()).searchParams.has('file')).toBe(false);
		const cart = page.getByRole('article', { name: 'src/main/kotlin/shop/Cart.kt' });
		await expect
			.poll(() => cart.evaluate((part) => part.contains(document.activeElement)))
			.toBe(true);
		await expect(cart).toBeInViewport();

		// The next Show in diff goes too: nothing was left waiting.
		const again = await twoSteps(page);
		await again.getByRole('button', { name: 'Show in diff' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('without native light dismissal, Cancel and backdrop clicks dismiss only the top dialog', async ({
	page
}) => {
	await page.addInitScript(() => {
		const prototype = HTMLDialogElement.prototype;
		Reflect.deleteProperty(prototype, 'closedBy');
		Reflect.deleteProperty(prototype, 'requestClose');
	});
	const world = await openShop(page);
	try {
		await page.keyboard.press('t');
		const picker = page.getByRole('dialog', { name: 'Open a file' });
		await picker.getByRole('button', { name: 'Cancel' }).click();
		await expect(picker).toBeHidden();

		const reader = await twoSteps(page);
		await reader.evaluate((panel) => {
			panel.removeAttribute('closedby');
		});
		const sum = reader.locator('.reader-row', { hasText: 'val sum = subtotal()' }).locator('code');
		const subtotal = await pointOver(page, sum, 20, 'subtotal');
		await page.mouse.click(subtotal.x, subtotal.y);
		const peek = page.getByRole('dialog', { name: 'Definition of subtotal' });
		// Chromium still honours the attribute even without the JavaScript property.
		await peek.evaluate((panel) => {
			panel.removeAttribute('closedby');
		});
		await expect(peek).toBeVisible();
		await peek.getByRole('heading', { level: 2 }).click();
		await expect(peek).toBeVisible();
		await page.mouse.click(8, 8);
		await expect(peek).toBeHidden();
		await expect(reader).toBeVisible();
		await page.mouse.click(8, 8);
		await expect(reader).toBeHidden();
	} finally {
		await world.close();
	}
});

test('a nested peek can return to the file or straight to the review', async ({ page }) => {
	const world = await openShop(page);
	try {
		const total = await pointOver(page, codeOf(page, 'val due = cart.total'), 21, 'total');
		await page.mouse.click(total.x, total.y);
		const first = page.getByRole('dialog', { name: 'Definition of total' });
		await first.getByRole('button', { name: 'Back to the review' }).click();
		await expect(first).toBeHidden();
		const totalAgain = await pointOver(page, codeOf(page, 'val due = cart.total'), 21, 'total');
		await page.mouse.click(totalAgain.x, totalAgain.y);
		await first.getByRole('button', { name: /^Open .+ at line [0-9]+$/ }).click();
		const reader = page.getByRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
		const sum = reader.locator('.reader-row', { hasText: 'val sum = subtotal()' }).locator('code');
		const subtotal = await pointOver(page, sum, 20, 'subtotal');
		const peek = page.getByRole('dialog', { name: 'Definition of subtotal' });
		await page.mouse.click(subtotal.x, subtotal.y);
		await peek.getByRole('button', { name: 'Back to file' }).click();
		await expect(peek).toBeHidden();
		await expect(reader).toBeVisible();

		// Outside both dialogs, only the top one closes.
		const reopened = await pointOver(page, sum, 20, 'subtotal');
		await page.mouse.click(reopened.x, reopened.y);
		await expect(peek).toBeVisible();
		await page.mouse.click(8, 8);
		await expect(peek).toBeHidden();
		await expect(reader).toBeVisible();
		const again = await pointOver(page, sum, 20, 'subtotal');
		await page.mouse.click(again.x, again.y);
		await peek.getByRole('button', { name: 'Back to the review' }).click();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(page.getByRole('region', { name: 'Your review' })).toBeVisible();
	} finally {
		await world.close();
	}
});

test('Escape leaves the reader for the review from any step of the trail, back where it began', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		const reader = await twoSteps(page);
		await page.keyboard.press('Escape');
		await expect(reader).toBeHidden();
		await expect(page.getByRole('dialog')).toHaveCount(0);
		expect(new URL(page.url()).searchParams.has('file')).toBe(false);
		await expect(
			page
				.getByRole('article', { name: CHECKOUT })
				.getByRole('button', { name: 'Comment on, flag or ask about line 8, after', exact: false })
		).toBeFocused();
	} finally {
		await world.close();
	}
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('a tap takes the nearest name, and the sheet offers the line’s others', async ({ page }) => {
		const world = await openShop(page);
		try {
			// `    return receipt(cart, max(cart.count(), 1))`: the space before receipt is column 10.
			const line = codeOf(page, 'return receipt(cart');
			const beside = await pointAt(line, 10);
			await page.touchscreen.tap(beside.x, beside.y);
			const sheet = page.getByRole('dialog', { name: 'Definition of receipt' });
			await expect(sheet).toBeVisible();
			await expect(sheet).toContainText('fun receipt(cart: Cart, copies: Int): String');
			// A sheet along the foot, no taller than 60% of the window, in place of the draft review.
			const box = await sheet.boundingBox();
			if (box === null) throw new Error('The sheet must be drawn');
			expect(box.y + box.height).toBeCloseTo(844, 0);
			expect(box.height).toBeLessThanOrEqual(844 * 0.6 + 1);
			await expect(page.getByRole('region', { name: 'Your review' })).toBeHidden();

			await page.touchscreen.tap(10, 10);
			await expect(sheet).toBeHidden();
			const again = await pointAt(line, 10);
			await page.touchscreen.tap(again.x, again.y);
			await expect(sheet).toBeVisible();

			// A near miss is put right from the line's other names, each a full-size button.
			const others = sheet.getByRole('region', { name: 'Other names on this line' });
			const max = others.getByRole('button', { name: 'max', exact: true });
			expect((await max.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
			await max.tap();
			const maxSheet = page.getByRole('dialog', { name: 'Definition of max' });
			await expect(maxSheet).toContainText('imported from a library: kotlin.math.max');

			// The back gesture closes it, and the draft review is back.
			await page.goBack();
			await expect(maxSheet).toBeHidden();
			await expect(page.getByRole('region', { name: 'Your review' })).toBeVisible();

			// Without a gutter a space chooses the line, but the name still peeks.
			await page.getByRole('button', { name: 'View', exact: true }).tap();
			const signs = page.getByRole('menuitemcheckbox', { name: 'Show + and −' });
			await signs.tap();
			await expect(signs).not.toBeChecked();
			await page.keyboard.press('Escape');
			const space = await pointAt(line, 10);
			await page.touchscreen.tap(space.x, space.y);
			const actions = page.getByRole('group', { name: 'After, line 10: comment, flag or ask' });
			await actions.getByRole('button', { name: 'Cancel', exact: true }).tap();
			await expect(actions).toBeHidden();
			const receipt = await pointAt(line, 13);
			await page.touchscreen.tap(receipt.x, receipt.y);
			await expect(sheet).toBeVisible();
		} finally {
			await world.close();
		}
	});
});

test('Escape pressed twice at once, two steps along the trail, goes back to the Delve once', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin-explore');
		const address = (await world.command([], shop)).address;
		// An entry before the Delve's, where a second way back would land.
		await page.goto(new URL('/', address).href);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.getByRole('button', { name: /^Declarations changed/ })).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const delve = page.url();

		const total = await pointOver(page, codeOf(page, 'val due = cart.total'), 21, 'total');
		await page.mouse.click(total.x, total.y);
		await page
			.getByRole('dialog', { name: 'Definition of total' })
			.getByRole('button', { name: /^Open .+ at line [0-9]+$/ })
			.click();
		const reader = page.getByRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
		await openFromReader(page, reader, 'val sum = subtotal()', 20, 'subtotal');
		await expect(reader.getByRole('navigation', { name: 'Trail' })).toContainText('Cart.kt:9');
		await expect(reader.getByRole('button', { name: /^Comment on or flag line 9/ })).toBeFocused();

		// The second Escape comes before the first has gone back: Chromium closes the dialog itself.
		await Promise.all([page.keyboard.press('Escape'), page.keyboard.press('Escape')]);
		await expect(reader).toBeHidden();
		await expect(page.getByRole('article', { name: CHECKOUT })).toBeVisible();
		expect(page.url()).toBe(delve);
	} finally {
		await world.close();
	}
});
