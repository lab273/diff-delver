import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// The panel of Declarations changed (DESIGN 8.7), as the keyboard and the
// pointer use it, beside what J33 walks through: a signature change's old
// header lined up over its new one; rows next to each other with the same
// state one chip and a bracket line down to the last, each row's stretch its
// own control, tinted alone, and a comment under a row ending the run; the chips, and the containers' names, one
// Tab stop that Tab leaves and Shift+Tab comes back to; a chip pressed, or
// Enter or Space on it, opening the menu under its row, named for that; `c`
// and `f` on a chip commenting on and flagging the row's header's lines in the
// panel, the keyboard back on the chip, and `q` asking on its first changed
// line, and nothing where another jump replaced it; a comment on a header's
// lines drawn under its row and in the diff wherever it was written, on an
// unchanged header, a removed one's old line and a header of several lines
// too; a box begun under a row kept under its lines while no panel draws it,
// in one place in By file, and through an agent's sorting; a closed Delve's
// chips named for going to the lines, and going there; and a name in a header
// underlined under the pointer, peeking with a click, the declaration's own
// name going to its lines.

const CART = 'src/main/kotlin/shop/Cart.kt';
const TOTAL = `Signature changed: function total, in ${CART}. Comment on, flag or ask about it`;
/** total()'s chip where nothing can be written. */
const TOTAL_TO_LINES = `Signature changed: function total, in ${CART}. Go to its lines`;
/** A new comment's box under total()'s row, which names the header whose lines it is on. */
const ON_TOTAL = 'New comment on After, line 4, on the lines of fun total(…): Money';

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

test('rows next to each other with the same state share one chip and a bracket line down to the last, each row’s stretch still its own control, tinted alone when pointed at or focused, and a comment under a row ends the run', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const added = panel.getByRole('button', {
			name: /^Added: [a-z ]+ \w+, in src\/main\/kotlin\/shop\/Discount\.kt\. Comment on, flag or ask about it$/
		});
		await expect.poll(() => added.count()).toBeGreaterThan(3);
		const [first, second, third] = [added.nth(0), added.nth(1), added.nth(2)];
		/** Each chip of the run: its box, its ground, its line and foot, and its word's tint. */
		const shapes = () =>
			added.evaluateAll((chips) =>
				chips.map((chip) => {
					const box = chip.getBoundingClientRect();
					const line = getComputedStyle(chip, '::before');
					const foot = getComputedStyle(chip, '::after');
					const word = chip.querySelector('.word');
					const first = chip.closest('li')?.querySelector('.code-line')?.getBoundingClientRect();
					return {
						top: box.top,
						bottom: box.bottom,
						width: box.width,
						firstLineBottom: first?.bottom ?? Number.NaN,
						ground: getComputedStyle(chip).backgroundColor,
						line:
							line.content === 'none'
								? undefined
								: {
										top: Number.parseFloat(line.top),
										left: Number.parseFloat(line.left),
										height: Number.parseFloat(line.height),
										width: Number.parseFloat(line.width),
										colour: line.backgroundColor
									},
						foot: foot.content !== 'none' && Number.parseFloat(foot.width) > 0,
						tint: word === null ? '' : getComputedStyle(word).backgroundColor,
						edge: word === null ? '' : getComputedStyle(word).borderTopColor
					};
				})
			);
		const resting = 'rgba(0, 0, 0, 0)';
		const one = await shapes();
		const [a, b, c] = [one[0], one[1], one[2]];
		if (a === undefined || b === undefined || c === undefined) throw new Error('No run of three');
		// One chip, on the first row; each row's stretch meeting the next, so the line runs on.
		await expect(first.locator('.word')).toBeVisible();
		await expect(second.locator('.word')).toBeHidden();
		await expect(third.locator('.word')).toBeHidden();
		expect(Math.abs(b.top - a.bottom)).toBeLessThan(0.5);
		expect(Math.abs(c.top - b.bottom)).toBeLessThan(0.5);
		// The line: thin, in the chip's colour, on the side nearest the headers, from under the
		// chip, down every stretch.
		for (const each of [a, b, c]) {
			expect(each.line?.width).toBe(1);
			expect(each.line?.left ?? Number.NaN).toBeGreaterThan(2);
			expect(each.line?.left ?? Number.NaN).toBeLessThan(each.width / 4);
			expect(each.line?.colour).toBe(a.edge);
			expect(each.ground).toBe(resting);
		}
		expect(a.line?.top).toBeGreaterThan(10);
		expect(b.line?.top).toBe(0);
		expect(b.line?.height).toBeCloseTo(b.bottom - b.top, 0);
		// It ends on the run's last row, partway down, with a foot: a bracket.
		const lastAt = one.findIndex((each, i) => {
			const next = one[i + 1];
			return next === undefined || Math.abs(next.top - each.bottom) > 0.5;
		});
		const last = one[lastAt];
		expect(lastAt).toBeGreaterThan(2);
		expect(last?.foot).toBe(true);
		expect(one.slice(0, lastAt).some((each) => each.foot)).toBe(false);
		// Ending at the foot of the last row's first line.
		expect(
			Math.abs(
				(last?.top ?? 0) +
					(last?.line?.top ?? 0) +
					(last?.line?.height ?? 0) -
					(last?.firstLineBottom ?? Number.NaN)
			)
		).toBeLessThan(1);

		// Each row's stretch is its own control: the arrow keys go from one to the next, and it
		// alone takes the chip's tint when focused or pointed at.
		await first.focus();
		await page.keyboard.press('ArrowDown');
		await expect(second).toBeFocused();
		await expect(second).toHaveCSS('background-color', a.tint);
		await expect(third).toHaveCSS('background-color', resting);
		await page.keyboard.press('ArrowDown');
		await expect(second).toHaveCSS('background-color', resting);
		await third.hover();
		await expect(third).toHaveCSS('background-color', a.tint);
		await expect(second).toHaveCSS('background-color', resting);
		await page.mouse.move(0, 0);

		// A comment under the second row ends the run there: its foot, the third its chip again.
		await second.focus();
		await page.keyboard.press('c');
		await page.keyboard.type('Two kinds of discount?');
		await page.keyboard.press('Control+Enter');
		await expect(panel.getByRole('article', { name: /^Your comment on After/ })).toContainText(
			'Two kinds of discount?'
		);
		await expect(second).toBeFocused();
		await expect(third.locator('.word')).toBeVisible();
		await expect(second.locator('.word')).toBeHidden();
		const two = await shapes();
		expect(two.slice(0, 3).map((each) => each.foot)).toEqual([false, true, false]);
		expect((two[2]?.top ?? 0) - (two[1]?.bottom ?? Number.NaN)).toBeGreaterThan(10);
	} finally {
		await world.close();
	}
});

test('c and f on a chip comment on and flag its row in the panel, and q asks on its first changed line', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		// `c`: a box under the row, on the lines its header is on, which saved is drawn under the
		// row and under those lines in the diff, the keyboard back on the chip.
		await chip(panel, TOTAL).focus();
		await page.keyboard.press('c');
		const box = panel.getByRole('form', { name: ON_TOTAL, exact: true });
		await expect(box).toContainText('On the lines of fun total(…): Money');
		const field = box.getByRole('textbox', { name: 'Comment' });
		await expect(field).toBeFocused();
		// Empty, Escape puts it away.
		await page.keyboard.press('Escape');
		await expect(box).toHaveCount(0);
		await expect(chip(panel, TOTAL)).toBeFocused();
		await page.keyboard.press('c');
		await expect(field).toBeFocused();
		await page.keyboard.type('Why a default of null?');
		await page.keyboard.press('Control+Enter');
		const comment = { name: 'Your comment on After, line 4', exact: true } as const;
		await expect(panel.getByRole('article', comment)).toContainText('Why a default of null?');
		await expect(cart.getByRole('article', comment)).toContainText('Why a default of null?');
		await expect(chip(panel, TOTAL)).toBeFocused();
		// Nothing of it was written in the diff.
		await expect(cart.getByRole('form', { name: /^New comment/ })).toHaveCount(0);

		// `f`: a flag at once, under the row and under the lines.
		await page.keyboard.press('f');
		const flag = { name: 'Your flag on After, line 4', exact: true } as const;
		await expect(panel.getByRole('article', flag)).toBeVisible();
		await expect(cart.getByRole('article', flag)).toBeAttached();
		await expect(chip(panel, TOTAL)).toBeFocused();
		// Cleared under the row, it is gone from both, and the keyboard is back on the chip.
		await panel
			.getByRole('button', { name: 'Clear your flag on After, line 4', exact: true })
			.click();
		await expect(panel.getByRole('article', flag)).toHaveCount(0);
		await expect(cart.getByRole('article', flag)).toHaveCount(0);
		await expect(chip(panel, TOTAL)).toBeFocused();

		// `q`: to the row's first changed line, asking there.
		await page.keyboard.press('q');
		const ask = cart.getByRole('form', { name: 'Ask the agent' });
		await expect(ask.getByRole('button', { name: 'Explain this', exact: true })).toBeFocused();
	} finally {
		await world.close();
	}
});

test('a chip pressed, or Enter or Space on it, opens the menu under its row', async ({ page }) => {
	const { world, panel } = await openShop(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		const menu = panel.getByRole('group', { name: 'function total: comment, flag or ask' });
		await chip(panel, TOTAL).click();
		await expect(menu).toContainText('On the lines of fun total(…): Money');
		await expect(menu.getByRole('button', { name: 'Comment on function total' })).toBeFocused();
		await expect(chip(panel, TOTAL)).toHaveAttribute('aria-expanded', 'true');
		await expect(chip(panel, TOTAL)).toHaveAttribute(
			'aria-controls',
			(await menu.getAttribute('id')) ?? ''
		);
		// Escape puts it away, the keyboard back on the chip.
		await page.keyboard.press('Escape');
		await expect(menu).toHaveCount(0);
		await expect(chip(panel, TOTAL)).toBeFocused();

		// Comment: the box under the row.
		await chip(panel, TOTAL).click();
		await menu.getByRole('button', { name: 'Comment on function total' }).click();
		const box = panel.getByRole('form', { name: ON_TOTAL, exact: true });
		await expect(box.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await box.getByRole('button', { name: 'Discard', exact: true }).click();
		await expect(chip(panel, TOTAL)).toBeFocused();

		// Flag: under the row at once.
		await chip(panel, TOTAL).click();
		await menu.getByRole('button', { name: 'Flag function total to look at again' }).click();
		await expect(
			panel.getByRole('article', { name: 'Your flag on After, line 4', exact: true })
		).toBeVisible();
		await expect(chip(panel, TOTAL)).toBeFocused();

		// Show the change: to the lines, as the name goes.
		await chip(panel, TOTAL).click();
		await menu.getByRole('button', { name: 'Show the change to function total' }).click();
		const line4 = cart.locator('button.pick-line[data-reading-line="new:4"]');
		await expect(line4).toBeFocused();

		// Ask: on the row's first changed line.
		await chip(panel, TOTAL).click();
		await menu.getByRole('button', { name: 'Ask the agent about function total' }).click();
		const ask = cart.getByRole('form', { name: 'Ask the agent' });
		await expect(ask.getByRole('button', { name: 'Explain this', exact: true })).toBeFocused();
		await page.keyboard.press('Escape');

		// Enter and Space on the chip open the menu, as a pointer does.
		for (const key of ['Enter', 'Space']) {
			await chip(panel, TOTAL).focus();
			await page.keyboard.press(key);
			await expect(menu.getByRole('button', { name: 'Comment on function total' })).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(menu).toHaveCount(0);
		}
		await expect(chip(panel, TOTAL)).not.toHaveAttribute('aria-controls');
	} finally {
		await world.close();
	}
});

test('a comment written on a header’s lines in the diff is drawn under its row too, and one on other lines is not', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		// On line 4 alone, total()'s header: under its row.
		await cart.locator('button.pick-line[data-reading-line="new:4"]').focus();
		await page.keyboard.press('c');
		await page.keyboard.type('Said in the diff');
		await page.keyboard.press('Control+Enter');
		await expect(
			panel.getByRole('article', { name: 'Your comment on After, line 4', exact: true })
		).toContainText('Said in the diff');
		// On lines 4 and 5: not on exactly its header's lines, so not under it.
		await cart.locator('button.pick-line[data-reading-line="new:4"]').focus();
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('f');
		await expect(
			cart.getByRole('article', { name: 'Your flag on After, lines 4–5', exact: true })
		).toBeVisible();
		await expect(panel.getByRole('article', { name: /^Your flag/ })).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('a comment on a declaration whose body alone changed is on its header’s unchanged lines, in the diff and the draft review', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const ledger = await world.repository('kotlin-bodies');
		await page.goto((await world.command([], ledger)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
		const file = page.getByRole('article', { name: 'src/main/kotlin/shop/Ledger.kt' });
		// A section of one file: its panel starts folded.
		await panel.getByRole('button', { name: 'Declarations changed, 3 declarations' }).click();
		const said = (name: string) =>
			chip(
				panel,
				`Changed: function ${name}, in src/main/kotlin/shop/Ledger.kt. Comment on, flag or ask about it`
			);

		// size()'s header, line 16, is among the lines the hunk shows: drawn there at once.
		await said('size').focus();
		await page.keyboard.press('c');
		await page.keyboard.type('Can it be negative?');
		await page.keyboard.press('Control+Enter');
		const onSize = { name: 'Your comment on After, line 16', exact: true } as const;
		await expect(panel.getByRole('article', onSize)).toBeVisible();
		await expect(file.getByRole('article', onSize)).toBeVisible();

		// balance()'s, line 4, is folded away above it: the fold says so, and the draft review goes to it.
		await said('balance').focus();
		await page.keyboard.press('c');
		await page.keyboard.type('Is last used?');
		await page.keyboard.press('Control+Enter');
		const onBalance = { name: 'Your comment on After, line 4', exact: true } as const;
		await expect(panel.getByRole('article', onBalance)).toBeVisible();
		await expect(file).toContainText('One of your comments is on these lines');
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		await page
			.getByRole('region', { name: 'Draft comments' })
			.getByRole('button', {
				name: 'Go to its lines: src/main/kotlin/shop/Ledger.kt, After, line 4',
				exact: true
			})
			.click();
		await expect(file.getByRole('article', onBalance)).toBeFocused();
	} finally {
		await world.close();
	}
});

for (const how of ['folded', 'put away'] as const) {
	test(`a box begun under a row and its panel ${how} is under its lines, gone to there from the draft review`, async ({
		page
	}) => {
		const { world, panel } = await openShop(page);
		try {
			const cart = page.getByRole('article', { name: CART });
			await chip(panel, TOTAL).focus();
			await page.keyboard.press('c');
			await page.keyboard.type('Begun under the row');
			const form = { name: 'New comment on After, line 4', exact: true } as const;
			await expect(panel.getByRole('form', { name: ON_TOTAL, exact: true })).toBeVisible();
			if (how === 'folded') {
				await panel.getByRole('button', { name: /^Declarations changed/ }).click();
			} else {
				await page.getByRole('button', { name: /^View/ }).click();
				await page.getByRole('menuitemcheckbox', { name: 'Show Declarations changed' }).click();
				await page.keyboard.press('Escape');
				await expect(panel).toHaveCount(0);
			}
			// No panel draws it: its lines do, with its words.
			const box = cart.getByRole('form', form);
			await expect(box.getByRole('textbox', { name: 'Comment' })).toHaveValue(
				'Begun under the row'
			);
			await page.getByRole('button', { name: 'Your review', exact: true }).click();
			await page
				.getByRole('button', {
					name: `Go to the comment you are writing: ${CART}, After, line 4`,
					exact: true
				})
				.click();
			await expect(box.getByRole('textbox', { name: 'Comment' })).toBeFocused();
			await expect(page.getByRole('form', { name: /^New comment on/ })).toHaveCount(1);
			if (how === 'folded') {
				// Gone to among its lines, it stays there when the panel opens again.
				await panel.getByRole('button', { name: /^Declarations changed/ }).click();
				await expect(chip(panel, TOTAL)).toBeVisible();
				await expect(box).toBeVisible();
				await expect(page.getByRole('form', { name: /^New comment on/ })).toHaveCount(1);
			}
		} finally {
			await world.close();
		}
	});
}

for (const how of ['folded', 'left for By file'] as const) {
	test(`a saved comment being changed under a row, its panel ${how}, is changed under its lines, gone to there from the draft review`, async ({
		page
	}) => {
		const { world, panel } = await openShop(page);
		try {
			await chip(panel, TOTAL).focus();
			await page.keyboard.press('c');
			await page.keyboard.type('First words');
			await page.keyboard.press('Control+Enter');
			const saved = panel.getByRole('article', {
				name: 'Your comment on After, line 4',
				exact: true
			});
			await saved.getByRole('button', { name: 'Edit your comment on After, line 4' }).click();
			const editing = { name: /^Editing your comment on After, line 4/ } as const;
			const words = saved.getByRole('form', editing).getByRole('textbox', { name: 'Comment' });
			await expect(words).toBeFocused();
			await page.keyboard.press('ControlOrMeta+A');
			await page.keyboard.type('Changed words');
			if (how === 'folded') {
				await panel.getByRole('button', { name: /^Declarations changed/ }).click();
			} else {
				await page.getByRole('button', { name: /^View/ }).click();
				await page.getByRole('menuitemradio', { name: 'By file' }).click();
				await expect(panel).toBeHidden();
			}
			await page.getByRole('button', { name: 'Your review', exact: true }).click();
			await page
				.getByRole('region', { name: 'Draft comments' })
				.getByRole('button', { name: `Go to its lines: ${CART}, After, line 4`, exact: true })
				.click();
			// Under its lines, in sight, with the keyboard and what was typed.
			const box = page
				.getByRole('article', { name: CART })
				.getByRole('form', editing)
				.getByRole('textbox', { name: 'Comment' });
			await expect(box).toBeVisible();
			await expect(box).toBeFocused();
			await expect(box).toHaveValue('Changed words');
		} finally {
			await world.close();
		}
	});
}

test('a row listed by file takes a comment as a section’s does, in one box, drawn by the section’s lines too', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		await page.getByRole('button', { name: /^View/ }).click();
		await page.getByRole('menuitemradio', { name: 'By file' }).click();
		await expect(panel).toBeHidden();
		const listed = page.getByRole('region', { name: `Declarations changed in ${CART}` });
		await listed.getByRole('button', { name: /^Declarations changed/ }).click();
		const total = chip(listed, TOTAL);
		await total.click();
		await listed
			.getByRole('group', { name: 'function total: comment, flag or ask' })
			.getByRole('button', { name: 'Comment on function total' })
			.click();
		const box = listed.getByRole('form', { name: ON_TOTAL, exact: true });
		await expect(box.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await page.keyboard.type('Said by file');
		// One box: the draft review does not wait with another.
		await expect(page.getByRole('form', { name: /^New comment on/ })).toHaveCount(1);
		await page.keyboard.press('Control+Enter');
		const comment = { name: 'Your comment on After, line 4', exact: true } as const;
		await expect(listed.getByRole('article', comment)).toContainText('Said by file');
		await expect(total).toBeFocused();

		await page.getByRole('button', { name: /^View/ }).click();
		await page.getByRole('menuitemradio', { name: 'By section' }).click();
		await expect(
			page.getByRole('article', { name: CART }).getByRole('article', comment)
		).toBeVisible();
		await expect(panel.getByRole('article', comment)).toBeVisible();
	} finally {
		await world.close();
	}
});

test('a comment on a removed declaration is on its header’s old line, under its row and the removed line', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		await chip(
			panel,
			`Removed: function isEmpty, in ${CART}. Comment on, flag or ask about it`
		).focus();
		await page.keyboard.press('c');
		const box = panel.getByRole('form', {
			name: 'New comment on Before, line 11, on the lines of fun isEmpty(): Boolean',
			exact: true
		});
		await expect(box.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await page.keyboard.type('Did anything call it?');
		await page.keyboard.press('Control+Enter');
		const comment = { name: 'Your comment on Before, line 11', exact: true } as const;
		await expect(panel.getByRole('article', comment)).toContainText('Did anything call it?');
		// In the diff, under the removed line, on the side before.
		const saved = cart.getByRole('article', comment);
		await expect(saved).toBeVisible();
		await expect(
			cart.locator('tr', { has: page.locator('button.pick-line[data-reading-line="old:11"]') })
		).toContainText('fun isEmpty(): Boolean');
	} finally {
		await world.close();
	}
});

test('a comment on a declaration whose header is on several lines is on all of them, under its row', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const ledger = await world.repository('kotlin-bodies');
		await page.goto((await world.command([], ledger)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
		const file = page.getByRole('article', { name: 'src/main/kotlin/shop/Ledger.kt' });
		await panel.getByRole('button', { name: 'Declarations changed, 3 declarations' }).click();
		await chip(
			panel,
			'Changed: function record, in src/main/kotlin/shop/Ledger.kt. Comment on, flag or ask about it'
		).focus();
		await page.keyboard.press('c');
		await page.keyboard.type('Why keep a note?');
		await page.keyboard.press('Control+Enter');
		const comment = { name: 'Your comment on After, lines 21–24', exact: true } as const;
		await expect(panel.getByRole('article', comment)).toContainText('Why keep a note?');
		await expect(file.getByRole('article', comment)).toBeVisible();
	} finally {
		await world.close();
	}
});

test('a box begun under a row keeps its words when an agent sorts the diff', async ({ page }) => {
	const { world, panel } = await openShop(page);
	try {
		await chip(panel, TOTAL).focus();
		await page.keyboard.press('c');
		await expect(panel.getByRole('form', { name: ON_TOTAL, exact: true })).toBeVisible();
		await page.keyboard.type('Kept through a regroup');
		const report = new URL(page.url()).pathname.split('/').at(-1) ?? '';
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [{ id: 'cart', title: 'The cart', summary: 'Takes a discount.' }]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [{ file: CART, section: 'cart' }]
		});
		// Returning to the page requests the same refresh as the periodic timer.
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await expect(page.getByRole('heading', { name: 'The cart', exact: true })).toBeVisible();
		const boxes = page.getByRole('form', { name: /^New comment on After, line 4/ });
		await expect(boxes).toHaveCount(1);
		await expect(boxes.getByRole('textbox', { name: 'Comment' })).toHaveValue(
			'Kept through a regroup'
		);
		await expect(boxes).toBeVisible();
	} finally {
		await world.close();
	}
});

test('q on a chip does nothing where its jump is replaced by another, and on a closed Delve c goes to the line', async ({
	page
}) => {
	const { world, panel } = await openShop(page);
	try {
		const cart = page.getByRole('article', { name: CART });
		const ask = page.getByRole('form', { name: 'Ask the agent' });
		const comment = page.getByRole('form', { name: /^New comment on/ });
		// What the page says to a screen reader: neither key acts on the file the reader is on.
		const said = page.locator('div.visually-hidden[aria-live]').first();
		// `q` on total(), and at once a click on count()'s name: nothing is asked on count().
		await panel.evaluate(
			(element, names) => {
				const total = [...element.querySelectorAll<HTMLButtonElement>('button[data-go]')].find(
					(button) => button.getAttribute('aria-label') === names.total
				);
				total?.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }));
				[...element.querySelectorAll<HTMLAnchorElement>('a')]
					.find((link) => link.getAttribute('aria-label') === names.count)
					?.click();
			},
			{ total: TOTAL, count: 'Go to the lines of count' }
		);
		await expect(cart.locator('button.pick-line:focus')).toHaveCount(1);
		await expect(page.locator('button.pick-line:focus')).not.toHaveAttribute(
			'data-reading-line',
			'new:4'
		);
		await expect(ask).toHaveCount(0);
		await expect(said).not.toContainText('again');

		// Closed, the Delve's lines take no comment: the chip goes to the line, and `c` opens nothing.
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
		// Going to count read the list. Reopen it to use a chip in the closed Delve.
		const toggle = panel.getByRole('button', { name: /^Declarations changed,/ });
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await toggle.click();
		const more = panel.getByRole('button', { name: /^and \d+ more$/ });
		await expect(chip(panel, TOTAL_TO_LINES).or(more).first()).toBeVisible();
		if ((await more.count()) > 0) await more.click();
		await expect(panel).not.toContainText('a state to comment');
		await expect(chip(panel, TOTAL_TO_LINES)).not.toHaveAttribute('aria-expanded');
		await chip(panel, TOTAL_TO_LINES).focus();
		await page.keyboard.press('c');
		const totalLine = cart.locator('tr').filter({ hasText: 'fun total(discount' }).first();
		await expect(totalLine).toBeInViewport();
		await expect(comment).toHaveCount(0);
		// Enter goes there too, with no menu.
		await chip(panel, TOTAL_TO_LINES).focus();
		await page.keyboard.press('Enter');
		await expect(chip(panel, TOTAL_TO_LINES)).not.toBeFocused();
		await expect(totalLine).toBeInViewport();
		await expect(panel.getByRole('group', { name: /comment, flag or ask$/ })).toHaveCount(0);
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
