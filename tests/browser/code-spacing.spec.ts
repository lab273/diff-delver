/**
 * The letter spacing of code (`codeSpacing` in src/lib/core/settings.ts).
 * Left automatic, letters 0.03em closer on a narrow window and as the typeface
 * draws them on a wide one, decided by the window's width alone, so the page is
 * drawn so from the start; chosen in the View menu, the one chosen at every
 * width, and still after a reload. Journeys keep one window size each, so the
 * change of size is tested here.
 */
import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

const NARROW = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };

/** How the code's first line is spaced, once its fonts have loaded: automatic on a phone, tight, normal or something else. */
async function codeSpacing(page: Page) {
	const code = page
		.getByRole('table', { name: 'Lines of src/cart.ts', exact: true })
		.locator('td.code')
		.first();
	await expect(code).toBeVisible();
	return code.evaluate(async (element) => {
		await document.fonts.ready;
		const style = getComputedStyle(element);
		const fontSize = parseFloat(style.fontSize);
		const spacing = style.letterSpacing;
		if (spacing === 'normal' || spacing === '0px') return 'normal';
		if (Math.abs(parseFloat(spacing) + 0.03 * fontSize) < 0.01) return 'compact';
		return Math.abs(parseFloat(spacing) + 0.06 * fontSize) < 0.01 ? 'tight' : spacing;
	});
}

/** How wide the code's first line is drawn, in pixels. */
async function lineWidth(page: Page): Promise<number> {
	const code = page
		.getByRole('table', { name: 'Lines of src/cart.ts', exact: true })
		.locator('td.code')
		.first();
	return code.evaluate(async (element) => {
		await document.fonts.ready;
		const range = document.createRange();
		range.selectNodeContents(element);
		return range.getBoundingClientRect().width;
	});
}

async function choose(page: Page, words: string): Promise<void> {
	await page.getByRole('button', { name: 'View', exact: true }).click();
	const choice = page
		.getByRole('group', { name: 'Letter spacing in code', exact: true })
		.getByRole('menuitemradio', { name: words, exact: true });
	await choice.click();
	await expect(choice).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('Escape');
}

async function reload(page: Page): Promise<void> {
	await page.reload();
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
}

test('code is tighter on a narrow window and as the typeface draws it on a wide one', async ({
	page
}) => {
	await page.setViewportSize(NARROW);
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('html')).toHaveAttribute('data-code-spacing', 'automatic');
		expect(await codeSpacing(page)).toBe('compact');
		// Only the code: the table, and so the comments, notes and words drawn under its lines, keep the typeface's spacing.
		const table = page.getByRole('table', { name: 'Lines of src/cart.ts', exact: true });
		expect(await table.evaluate((element) => getComputedStyle(element).letterSpacing)).toBe(
			'normal'
		);

		await page.setViewportSize(WIDE);
		await expect.poll(() => codeSpacing(page)).toBe('normal');
	} finally {
		await world.close();
	}
});

test('the letter spacing chosen in View is used at every width and remembered', async ({
	page
}) => {
	await page.setViewportSize(NARROW);
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		expect(await codeSpacing(page)).toBe('compact');
		const compact = await lineWidth(page);

		await choose(page, 'As drawn');
		await expect.poll(() => codeSpacing(page)).toBe('normal');
		// The same line, in the same typeface, takes more room as the typeface draws it.
		await expect.poll(() => lineWidth(page)).toBeGreaterThan(compact);
		await reload(page);
		await expect(page.locator('html')).toHaveAttribute('data-code-spacing', 'normal');
		expect(await codeSpacing(page)).toBe('normal');
		await page.setViewportSize(WIDE);
		expect(await codeSpacing(page)).toBe('normal');

		await choose(page, 'Tighter');
		await expect.poll(() => codeSpacing(page)).toBe('tight');
		await reload(page);
		await expect(page.locator('html')).toHaveAttribute('data-code-spacing', 'tight');
		expect(await codeSpacing(page)).toBe('tight');
		await page.setViewportSize(NARROW);
		expect(await codeSpacing(page)).toBe('tight');

		// The choice says what it draws at the window's width.
		await choose(page, 'Automatic (tighter)');
		await expect.poll(() => codeSpacing(page)).toBe('compact');
		await page.setViewportSize(WIDE);
		await expect.poll(() => codeSpacing(page)).toBe('normal');
		await choose(page, 'Automatic (as drawn)');
		await reload(page);
		await expect(page.locator('html')).toHaveAttribute('data-code-spacing', 'automatic');
		expect(await codeSpacing(page)).toBe('normal');
	} finally {
		await world.close();
	}
});
