/**
 * Whether lines show their numbers (`lineNumbers` in src/lib/core/settings.ts,
 * DESIGN 8.2). Left automatic, hidden on a narrow window and shown on a wide
 * one, decided by the window's width alone; chosen in the View menu, the one
 * chosen at every width. With numbers hidden, each line's number button lies
 * over its marker, which takes the number's place: a tap, a click and the
 * keyboard take it, it is as easy to press as a phone's number was, and its
 * name still says the line's number. Side by side, each side has its own.
 * Journeys keep one window size each, so the change of size is tested here.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };

async function open(page: Page): Promise<{ part: Locator; close: () => Promise<void> }> {
	const world = await makeJourneyWorld();
	const repo = await world.repository('shop');
	await page.goto((await world.command([], repo)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	const part = page.getByRole('article', { name: 'src/cart.ts' });
	await expect(part.locator('td.code').first()).toBeVisible();
	return { part, close: () => world.close() };
}

async function choose(page: Page, words: string): Promise<void> {
	await page.getByRole('button', { name: 'View', exact: true }).click();
	const choice = page
		.getByRole('group', { name: 'Line numbers', exact: true })
		.getByRole('menuitemradio', { name: words, exact: true });
	await choice.click();
	await expect(choice).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('Escape');
}

const lineButton = (part: Locator, line: number, side: 'before' | 'after') =>
	part.getByRole('button', {
		name: `Comment on, flag or ask about line ${String(line)}, ${side}`,
		exact: true
	});

async function box(locator: Locator): Promise<{ x: number; width: number }> {
	const drawn = await locator.boundingBox();
	return { x: drawn?.x ?? Number.NaN, width: drawn?.width ?? Number.NaN };
}

/** One line of code, as tall as `--line-code`: 1.25rem. */
const LINE = 20;

/** Whether something is one line tall, at the top of its line. */
async function oneLine(locator: Locator, line: Locator): Promise<boolean> {
	const drawn = await locator.boundingBox();
	const row = await line.boundingBox();
	return (
		drawn !== null &&
		row !== null &&
		Math.abs(drawn.height - LINE) < 1 &&
		Math.abs(row.height - LINE) < 1 &&
		Math.abs(drawn.y - row.y) < 1
	);
}

/** The marker cell on the button's row, of its own side when side by side. */
const markerOf = (button: Locator) =>
	button.locator('xpath=ancestor::td[1]/following-sibling::td[contains(@class, "marker")][1]');

/** Whether the button lies over its line's marker, and the number cell takes no width. */
async function overMarker(button: Locator): Promise<boolean> {
	const number = await box(button.locator('xpath=ancestor::td[1]'));
	const marker = await box(markerOf(button));
	const pressed = await box(button);
	return (
		number.width === 0 &&
		Math.abs(pressed.x - marker.x) < 1 &&
		Math.abs(pressed.width - marker.width) < 1
	);
}

test.describe('on a phone', () => {
	test.use({ hasTouch: true, viewport: PHONE });

	test('hiding both numbers and signs gives the whole row to the code and its actions', async ({
		page
	}) => {
		const { part, close } = await open(page);
		try {
			const fifth = lineButton(part, 5, 'after');
			const code = fifth.locator('xpath=ancestor::tr[1]').locator('td.code');
			const before = await box(code);
			const marker = await box(markerOf(fifth));
			const view = page.getByRole('button', { name: 'View', exact: true });
			const signs = page.getByRole('menuitemcheckbox', { name: 'Show + and −' });
			await view.tap();
			await expect(signs).toBeChecked();
			await signs.tap();
			await expect(signs).not.toBeChecked();
			await page.keyboard.press('Escape');
			await expect(markerOf(fifth)).toBeHidden();
			await expect(markerOf(lineButton(part, 4, 'before'))).toBeHidden();
			expect((await box(code)).x).toBeCloseTo(marker.x, 0);
			expect((await box(code)).width).toBeCloseTo(before.width + marker.width, 0);

			const review = page.getByRole('button', { name: 'Your review', exact: true });
			await review.tap();
			await expect(page.getByText('a line outside a name', { exact: true })).toBeVisible();
			await review.tap();

			await code.tap({ position: { x: 2, y: 10 } });
			const menu = part.getByRole('group', { name: 'After, line 5: comment, flag or ask' });
			await expect(menu).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(fifth).toBeFocused();
			await expect(code).toHaveCSS('outline-style', 'solid');
			await page.keyboard.press('ArrowDown');
			await expect(lineButton(part, 6, 'after')).toBeFocused();
			await page.keyboard.press('Enter');
			await expect(
				part.getByRole('group', { name: 'After, line 6: comment, flag or ask' })
			).toBeVisible();
			await page.keyboard.press('Escape');

			await choose(page, 'Shown');
			await expect(markerOf(fifth)).toBeHidden();
			expect((await box(fifth)).width).toBeGreaterThan(1);
			await page.setViewportSize(WIDE);
			await expect(markerOf(fifth)).toBeVisible();
			await view.click();
			await expect(signs).toHaveCount(0);
			await page.keyboard.press('Escape');
			await page.setViewportSize(PHONE);
			await expect(markerOf(fifth)).toBeHidden();
		} finally {
			await close();
		}
	});

	test('the file reader shows markers too, which take a tap', async ({ page }) => {
		const { part, close } = await open(page);
		try {
			await page.keyboard.press('t');
			await page.getByRole('combobox', { name: 'File name or path' }).fill('cart.ts');
			await expect(
				page.getByRole('option', { name: 'src/cart.ts Changed', exact: true })
			).toBeVisible();
			await page.keyboard.press('Enter');
			const reader = page.getByRole('dialog', { name: 'src/cart.ts' });
			const fifth = reader.getByRole('button', { name: /^Comment on or flag line 5,/ });
			// Its marker alone is drawn, as narrow as a phone's number was to press.
			await expect(fifth).toHaveText('+ 5');
			expect((await box(fifth.locator('.line-number'))).width).toBeLessThanOrEqual(1);
			const width = (await box(fifth)).width;
			expect(width).toBeGreaterThan(20);
			expect(width).toBeLessThan(32);
			// A blank line is still a line, and an unchanged line's button is the whole of it.
			const row = (line: number) => reader.locator(`.reader-row[data-line="${String(line)}"]`);
			const button = (line: number) =>
				reader.getByRole('button', {
					name: `Comment on or flag line ${String(line)}`,
					exact: true
				});
			await expect.poll(() => oneLine(button(3), row(3))).toBe(true);
			await expect.poll(() => oneLine(button(2), row(2))).toBe(true);
			await fifth.tap();
			await expect(
				reader.getByRole('group', { name: 'After, line 5: comment or flag' })
			).toBeVisible();
			await expect(part).toBeAttached();
		} finally {
			await close();
		}
	});

	test('a touch screen is told to tap beside a line while numbers are hidden, and its number while shown', async ({
		page
	}) => {
		const { close } = await open(page);
		try {
			const review = page.getByRole('button', { name: 'Your review', exact: true });
			const empty = page.locator('p', { hasText: 'No comments yet.' });
			await review.tap();
			await expect(empty.getByText('beside a line', { exact: true })).toBeVisible();
			await expect(empty.getByText('the number of a line', { exact: true })).toBeHidden();
			await review.tap();
			await expect(empty).toBeHidden();

			await choose(page, 'Shown');
			await review.tap();
			await expect(empty.getByText('the number of a line', { exact: true })).toBeVisible();
			await expect(empty.getByText('beside a line', { exact: true })).toBeHidden();
		} finally {
			await close();
		}
	});

	test('lines show their markers, which take a tap and the keyboard as their numbers did', async ({
		page
	}) => {
		const { part, close } = await open(page);
		try {
			await expect(page.locator('html')).toHaveAttribute('data-line-numbers', 'automatic');
			const fifth = lineButton(part, 5, 'after');
			await expect.poll(() => overMarker(fifth)).toBe(true);
			// It says nothing to the eye but its marker; its name still says the line's number.
			await expect(markerOf(fifth)).toContainText('+');
			const hidden = await box(fifth);
			// A blank line is still a line, and an unchanged line's button fills it.
			for (const line of [2, 3]) {
				const button = lineButton(part, line, 'after');
				await expect
					.poll(() => oneLine(button, button.locator('xpath=ancestor::tr[1]')))
					.toBe(true);
			}

			await fifth.tap();
			const composer = part.getByRole('form', { name: 'New comment on After, line 5' });
			await expect(composer.getByRole('textbox')).toBeFocused();
			await page.keyboard.press('Escape');
			await expect(composer).toBeHidden();
			await expect(fifth).toBeFocused();

			// The keyboard goes from marker to marker, and its keys act on the line it is on.
			await page.keyboard.press('ArrowDown');
			const sixth = lineButton(part, 6, 'after');
			await expect(sixth).toBeFocused();
			await page.keyboard.press('Shift+ArrowUp');
			await expect(fifth).toBeFocused();
			await page.keyboard.press('c');
			await expect(
				page.getByRole('form', { name: 'New comment on After, lines 5–6', exact: true })
			).toBeVisible();
			await page.keyboard.press('Escape');

			// Shown, its number is back, and the marker is as easy to press as the number.
			await choose(page, 'Shown');
			await expect.poll(async () => (await box(fifth)).width).toBeGreaterThan(0);
			expect(await overMarker(fifth)).toBe(false);
			expect(hidden.width).toBeGreaterThanOrEqual((await box(fifth)).width);
			await page.reload();
			await expect(page.locator('html')).toHaveAttribute('data-line-numbers', 'shown');
			await expect(part.locator('td.code').first()).toBeVisible();
			expect(await overMarker(lineButton(part, 5, 'after'))).toBe(false);

			// Automatic says what it does at the window's width now.
			await choose(page, 'Automatic (hidden)');
			await expect.poll(() => overMarker(lineButton(part, 5, 'after'))).toBe(true);
		} finally {
			await close();
		}
	});
});

test('a wide window shows numbers until Hidden is chosen, and lines are still chosen by their markers', async ({
	page
}) => {
	await page.setViewportSize(WIDE);
	const { part, close } = await open(page);
	try {
		const fourth = lineButton(part, 4, 'before');
		await expect.poll(() => overMarker(fourth)).toBe(false);

		await choose(page, 'Hidden');
		await expect.poll(() => overMarker(fourth)).toBe(true);
		await fourth.click();
		await expect(
			part.getByRole('form', { name: 'New comment on Before, line 4' }).getByRole('textbox')
		).toBeFocused();
		await page.keyboard.press('Escape');

		// Side by side, each side has its marker, and its number button lies over it.
		await page.keyboard.press('s');
		await expect(
			part.getByRole('table', { name: 'Lines side by side of src/cart.ts' })
		).toBeVisible();
		await expect.poll(() => overMarker(lineButton(part, 4, 'before'))).toBe(true);
		await expect.poll(() => overMarker(lineButton(part, 4, 'after'))).toBe(true);
		await lineButton(part, 4, 'after').click();
		await expect(
			part.getByRole('form', { name: 'New comment on After, line 4' }).getByRole('textbox')
		).toBeFocused();
		await page.keyboard.press('Escape');

		// Chosen, it holds at every width.
		await page.setViewportSize(PHONE);
		await expect.poll(() => overMarker(lineButton(part, 4, 'after'))).toBe(true);
		await choose(page, 'Shown');
		await expect.poll(() => overMarker(lineButton(part, 4, 'after'))).toBe(false);
		await page.setViewportSize(WIDE);
		await choose(page, 'Automatic (shown)');
		await expect.poll(() => overMarker(lineButton(part, 4, 'after'))).toBe(false);
	} finally {
		await close();
	}
});
