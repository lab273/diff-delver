/**
 * The typeface code is drawn in (`codeFont` in src/lib/core/settings.ts).
 * Left automatic, Iosevka on a narrow window and JetBrains Mono on a wide one,
 * decided by the window's width alone, so the page is drawn in it from the
 * start; chosen in the View menu, the one chosen at every width, and still
 * after a reload. Neither joins characters into ligatures, and the face the
 * code is drawn in is the bundled one, loaded. Journeys keep one window size
 * each, so the change of size is tested here.
 */
import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

const NARROW = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 800 };

/** The typeface the code's first line is drawn in, with its ligatures, once its fonts have loaded. */
async function codeFont(page: Page) {
	const code = page
		.getByRole('table', { name: 'Lines of src/cart.ts', exact: true })
		.locator('td.code')
		.first();
	await expect(code).toBeVisible();
	return code.evaluate(async (element) => {
		await document.fonts.ready;
		const style = getComputedStyle(element);
		const family = style.fontFamily.replace(/^["']|["']$/g, '');
		const loaded = (name: string): boolean =>
			[...document.fonts].some(
				(face) =>
					face.family.replace(/^["']|["']$/g, '') === name &&
					face.weight === '400' &&
					face.style === 'normal' &&
					face.status === 'loaded'
			);
		return {
			family,
			ligatures: style.fontVariantLigatures,
			loaded: loaded(family),
			iosevkaLoaded: loaded('Iosevka')
		};
	});
}

async function choose(page: Page, words: string): Promise<void> {
	await page.getByRole('button', { name: 'View', exact: true }).click();
	const choice = page
		.getByRole('group', { name: 'Code typeface', exact: true })
		.getByRole('menuitemradio', { name: words, exact: true });
	await choice.click();
	await expect(choice).toHaveAttribute('aria-checked', 'true');
	await page.keyboard.press('Escape');
}

async function reload(page: Page): Promise<void> {
	await page.reload();
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
}

test('code is in Iosevka on a narrow window and JetBrains Mono on a wide one, without ligatures', async ({
	page
}) => {
	await page.setViewportSize(NARROW);
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('html')).toHaveAttribute('data-code-font', 'automatic');
		await expect
			.poll(() => codeFont(page))
			.toMatchObject({
				family: 'Iosevka',
				ligatures: 'none',
				loaded: true
			});

		await page.setViewportSize(WIDE);
		await expect.poll(async () => (await codeFont(page)).family).toBe('JetBrains Mono');
		await expect.poll(() => codeFont(page)).toMatchObject({ ligatures: 'none', loaded: true });
	} finally {
		await world.close();
	}
});

test('a wide window never downloads Iosevka while it is not used', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect
			.poll(() => codeFont(page))
			.toEqual({
				family: 'JetBrains Mono',
				ligatures: 'none',
				loaded: true,
				iosevkaLoaded: false
			});
	} finally {
		await world.close();
	}
});

test('the typeface chosen in View is used at every width and remembered', async ({ page }) => {
	await page.setViewportSize(WIDE);
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);

		await choose(page, 'Iosevka');
		await expect.poll(async () => (await codeFont(page)).family).toBe('Iosevka');
		await reload(page);
		await expect(page.locator('html')).toHaveAttribute('data-code-font', 'iosevka');
		await expect
			.poll(() => codeFont(page))
			.toMatchObject({
				family: 'Iosevka',
				ligatures: 'none',
				loaded: true
			});
		await page.setViewportSize(NARROW);
		await expect.poll(async () => (await codeFont(page)).family).toBe('Iosevka');

		await choose(page, 'JetBrains Mono');
		await expect.poll(async () => (await codeFont(page)).family).toBe('JetBrains Mono');
		await reload(page);
		await expect(page.locator('html')).toHaveAttribute('data-code-font', 'jetbrains-mono');
		await expect
			.poll(() => codeFont(page))
			.toMatchObject({
				family: 'JetBrains Mono',
				ligatures: 'none',
				loaded: true
			});
		await page.setViewportSize(WIDE);
		await expect.poll(async () => (await codeFont(page)).family).toBe('JetBrains Mono');

		// The choice says what it draws at the window's width.
		await choose(page, 'Automatic (JetBrains Mono)');
		await expect.poll(async () => (await codeFont(page)).family).toBe('JetBrains Mono');
		await page.setViewportSize(NARROW);
		await expect.poll(async () => (await codeFont(page)).family).toBe('Iosevka');
		await choose(page, 'Automatic (Iosevka)');
		await reload(page);
		await expect(page.locator('html')).toHaveAttribute('data-code-font', 'automatic');
	} finally {
		await world.close();
	}
});

test('a phone fits more of a line of code in Iosevka than in JetBrains Mono, and has its italics', async ({
	page
}) => {
	await page.setViewportSize(NARROW);
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const code = page
			.getByRole('table', { name: 'Lines of src/cart.ts', exact: true })
			.locator('td.code')
			.first();
		await expect(code).toBeVisible();
		// The same line set in each typeface, at the code's own size, as the code column is.
		const widths = await code.evaluate(async (element) => {
			const size = getComputedStyle(element).fontSize;
			await Promise.all([
				document.fonts.load(`400 ${size} Iosevka`),
				document.fonts.load(`italic 400 ${size} Iosevka`),
				document.fonts.load(`400 ${size} "JetBrains Mono"`)
			]);
			const line = 'const total = items.reduce((sum, item) => sum + item.price, 0);';
			const width = (family: string): number => {
				const span = document.createElement('span');
				span.style.cssText = `font: 400 ${size} ${family}; white-space: pre; font-variant-ligatures: none; letter-spacing: normal`;
				span.textContent = line;
				element.append(span);
				const drawn = span.getBoundingClientRect().width;
				span.remove();
				return drawn;
			};
			return {
				iosevka: width('Iosevka'),
				jetbrainsMono: width('"JetBrains Mono"'),
				// A face of its own, loaded, not the upright one the browser would match instead.
				italic: [...document.fonts].some(
					(face) =>
						face.family.replace(/^["']|["']$/g, '') === 'Iosevka' &&
						face.style === 'italic' &&
						face.weight === '400' &&
						face.status === 'loaded'
				)
			};
		});
		// Iosevka is narrower: at least a tenth more characters fit in the same width.
		expect(widths.jetbrainsMono / widths.iosevka).toBeGreaterThan(1.1);
		expect(widths.italic).toBe(true);
	} finally {
		await world.close();
	}
});
