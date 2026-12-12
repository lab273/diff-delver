import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// The panel of Declarations changed (DESIGN 8.7), as the keyboard and the
// pointer use it, beside what J33 walks through: a signature change's old
// header lined up over its new one; the chips, and the containers' names, one
// Tab stop that Tab leaves and Shift+Tab comes back to; `c`, `f` and `q` on a
// chip going to the row's first changed line and doing there what they do on
// it, and nothing where another jump replaced it or the line takes no
// comment; and a name in a header underlined under the pointer, peeking with
// a click, the declaration's own name going to its lines.

const CART = 'src/main/kotlin/shop/Cart.kt';
const TOTAL = `Signature changed: function total, in ${CART}. Go to its lines`;
const COUNT = `Changed: function count, in ${CART}. Go to its lines`;

/** Opens the Kotlin shop, unsorted, with every row of its panel of Declarations changed shown. */
async function openShop(page: Page): Promise<{ world: JourneyWorld; panel: Locator }> {
	const world = await makeJourneyWorld();
	const shop = await world.repository('kotlin');
	await page.goto((await world.command([], shop)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
	await expect(
		chip(panel, TOTAL)
			.or(panel.getByRole('button', { name: /^and \d+ more$/ }))
			.first()
	).toBeVisible();
	const more = panel.getByRole('button', { name: /^and \d+ more$/ });
	if ((await more.count()) > 0) await more.click();
	await expect(chip(panel, TOTAL)).toBeVisible();
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	return { world, panel };
}

function chip(panel: Locator, name: string): Locator {
	return panel.getByRole('button', { name, exact: true });
}

/** The row a chip is on. */
function rowOf(panel: Locator, name: string): Locator {
	// `has` is looked for inside each row: by role from the page, not from the panel.
	return panel
		.locator('li.row')
		.filter({ has: panel.page().getByRole('button', { name, exact: true }) });
}

/** Where on the screen the first `word` in a line of code is drawn, from the page's left. */
function offsetOf(line: Locator, word: string): Promise<number> {
	return line.evaluate((element, find) => {
		const code = element.querySelector('code.header-code');
		const text = code?.textContent ?? '';
		const at = text.indexOf(find);
		const walker = document.createTreeWalker(code ?? element, NodeFilter.SHOW_TEXT);
		let seen = 0;
		for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
			const length = node.textContent?.length ?? 0;
			if (at >= 0 && at < seen + length) {
				const range = document.createRange();
				range.setStart(node, at - seen);
				range.setEnd(node, at - seen + 1);
				return range.getBoundingClientRect().left;
			}
			seen += length;
		}
		throw new Error(`No ${find} in the line.`);
	}, word);
}

test('a signature change lines up its old header over its new one, − over +, with no line numbers', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const row = rowOf(panel, TOTAL);
		const was = row.locator('.code-line.removed');
		const now = row.locator('.code-line.added');
		await expect(was).toContainText('fun total(): Money');
		await expect(now).toContainText('fun total(discount: Discount? = null): Money');
		await expect(was.locator('.sign')).toHaveText('−');
		await expect(now.locator('.sign')).toHaveText('+');
		expect(await offsetOf(was, 'fun')).toBe(await offsetOf(now, 'fun'));
		expect(await offsetOf(was, '(')).toBe(await offsetOf(now, '('));
		const wasTop = await was.evaluate((line) => line.getBoundingClientRect().top);
		const nowTop = await now.evaluate((line) => line.getBoundingClientRect().top);
		expect(wasTop).toBeLessThan(nowTop);
		// A panel, not a file's lines: nothing in it is a line number.
		await expect(panel.locator('.line-number, button.line-go, td')).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('the chips are one Tab stop, the one last used, which Tab leaves and Shift+Tab comes back to', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		await chip(panel, TOTAL).focus();
		await page.keyboard.press('ArrowDown');
		await expect(panel.locator('[data-go]:focus')).toHaveCount(1);
		await page.keyboard.press('ArrowUp');
		await expect(chip(panel, TOTAL)).toBeFocused();
		await expect(panel.locator('[data-go][tabindex="0"]')).toHaveCount(1);
		await expect(panel.locator('[data-go][tabindex="0"]')).toHaveAccessibleName(TOTAL);
		// A row's own name, which does what its chip does, is no stop.
		await expect(panel.getByRole('link', { name: 'Go to the lines of total' })).toHaveAttribute(
			'tabindex',
			'-1'
		);
		await page.keyboard.press('Tab');
		await expect(panel.locator('[data-go]:focus, a.own:focus')).toHaveCount(0);
		await page.keyboard.press('Shift+Tab');
		await expect(chip(panel, TOTAL)).toBeFocused();
		// Home and End reach the first and the last.
		await page.keyboard.press('End');
		await expect(panel.locator('[data-go]').last()).toBeFocused();
		await page.keyboard.press('Home');
		await expect(panel.locator('[data-go]').first()).toBeFocused();
	} finally {
		await world.close();
	}
});

test('c, f and q on a chip go to the row’s first changed line and do there what they do on it', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		await chip(panel, TOTAL).focus();
		await page.keyboard.press('c');
		const comment = cart.getByRole('form', { name: 'New comment on After, line 4', exact: true });
		await expect(comment.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await comment.getByRole('button', { name: 'Discard', exact: true }).click();

		await chip(panel, TOTAL).focus();
		await page.keyboard.press('q');
		const ask = cart.getByRole('form', { name: 'Ask the agent' });
		await expect(ask.getByRole('button', { name: 'Explain this', exact: true })).toBeFocused();
		await page.keyboard.press('Escape');

		await chip(panel, TOTAL).focus();
		await page.keyboard.press('f');
		await expect(
			cart.getByRole('article', { name: 'Your flag on After, line 4', exact: true })
		).toBeVisible();
	} finally {
		await world.close();
	}
});

test('c on a chip does nothing where its jump is replaced by another, or its line takes no comment', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		const comment = page.getByRole('form', { name: /^New comment on/ });
		// What the page says to a screen reader: neither key acts on the file the reader is on.
		const said = page.locator('div.visually-hidden[aria-live]').first();
		// `c` on total(), and at once a click on count()'s chip: the comment is not opened on count().
		await panel.evaluate(
			(element, names) => {
				const find = (name: string) =>
					[...element.querySelectorAll<HTMLButtonElement>('button[data-go]')].find(
						(button) => button.getAttribute('aria-label') === name
					);
				find(names.total)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
				find(names.count)?.click();
			},
			{ total: TOTAL, count: COUNT }
		);
		await expect(cart.locator('button.pick-line:focus')).toHaveCount(1);
		await expect(page.locator('button.pick-line:focus')).not.toHaveAttribute(
			'data-reading-line',
			'new:4'
		);
		await expect(comment).toHaveCount(0);
		await expect(said).not.toContainText('again');

		// Closed, the Delve's lines take no comment: `c` goes to the line and opens nothing.
		const id = new URL(page.url()).pathname.split('/').at(-1) ?? '';
		expect(
			await page.evaluate(
				async (report) =>
					(
						await fetch(`/api/diffs/${report}/close`, {
							method: 'POST',
							headers: { 'content-type': 'application/json' }
						})
					).ok,
				id
			)
		).toBe(true);
		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const more = panel.getByRole('button', { name: /^and \d+ more$/ });
		await expect(chip(panel, TOTAL).or(more).first()).toBeVisible();
		if ((await more.count()) > 0) await more.click();
		await chip(panel, TOTAL).focus();
		await page.keyboard.press('c');
		await expect(
			cart.locator('tr').filter({ hasText: 'fun total(discount' }).first()
		).toBeInViewport();
		await expect(comment).toHaveCount(0);
		await expect(said).not.toContainText('closed');
	} finally {
		await world.close();
	}
});

test('a name in a header is underlined under the pointer and peeks with a click, and its own name goes to its lines', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const code = rowOf(panel, TOTAL).locator('.code-line.added code.header-code');
		await code.scrollIntoViewIfNeeded();
		const box = await code.evaluate((element) => {
			const text = element.textContent;
			const at = text.indexOf('Discount?');
			const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
			let seen = 0;
			for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
				const length = node.textContent?.length ?? 0;
				if (at < seen + length) {
					const range = document.createRange();
					range.setStart(node, at - seen + 2);
					range.setEnd(node, at - seen + 3);
					const rect = range.getBoundingClientRect();
					return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
				}
				seen += length;
			}
			throw new Error('No Discount in the header.');
		});
		await page.mouse.move(box.x, box.y);
		await expect
			.poll(() =>
				page.evaluate(() => {
					const highlight = CSS.highlights.get('code-name');
					return highlight === undefined
						? ''
						: [...highlight]
								.map((range) => (range instanceof Range ? range.toString() : ''))
								.join('');
				})
			)
			.toBe('Discount');
		await page.mouse.click(box.x, box.y);
		await expect(page.getByRole('dialog', { name: 'Definition of Discount' })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(chip(panel, TOTAL)).toBeFocused();

		// The declaration's own name is a link to its lines, for the pointer.
		await panel.getByRole('link', { name: 'Go to the lines of total' }).click();
		await expect(
			page
				.getByRole('article', { name: CART })
				.locator('button.pick-line[data-reading-line="new:4"]')
		).toBeFocused();
	} finally {
		await world.close();
	}
});
