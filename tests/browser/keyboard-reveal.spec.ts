/**
 * A box written in on a phone, once the on-screen keyboard opens: the page
 * brings the box back into view, its Save under the field too, when the visual
 * viewport grows shorter while its field has the keyboard, since the browser
 * itself brings only the field into view. Playwright cannot open an on-screen
 * keyboard, so the window is made shorter instead, which makes the visual
 * viewport shorter and fires its `resize` as the keyboard does; a real phone
 * is still to be checked by hand.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

const PHONE = { width: 390, height: 844 };
/** The window once the on-screen keyboard has taken its lower part. */
const WITH_KEYBOARD = { width: 390, height: 480 };

/** Opens the `tested` repository and a new comment's box on cart.ts's line 2, its field with the keyboard. */
async function openCommentBox(page: Page): Promise<{ field: Locator; save: Locator }> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
	const part = page.getByRole('article', { name: 'src/cart.ts' });
	const line = part.getByRole('button', { name: /line 2, after/ });
	// Declarations changed, open above the file, puts its lines lower: bring them to the middle,
	// so the box that opens under the line has room below it.
	await line.evaluate((button) => {
		button.scrollIntoView({ block: 'center' });
	});
	await line.focus();
	await page.keyboard.press('c');
	const field = part.getByRole('textbox', { name: 'Comment', exact: true });
	await expect(field).toBeFocused();
	const save = part.getByRole('button', { name: 'Save comment', exact: true });
	await expect(save).toBeInViewport({ ratio: 1 });
	return { field, save };
}

/** Scrolls the page itself, with no input of the reader's, so `element`'s foot sits just above the window's. */
async function scrollToFoot(element: Locator): Promise<void> {
	await element.evaluate((node) => {
		window.scrollBy(0, node.getBoundingClientRect().bottom - window.innerHeight + 8);
	});
	await expect
		.poll(() =>
			element.evaluate((node) => node.getBoundingClientRect().bottom - window.innerHeight)
		)
		.toBeGreaterThan(-24);
}

/** How far `element` reaches past the foot of the visual viewport, and above the room the bars leave, in pixels. */
async function outOfSight(element: Locator): Promise<number> {
	return element.evaluate((node) => {
		const box = node.getBoundingClientRect();
		const visual = window.visualViewport;
		const foot = visual === null ? window.innerHeight : visual.offsetTop + visual.height;
		const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
		return Math.max(0, box.bottom - foot) + Math.max(0, top - box.top);
	});
}

/** Waits for the page to draw two frames. */
async function twoFrames(page: Page): Promise<void> {
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				requestAnimationFrame(() => {
					requestAnimationFrame(() => {
						resolve();
					});
				});
			})
	);
}

/** Waits until the page has held still for two frames, so a scroll the reader's input set off has ended. */
async function stillScroll(page: Page): Promise<void> {
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					new Promise<boolean>((resolve) => {
						const y = window.scrollY;
						requestAnimationFrame(() => {
							requestAnimationFrame(() => {
								resolve(window.scrollY === y);
							});
						});
					})
			)
		)
		.toBe(true);
}

test.describe('on a phone', () => {
	test.use({ viewport: PHONE, hasTouch: true });

	test('the comment box is brought back into view as the keyboard opens', async ({ page }) => {
		const world = await makeJourneyWorld();
		try {
			const { address } = await world.command([], await world.repository('tested'));
			await page.goto(address);
			const { field, save } = await openCommentBox(page);
			await scrollToFoot(save);
			await page.setViewportSize(WITH_KEYBOARD);
			await expect.poll(() => outOfSight(save)).toBeLessThanOrEqual(1);
			await expect(field).toBeFocused();
			expect(await outOfSight(field)).toBeLessThanOrEqual(1);
		} finally {
			await world.close();
		}
	});

	test('the reader who moved the page since keeps where they are', async ({ page }) => {
		const world = await makeJourneyWorld();
		try {
			const { address } = await world.command([], await world.repository('tested'));
			await page.goto(address);
			const { field, save } = await openCommentBox(page);
			await scrollToFoot(save);
			// A wheel is the reader's own moving of the page, though it moves nothing here.
			await page.mouse.wheel(0, 1);
			await stillScroll(page);
			const before = await page.evaluate(() => window.scrollY);
			const resized = page.evaluate(
				() =>
					new Promise<void>((resolve) => {
						window.visualViewport?.addEventListener(
							'resize',
							() => {
								resolve();
							},
							{ once: true }
						);
					})
			);
			await page.setViewportSize(WITH_KEYBOARD);
			await resized;
			// Frames for anything the resize would set off to have happened.
			await twoFrames(page);
			await expect(field).toBeFocused();
			expect(await page.evaluate(() => window.scrollY)).toBe(before);
			expect(await outOfSight(save)).toBeGreaterThan(0);
		} finally {
			await world.close();
		}
	});

	test('a tap on the field brings the box back into view as the keyboard opens again', async ({
		page
	}) => {
		const world = await makeJourneyWorld();
		try {
			const { address } = await world.command([], await world.repository('tested'));
			await page.goto(address);
			const { field, save } = await openCommentBox(page);
			await scrollToFoot(save);
			// The reader moved the page, then taps the field that still has the keyboard,
			// as they do to bring back an on-screen keyboard they put away.
			await page.mouse.wheel(0, 1);
			await stillScroll(page);
			await field.tap();
			await expect(field).toBeFocused();
			await page.setViewportSize(WITH_KEYBOARD);
			await expect.poll(() => outOfSight(save)).toBeLessThanOrEqual(1);
		} finally {
			await world.close();
		}
	});
});
