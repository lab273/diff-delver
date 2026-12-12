import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// Declarations changed drawn as a diff (DESIGN 8.7): a signature change's old
// header removed over its new one added, lined up character for character,
// and side by side on one row, old on the left; the line numbers take the
// keyboard as a diff's do, one Tab stop that keeps the last one used and the
// arrow keys moving between them, Enter going to the lines and `g` listing
// the names a header uses; and a name in a
// header peeks at its definition with a click, as in the diff.

const CART = 'src/main/kotlin/shop/Cart.kt';

/** Opens the Kotlin shop, unsorted, with Cart.kt's own block of Declarations changed open. */
async function openCart(page: Page): Promise<{ world: JourneyWorld; block: Locator }> {
	const world = await makeJourneyWorld();
	const shop = await world.repository('kotlin');
	await page.goto((await world.command([], shop)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	const block = page.getByRole('region', { name: `Declarations changed in ${CART}` });
	await block.getByRole('button', { name: /^Declarations changed/ }).click();
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	return { world, block };
}

/** A line's number in the block, by the start of what it says. */
function number(block: Locator, said: string): Locator {
	return block.getByRole('button', { name: said, exact: false });
}

/** A line's number, to find its row by: relative to the row it is in. */
function line(block: Locator, said: string): Locator {
	return block.page().getByRole('button', { name: said, exact: false });
}

/** Where on the screen the first character of `word` in a cell's code is drawn, from the cell's left. */
function offsetOf(cell: Locator, word: string): Promise<number> {
	return cell.evaluate((element, find) => {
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
				return range.getBoundingClientRect().left - element.getBoundingClientRect().left;
			}
			seen += length;
		}
		throw new Error(`No ${find} in the cell.`);
	}, word);
}

const WAS = 'Signature changed: total, line 4 before';
const NOW = 'Signature changed: total, line 4 after';

test('a signature change lines up its old header over its new one, and side by side on one row', async ({
	page
}) => {
	const { world, block } = await openCart(page);
	try {
		const was = block.getByRole('row').filter({ has: line(block, WAS) });
		const now = block.getByRole('row').filter({ has: line(block, NOW) });
		await expect(was).toHaveClass(/deleted/);
		await expect(now).toHaveClass(/added/);
		const wasCode = was.locator('td.code');
		const nowCode = now.locator('td.code');
		expect(await offsetOf(wasCode, 'fun')).toBe(await offsetOf(nowCode, 'fun'));
		expect(await offsetOf(wasCode, '(')).toBe(await offsetOf(nowCode, '('));

		// Side by side, the old header is on the left of the new, in one row, lined up; drawn
		// again so, the block keeps the number Tab stops at.
		await number(block, NOW).focus();
		await page.locator('body').click({ position: { x: 1, y: 1 } });
		await page.keyboard.press('s');
		await expect(block.locator('button.line-go[tabindex="0"]')).toHaveAccessibleName(
			new RegExp(`^${NOW}`)
		);
		const pair = block.getByRole('row').filter({ has: line(block, WAS) });
		await expect(pair.getByRole('button', { name: NOW, exact: false })).toBeVisible();
		const cells = pair.locator('td.code');
		await expect(cells).toHaveCount(2);
		await expect(cells.nth(0)).toContainText('fun total(): Money');
		await expect(cells.nth(1)).toContainText('fun total(discount: Discount? = null): Money');
		expect(await offsetOf(cells.nth(0), 'fun')).toBe(await offsetOf(cells.nth(1), 'fun'));
		const [left, right] = await Promise.all(
			[0, 1].map((n) => cells.nth(n).evaluate((cell) => cell.getBoundingClientRect().left))
		);
		expect(left).toBeLessThan(right ?? 0);
		// The arrow keys move between the two sides' numbers in a row, and down the side.
		await number(block, WAS).focus();
		await page.keyboard.press('ArrowRight');
		await expect(number(block, NOW)).toBeFocused();
		await page.keyboard.press('ArrowLeft');
		await expect(number(block, WAS)).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(number(block, 'Removed: isEmpty,')).toBeFocused();
	} finally {
		await world.close();
	}
});

test('the line numbers take the keyboard as a diff’s do: one Tab stop, the arrow keys, Enter to the lines and g for the names', async ({
	page
}) => {
	const { world, block } = await openCart(page);
	try {
		await number(block, WAS).focus();
		await page.keyboard.press('ArrowDown');
		await expect(number(block, NOW)).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(number(block, 'Changed: count,')).toBeFocused();
		await page.keyboard.press('ArrowUp');
		await expect(number(block, NOW)).toBeFocused();

		// The numbers are one Tab stop, the one last used; a row's own name, which does what
		// its number does, is no stop. Tab goes on past them, and Shift+Tab comes back.
		await expect(block.locator('button.line-go[tabindex="0"]')).toHaveCount(1);
		await expect(block.locator('button.line-go[tabindex="0"]')).toHaveAccessibleName(
			new RegExp(`^${NOW}`)
		);
		await expect(block.getByRole('link', { name: 'Go to the lines of total' })).toHaveAttribute(
			'tabindex',
			'-1'
		);
		await page.keyboard.press('Tab');
		await expect(block.locator('button.line-go:focus, a.own:focus')).toHaveCount(0);
		await page.keyboard.press('Shift+Tab');
		await expect(number(block, NOW)).toBeFocused();

		// g lists the names its header uses; Escape puts them away, back on the number.
		await page.keyboard.press('g');
		const names = block.getByRole('group', { name: /^Names on line 4 after/ });
		await expect(names.getByRole('button', { name: 'Discount', exact: true })).toBeFocused();
		await expect(names.getByRole('button', { name: 'Money', exact: true })).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(names).toHaveCount(0);
		await expect(number(block, NOW)).toBeFocused();

		// Enter goes to its lines, the keyboard on its first changed line's number.
		await page.keyboard.press('Enter');
		await expect(
			page
				.getByRole('article', { name: CART })
				.locator('button.pick-line[data-reading-line="new:4"]')
		).toBeFocused();
	} finally {
		await world.close();
	}
});

test('c, f and q on a line number go to the row’s first changed line and do there what they do on it', async ({
	page
}) => {
	const { world, block } = await openCart(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		await number(block, NOW).focus();
		await page.keyboard.press('c');
		const comment = cart.getByRole('form', { name: 'New comment on After, line 4', exact: true });
		await expect(comment.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await comment.getByRole('button', { name: 'Discard', exact: true }).click();

		await number(block, NOW).focus();
		await page.keyboard.press('q');
		const ask = cart.getByRole('form', { name: 'Ask the agent' });
		await expect(ask.getByRole('button', { name: 'Explain this', exact: true })).toBeFocused();
		await page.keyboard.press('Escape');

		await number(block, WAS).focus();
		await page.keyboard.press('f');
		await expect(
			cart.getByRole('article', { name: 'Your flag on After, line 4', exact: true })
		).toBeVisible();
	} finally {
		await world.close();
	}
});

test('c on a line number does nothing where its jump is replaced by another, or its line takes no comment', async ({
	page
}) => {
	const { world, block } = await openCart(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		const comment = page.getByRole('form', { name: /^New comment on/ });
		// What the page says to a screen reader: neither key acts on the file the reader is on.
		const said = page.locator('div.visually-hidden[aria-live]').first();
		// `c` on total(), and at once Enter's jump to count(): the comment is not opened on count().
		const count = number(block, 'Changed: count,');
		await block.evaluate(
			(element, names) => {
				const find = (start: string) =>
					[...element.querySelectorAll<HTMLButtonElement>('button.line-go')].find((button) =>
						(button.getAttribute('aria-label') ?? '').startsWith(start)
					);
				find(names.now)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
				find(names.count)?.click();
			},
			{ now: NOW, count: 'Changed: count,' }
		);
		await expect(count).toHaveCount(1);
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
		await block.getByRole('button', { name: /^Declarations changed/ }).click();
		await number(block, NOW).focus();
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

test('a name in a header is underlined under the pointer and peeks at its definition with a click, and its own name goes to its lines', async ({
	page
}) => {
	const { world, block } = await openCart(page);
	try {
		const now = block.getByRole('row').filter({ has: line(block, NOW) });
		const code = now.locator('code.header-code');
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
		await expect(number(block, NOW)).toBeFocused();

		// The declaration's own name is a link to its lines, for the pointer.
		await block.getByRole('link', { name: 'Go to the lines of total' }).click();
		await expect(
			page
				.getByRole('article', { name: CART })
				.locator('button.pick-line[data-reading-line="new:4"]')
		).toBeFocused();
	} finally {
		await world.close();
	}
});
