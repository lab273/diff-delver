/**
 * Replying to a thread of an earlier review, in the journey browser: pressing
 * Reply brings the whole reply box into view, the field and Save reply under
 * it, clear of the bars at the top and the dock, as a new comment's box is;
 * on a phone among the lines, on a short window among the lines, with motion
 * allowed, where the page eases there in one move, and in the dock's list,
 * whose body scrolls within itself.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

const cart = (body: string): string =>
	`export function total(items: number[]): number {\n${body}\n}\n`;

/** A version 2 that rewrites cart.ts's line 2, so its thread is drawn among the lines. */
const REWRITTEN = cart('\treturn items.reduce((sum, item) => sum + item, 1);');
/** A version 2 that removes cart.ts's line 2, so its thread is listed in full in the dock. */
const REMOVED = 'export function total(items: number[]): number {\n}\n';

/** Opens the `tested` repository with a comment of review 1 on cart.ts's line 2, then version 2. */
async function openWithEarlierThread(
	page: Page,
	world: Awaited<ReturnType<typeof makeJourneyWorld>>,
	version2: string
): Promise<void> {
	const directory = await world.repository('tested');
	const repo = GitRepo.open(absolutePath(directory));
	const { address } = await world.command([], directory);
	await page.goto(address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
	await page
		.getByRole('article', { name: 'src/cart.ts' })
		.getByRole('button', { name: /line 2, after/ })
		.focus();
	await page.keyboard.press('c');
	await page.keyboard.type('Why start from zero?');
	await page.keyboard.press('Control+Enter');
	await expect(
		page
			.getByRole('article', { name: 'src/cart.ts' })
			.getByText('Why start from zero?', { exact: true })
	).toBeVisible();
	const toggle = page
		.getByRole('region', { name: 'Your review' })
		.getByRole('button', { name: 'Your review', exact: true });
	await toggle.click();
	await page.getByRole('button', { name: 'Finish and copy' }).click();
	await expect(page.getByText(/Review 1 is finished/).first()).toBeVisible();
	await toggle.click();
	await repo.write('src/cart.ts', version2);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await page.getByRole('button', { name: 'Update', exact: true }).click();
	await expect(page.getByText(/Updated to version 2/).first()).toBeVisible();
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

/**
 * Scrolls the page so `button` sits at the foot of the room the bars and the
 * dock leave, or, `under`, just below it, behind the dock.
 */
async function scrollToFoot(button: Locator, under = false): Promise<void> {
	await button.evaluate((element, under) => {
		const style = getComputedStyle(document.documentElement);
		const foot = window.innerHeight - (parseFloat(style.scrollPaddingBottom) || 0);
		const box = element.getBoundingClientRect();
		window.scrollBy(0, under ? box.top - foot - 4 : box.bottom - foot + 2);
	}, under);
}

/** Whether `element` is wholly within the room the page's bars and dock leave, or within `within`. */
async function expectInRoom(element: Locator, within?: Locator): Promise<void> {
	const room = within
		? await within.evaluate((body) => {
				const box = body.getBoundingClientRect();
				return { top: box.top, bottom: box.bottom };
			})
		: await element.evaluate(() => {
				const style = getComputedStyle(document.documentElement);
				return {
					top: parseFloat(style.scrollPaddingTop) || 0,
					bottom: window.innerHeight - (parseFloat(style.scrollPaddingBottom) || 0)
				};
			});
	await expect
		.poll(async () =>
			element.evaluate((node, { top, bottom }) => {
				const rect = node.getBoundingClientRect();
				return rect.top >= top - 1 && rect.bottom <= bottom + 1;
			}, room)
		)
		.toBe(true);
}

async function replyAmongLines(page: Page, under = false): Promise<void> {
	const thread = page.locator('article[data-thread]');
	const reply = thread.getByRole('button', { name: /^Reply to / });
	await scrollToFoot(reply, under);
	await reply.evaluate((element) => {
		element.focus({ preventScroll: true });
	});
	await page.keyboard.press('Enter');
	const field = thread.getByRole('textbox', { name: 'Your reply', exact: true });
	await expect(field).toBeFocused();
	await expectInRoom(field);
	await expectInRoom(thread.getByRole('button', { name: 'Save reply', exact: true }));
}

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

	test('Reply among the lines brings the field and Save reply into view', async ({ page }) => {
		const world = await makeJourneyWorld();
		try {
			await openWithEarlierThread(page, world, REWRITTEN);
			await replyAmongLines(page);
		} finally {
			await world.close();
		}
	});
});

test.describe('on a short window', () => {
	test.use({ viewport: { width: 1280, height: 560 } });

	test('Reply among the lines brings the field and Save reply into view', async ({ page }) => {
		const world = await makeJourneyWorld();
		try {
			await openWithEarlierThread(page, world, REWRITTEN);
			await replyAmongLines(page);
		} finally {
			await world.close();
		}
	});

	test.describe('with motion allowed', () => {
		// Journeys jump with reduced motion; here the page eases, so a second move
		// begun at once would stop the first where it was. Reply starts behind the
		// dock, so its label, as well as Save reply, is out of view.
		test.use({ reducedMotion: 'no-preference' });

		test('Reply among the lines eases the field and Save reply into view in one move', async ({
			page
		}) => {
			const world = await makeJourneyWorld();
			try {
				await openWithEarlierThread(page, world, REWRITTEN);
				await replyAmongLines(page, true);
			} finally {
				await world.close();
			}
		});
	});

	test('Reply in the dock brings the field and Save reply into its body', async ({ page }) => {
		const world = await makeJourneyWorld();
		try {
			await openWithEarlierThread(page, world, REMOVED);
			const dock = page.getByRole('region', { name: 'Your review' });
			const toggle = dock.getByRole('button', { name: 'Your review', exact: true });
			if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
			const body = page.locator('[data-footer-body]');
			const listed = dock.locator('article[data-listed-thread]');
			const reply = listed.getByRole('button', { name: /^Reply to / });
			// Reply at the foot of the dock's body, so the box would open below it.
			await reply.evaluate((element) => {
				const scroller = element.closest('[data-footer-body]');
				if (!(scroller instanceof HTMLElement)) return;
				scroller.scrollTop +=
					element.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom + 2;
			});
			await reply.evaluate((element) => {
				element.focus({ preventScroll: true });
			});
			await page.keyboard.press('Enter');
			const field = listed.getByRole('textbox', { name: 'Your reply', exact: true });
			await expect(field).toBeFocused();
			await expectInRoom(field, body);
			await expectInRoom(listed.getByRole('button', { name: 'Save reply', exact: true }), body);
		} finally {
			await world.close();
		}
	});
});
