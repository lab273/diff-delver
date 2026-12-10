/**
 * A file split between three sections (DESIGN 4.3), in the journey browser:
 * another section's lines folded within a hunk open and fold again from the
 * keyboard, which stays on the button, and open for a comment on one of
 * their unchanged lines; a short run beside the part's own names its section
 * at the end of its first line, beside the code and never over it; the
 * part's header says once where else the file is, as a list of the places
 * that leads to each; and folds next to each other are one row, which opens
 * and folds again from the keyboard to show each as on its own, and stays
 * open when a fold in it is folded again.
 */
import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

async function ready(page: Page): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

test('folds another section’s lines within a hunk, names a short run’s, and lists where else the file is', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		// src/cart.ts: line 1 added, then two unchanged, then total() rewritten (3 to 5),
		// and line 6 added right after it.
		const directory = await world.repository('shop');
		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1) ?? '';
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'imports', title: 'Imports', summary: 'Imports the discount.' },
				{ id: 'totals', title: 'Totals', summary: 'Takes a code.' },
				{ id: 'codes', title: 'Codes', summary: 'Uses the code.' }
			]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [
				{ file: 'src/discount.ts', section: 'codes' },
				{ file: 'src/checkout.ts', section: 'codes' },
				{ file: 'src/cart.ts', lines: '+1', section: 'imports' },
				{ file: 'src/cart.ts', lines: '-3..-4,+4..+5', section: 'totals' },
				{ file: 'src/cart.ts', lines: '+6', section: 'codes' }
			]
		});
		await page.goto(address);
		await ready(page);
		const partIn = (section: string) =>
			page
				.getByRole('region', { name: section, exact: true })
				.getByRole('article', { name: 'src/cart.ts' });
		const imports = partIn('Imports');
		const totals = partIn('Totals');
		const rewritten = 'code?: string): number {';

		// In Imports, the rest of the hunk is folded; its button keeps the keyboard.
		await expect(imports).toContainText('5 changed lines here are shown in Totals, Codes');
		await expect(imports.getByRole('row').filter({ hasText: rewritten })).toHaveCount(0);
		const show = imports.getByRole('button', { name: 'Show them here', exact: true });
		await show.focus();
		await page.keyboard.press('Enter');
		const hide = imports.getByRole('button', { name: 'Hide them here', exact: true });
		await expect(hide).toBeFocused();
		await expect(hide).toHaveAttribute('aria-expanded', 'true');
		await expect(imports.getByRole('row').filter({ hasText: rewritten })).toHaveCount(1);
		await page.keyboard.press('Enter');
		await expect(show).toBeFocused();
		await expect(imports.getByRole('row').filter({ hasText: rewritten })).toHaveCount(0);

		// In Totals, line 6, Codes', is right after its own: drawn in place, its section named at
		// its end, beside the code.
		const named = totals.getByRole('link', { name: 'Go to src/cart.ts in Codes', exact: true });
		await expect(named).toBeVisible();
		await expect(named).toHaveText('Codes');
		const code = totals.locator('.labelled > :first-child');
		const codeBox = await code.boundingBox();
		const namedBox = await named.boundingBox();
		if (codeBox === null || namedBox === null) throw new Error('not laid out');
		expect(namedBox.x).toBeGreaterThanOrEqual(codeBox.x + codeBox.width);
		await expect(totals).toContainText('1 changed line here is shown in Imports');

		// A comment on an unchanged line folded in Imports, written in Totals, opens the fold.
		await totals
			.getByRole('button', { name: 'Comment on, flag or ask about line 7, after', exact: true })
			.click();
		await totals.getByRole('button', { name: 'Comment on After, line 7', exact: true }).click();
		const box = totals.getByRole('form', { name: 'New comment on After, line 7', exact: true });
		await box.getByRole('textbox', { name: 'Comment' }).fill('Closes total().');
		await expect(
			imports.getByRole('button', { name: 'Show them here', exact: true })
		).toBeVisible();
		await box.getByRole('button', { name: 'Save comment', exact: true }).click();
		await expect(
			imports.getByRole('button', { name: 'Hide them here', exact: true })
		).toBeVisible();
		await expect(
			imports.getByRole('article', { name: 'Your comment on After, line 7' })
		).toContainText('Closes total().');

		// Its header says where else the file is, once: a list of the two places.
		await expect(totals.getByText('Part 2 of 3', { exact: true })).toHaveCount(0);
		const places = totals.getByRole('button', {
			name: 'Also in 2 places, src/cart.ts',
			exact: true
		});
		await places.focus();
		await page.keyboard.press('Enter');
		const menu = page.getByRole('menu', { name: 'Also in 2 places' });
		await expect(menu.getByRole('menuitem')).toHaveText(['Imports', 'Codes']);
		await expect(menu.getByRole('menuitem', { name: 'Imports' })).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(menu).toHaveCount(0);
		await expect(
			page
				.getByRole('region', { name: 'Codes', exact: true })
				.getByRole('button', { name: 'src/cart.ts, part 3 of 3', exact: true })
		).toBeFocused();
	} finally {
		await world.close();
	}
});

test('makes one row of the folds above a part’s lines, and says the function of its hunk once open', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		// app/models.py: add() rewritten in class Basket, old lines 7 and 8 for new 7 to 9.
		const directory = await world.repository('reading');
		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1) ?? '';
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'signature', title: 'Signature', summary: 'Takes a count.' },
				{ id: 'body', title: 'Body', summary: 'Keeps each one.' }
			]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [
				{ file: 'app/models.py', lines: '-7..-8,+7', section: 'signature' },
				{ file: 'app/models.py', lines: '+8..+9', section: 'body' }
			]
		});
		await page.goto(address);
		await ready(page);
		const body = page
			.getByRole('region', { name: 'Body', exact: true })
			.getByRole('article', { name: 'app/models.py' });
		// Above Body's lines, the unchanged lines and Signature's fold are one row. Signature's
		// fold starts the hunk, so its function is the fold's to say: shut, the row says none.
		await expect(body).toContainText('9 lines here, 3 of them changed, shown in Signature');
		const heading = body.locator('.heading');
		await expect(heading).toHaveCount(0);
		await expect(body.getByText('unchanged lines', { exact: false })).toHaveCount(0);
		// It opens from the keyboard, which stays on its button, to what it holds as on its own,
		// the function said on the hunk's first row.
		const show = body.getByRole('button', { name: 'Show them here: 9 lines above', exact: true });
		await show.focus();
		await page.keyboard.press('Enter');
		const hide = body.getByRole('button', { name: 'Hide them here: 9 lines above', exact: true });
		await expect(hide).toBeFocused();
		await expect(hide).toHaveAttribute('aria-expanded', 'true');
		await expect(body).toContainText('3 unchanged lines');
		await expect(body).toContainText('3 changed lines here are shown in Signature');
		await expect(heading).toHaveText(['class Basket:']);
		// With the unchanged lines above shown, the fold's own row says it.
		await body
			.getByRole('button', { name: 'Show all 3 unchanged lines above', exact: true })
			.click();
		await expect(body.getByText('unchanged lines', { exact: false })).toHaveCount(0);
		await expect(heading).toHaveText(['class Basket:']);
		// Folded again, it holds all it did, the opened lines among them.
		await hide.focus();
		await page.keyboard.press('Enter');
		await expect(show).toBeFocused();
		await expect(show).toHaveAttribute('aria-expanded', 'false');
		await expect(body.getByRole('button', { name: 'Show them here', exact: true })).toHaveCount(0);
		await expect(heading).toHaveCount(0);

		// A search match on an unchanged line folded within it opens the row and the fold, and
		// ending the search folds them again. Line 4 is Signature's context too: the first match.
		await page.keyboard.press('/');
		const input = page.getByRole('searchbox', { name: 'Search the diff' });
		await input.fill('def __init__');
		await expect(page.getByRole('status').filter({ hasText: '2 matches in 1 file' })).toHaveCount(
			1
		);
		// The page is read past Signature's, so the next match is Body's.
		await input.press('Enter');
		await expect(page.getByText('2 of 2 matches', { exact: false })).toBeVisible();
		await expect(body.locator('[data-current-match]')).toContainText('def __init__');
		await expect(hide).toHaveAttribute('aria-expanded', 'true');
		await expect(body.getByRole('button', { name: 'Hide them here', exact: true })).toHaveCount(1);
		await input.press('Escape');
		await expect(show).toHaveAttribute('aria-expanded', 'false');
		await expect(body.locator('[data-current-match]')).toHaveCount(0);

		// Gone to a line folded in the shut row again, folding the fold it opened leaves the row
		// open, and the keyboard on the fold's button.
		await page.keyboard.press('/');
		await input.fill('def __init__');
		await input.press('Enter');
		await expect(page.getByText('2 of 2 matches', { exact: false })).toBeVisible();
		await expect(hide).toHaveAttribute('aria-expanded', 'true');
		const inner = body.getByRole('button', { name: 'Hide them here', exact: true });
		await inner.focus();
		await page.keyboard.press('Enter');
		const innerShut = body.getByRole('button', { name: 'Show them here', exact: true });
		await expect(innerShut).toBeFocused();
		await expect(innerShut).toHaveAttribute('aria-expanded', 'false');
		await expect(hide).toHaveAttribute('aria-expanded', 'true');
	} finally {
		await world.close();
	}
});

test.describe('on a phone', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 700 } });

	test('keeps a gathered row’s button at the end of its first line, shut or open, as what it holds wraps', async ({
		page
	}) => {
		const world = await makeJourneyWorld();
		try {
			// src/orders.ts, sorted as in J4: the checks' own lines in two places, a row above,
			// between and below them.
			const directory = await world.repository('orders');
			const { address } = await world.command([], directory);
			const report = new URL(address).pathname.split('/').at(-1) ?? '';
			await world.agentCall('upsert_sections', {
				report,
				version: 1,
				sections: [
					{ id: 'checks', title: 'Checks', summary: 'Checks an order.' },
					{ id: 'cents', title: 'Prices are kept in whole cents', summary: 'Cents.' },
					{ id: 'names', title: 'Order states have plainer names', summary: 'Names.' },
					{ id: 'shipping', title: 'Shipping is free over 50.00', summary: 'Shipping.' },
					{ id: 'logging', title: 'Placing and sending are logged', summary: 'Logging.' }
				]
			});
			await world.agentCall('assign', {
				report,
				version: 1,
				items: [
					{ file: 'src/orders.ts', lines: '+46,-99,+105,-102,+108', section: 'checks' },
					{
						file: 'src/orders.ts',
						lines: '-4,+4,-8,+8,-25,+25,-47,+51,-51,+55,-58,+62',
						section: 'cents'
					},
					{
						file: 'src/orders.ts',
						lines: '-19,+19,-85,+91,-88,+94,-90,+96,-93,+99',
						section: 'names'
					},
					{ file: 'src/orders.ts', lines: '+26..+28,-113,+119', section: 'shipping' },
					{ file: 'src/orders.ts', lines: '+78,+82,-151,+157..+160', section: 'logging' }
				]
			});
			await page.goto(address);
			await ready(page);
			const checks = page
				.getByRole('region', { name: 'Checks', exact: true })
				.getByRole('article', { name: 'src/orders.ts' });
			const row = checks.locator('tr.gathered').filter({ hasText: '59 lines here' });

			/** Where the button is against the row and the first line of what it holds. */
			const placed = async (name: string): Promise<void> => {
				const button = row.getByRole('button', { name, exact: true });
				const count = row.locator('.hidden-count');
				const [buttonBox, countBox, rowBox] = await Promise.all([
					button.boundingBox(),
					count.boundingBox(),
					row.boundingBox()
				]);
				if (buttonBox === null || countBox === null || rowBox === null)
					throw new Error('not laid out');
				const lineHeight = await count.evaluate((e) =>
					Number.parseFloat(getComputedStyle(e).lineHeight)
				);
				// What it holds wraps, in a column of its own, left of the button.
				expect(countBox.height).toBeGreaterThan(lineHeight * 1.5);
				expect(countBox.x + countBox.width).toBeLessThanOrEqual(buttonBox.x);
				// The button is on the first line, at the row's end, and whole.
				expect(buttonBox.y).toBeLessThan(countBox.y + lineHeight);
				expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width);
				expect(buttonBox.x + buttonBox.width).toBeGreaterThan(rowBox.x + rowBox.width - 24);
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
			};
			await placed('Show them here: 59 lines between');
			await row
				.getByRole('button', { name: 'Show them here: 59 lines between', exact: true })
				.click();
			await placed('Hide them here: 59 lines between');
		} finally {
			await world.close();
		}
	});
});
