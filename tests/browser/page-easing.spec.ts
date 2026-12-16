import { expect, test, type Page } from '@playwright/test';
import { openLongDelve } from '../support/long-delve.ts';
import { EASE_MS } from '../../src/lib/ui/viewer/page-mover.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

// Journeys run with reduced motion, so a move jumps there. Without it, a move
// the page makes eases into place over a few frames (`page-mover.ts`).
test.use({ reducedMotion: 'no-preference', viewport: { width: 880, height: 500 } });

// Include the frame that starts the move and a frame after it lands.
const MOVE = EASE_MS + 2 * 16;

async function controlMotion(page: Page): Promise<void> {
	await page.clock.install({ time: 0 });
	await page.clock.pauseAt(60_000);
}

/** Sample every frame of one keyboard move, even on a busy runner. */
async function nextFile(page: Page): Promise<number[]> {
	const recording = await page.evaluateHandle((frames) => {
		const seen: number[] = [];
		const record = (): void => {
			seen.push(window.scrollY);
			if (seen.length < frames) requestAnimationFrame(record);
		};
		requestAnimationFrame(record);
		return seen;
	}, MOVE / 16);
	try {
		await page.keyboard.press('j');
		await page.clock.runFor(MOVE);
		return await recording.jsonValue();
	} finally {
		await recording.dispose();
	}
}

test('a move to the next file jumps under the compact bar with reduced motion and otherwise eases into place', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.setViewportSize({ width: 1000, height: 600 });
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await openLongDelve(page, world);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		await controlMotion(page);
		const toggle = (name: string) => page.getByRole('button', { name, exact: true });
		await page.keyboard.press('j');
		await expect(toggle('first.txt')).toBeFocused();
		const compact = page.locator('header.delve.compact');
		await expect(compact).toHaveCount(0);
		const from = await page.evaluate(() => window.scrollY);
		const jumped = await nextFile(page);
		await expect(toggle('second.txt')).toBeFocused();
		await expect(compact).toHaveCount(1);
		const start = jumped.at(-1) ?? 0;
		expect(start - from).toBeGreaterThan(1000);
		// No correction after the bar folds. The file lands one margin below it.
		expect(new Set(jumped.filter((y) => y !== from))).toEqual(new Set([start]));
		const gap = await page.evaluate(() => {
			const header = document.querySelector('header.delve');
			const part = document.activeElement?.closest('article.part');
			if (header === null || part == null) throw new Error('No bar or part focused.');
			return part.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
		});
		expect(gap).toBe(16);

		await page.emulateMedia({ reducedMotion: 'no-preference' });
		const eased = await nextFile(page);
		await expect(toggle('third.txt')).toBeFocused();
		const end = eased.at(-1) ?? 0;
		expect(end - start).toBeGreaterThan(1000);
		const between = eased.filter((y) => y > start + 1 && y < end - 1);
		expect(between.length).toBeGreaterThanOrEqual(3);
		expect(eased).toEqual([...eased].sort((a, b) => a - b));
	} finally {
		await world.close();
	}
});

test('typing straight after a comment box opens puts it wholly in view rather than stopping its move partway', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const line = page
			.getByRole('article', { name: 'first.txt' })
			.getByRole('button', { name: /line 20, after/ });
		// The line at the foot of the room the bar and the dock leave, so its box opens below it.
		await line.evaluate((element) => {
			const style = getComputedStyle(document.documentElement);
			const foot = window.innerHeight - (parseFloat(style.scrollPaddingBottom) || 0);
			window.scrollBy(0, element.getBoundingClientRect().bottom - foot + 2);
			if (element instanceof HTMLElement) element.focus({ preventScroll: true });
		});
		await controlMotion(page);
		await page.keyboard.press('c');
		await page.keyboard.type('Hi');
		const field = page.getByRole('textbox', { name: 'Comment', exact: true });
		await expect(field).toHaveValue('Hi');
		const save = page.getByRole('button', { name: 'Save comment', exact: true });
		const inRoom = (element: Element): boolean => {
			const style = getComputedStyle(document.documentElement);
			const top = parseFloat(style.scrollPaddingTop) || 0;
			const bottom = window.innerHeight - (parseFloat(style.scrollPaddingBottom) || 0);
			const box = element.getBoundingClientRect();
			return box.top >= top - 1 && box.bottom <= bottom + 1;
		};
		await page.clock.runFor(MOVE);
		expect(await save.evaluate(inRoom)).toBe(true);
		expect(await field.evaluate(inRoom)).toBe(true);
	} finally {
		await world.close();
	}
});

/**
 * Opens the steps for having an agent sort the shop's Delve, their commands
 * held back, on a window `height` tall; `release` lets them come.
 */
async function openStepsHeld(page: Page, height: number, failFirst = false) {
	const world = await makeJourneyWorld();
	const directory = await world.repository('shop');
	await page.setViewportSize({ width: 1280, height });
	await page.goto((await world.command([], directory)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	// The declarations panel changes both the next keyboard stop and the scroll range.
	await expect(page.getByRole('button', { name: /^Declarations changed/ })).toHaveCount(1);
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	const held = Promise.withResolvers<undefined>();
	let failing = failFirst;
	await page.route('**/api/diffs/*/agent', async (route) => {
		if (failing) {
			failing = false;
			await route.fulfill({ status: 400, json: {} });
			return;
		}
		await held.promise;
		await route.continue();
	});
	const button = page.getByRole('button', { name: 'Have an agent sort this', exact: true });
	await controlMotion(page);
	await button.click();
	const steps = page.getByRole('region', { name: 'Have a coding agent sort this Delve' });
	if (!failFirst) {
		await expect(steps.getByText('Working out the commands for this Delve…')).toBeVisible();
		await page.clock.runFor(MOVE);
	}
	const arrived = async (): Promise<void> => {
		await expect(steps.getByRole('button', { name: 'Copy the sentence' })).toBeAttached();
		await page.clock.runFor(MOVE);
	};
	const release = async (): Promise<void> => {
		held.resolve(undefined);
		await arrived();
	};
	return { world, button, steps, held, arrived, release };
}

/** The window's scroll, and the furthest it goes. */
function scrollAndEnd(page: Page): Promise<{ y: number; end: number }> {
	return page.evaluate(() => ({
		y: window.scrollY,
		end: document.documentElement.scrollHeight - window.innerHeight
	}));
}

// The steps, wholly in view as the reader moves on with `j`, come once its
// move has arrived, or while it is under way: either way the move went on
// towards the first file, as far as the page goes, past the steps, and stays.
test('steps that come once the reader has moved on, after their move arrived, leave the page where it went', async ({
	page
}) => {
	const { world, release } = await openStepsHeld(page, 1100);
	try {
		await page.keyboard.press('j');
		await page.clock.runFor(MOVE);
		// As far as the page went then: the steps, still working out their commands, are short.
		const arrived = await scrollAndEnd(page);
		expect(arrived.y).toBeGreaterThan(0);
		expect(arrived.y).toBe(arrived.end);
		await release();
		const { y, end } = await scrollAndEnd(page);
		expect(y).toBeGreaterThan(300);
		expect(y).toBe(end);
	} finally {
		await world.close();
	}
});

// The page's clock is held partway through the move, so the steps come while it
// is under way however fast or slow the machine is: the move then goes on, and
// arrives, as if they had not come.
test('steps that come while the reader’s move is under way leave the move to arrive', async ({
	page
}) => {
	const { world, steps, held } = await openStepsHeld(page, 1100);
	try {
		const start = await page.evaluate(() => window.scrollY);
		await page.keyboard.press('j');
		// A few frames of the move's 240 milliseconds.
		await page.clock.runFor(64);
		const partway = await page.evaluate(() => window.scrollY);
		expect(partway).toBeGreaterThan(start);
		// The steps come with the clock held: the move is where it was, partway.
		held.resolve(undefined);
		await expect(steps.getByRole('button', { name: 'Copy the sentence' })).toBeAttached();
		const { y: arrivedAt } = await scrollAndEnd(page);
		expect(arrivedAt).toBe(partway);
		await page.clock.runFor(MOVE);
		const { y, end } = await scrollAndEnd(page);
		expect(arrivedAt).toBeLessThan(y);
		expect(y).toBeGreaterThan(300);
		expect(y).toBe(end);
	} finally {
		await world.close();
	}
});

test('steps that come while the reader stays where they asked for them are brought into view', async ({
	page
}) => {
	// J20's window, where the steps, once they come, end below the dock's top.
	const { world, button, release } = await openStepsHeld(page, 800);
	try {
		const before = await page.evaluate(() => window.scrollY);
		await release();
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
		const steps = page.getByRole('region', { name: 'Have a coding agent sort this Delve' });
		const { bottom } = await steps.evaluate((region) => region.getBoundingClientRect());
		const dockTop = await page
			.getByRole('region', { name: 'Your review' })
			.evaluate((dock) => dock.getBoundingClientRect().top);
		expect(bottom).toBeLessThanOrEqual(dockTop);
		await expect(button).toBeFocused();
	} finally {
		await world.close();
	}
});

for (const how of ['the pointer', 'the keyboard'] as const) {
	test(`steps that come once Try again is pressed with ${how} after asking failed are brought into view, the keyboard on the button`, async ({
		page
	}) => {
		// J20's window, where the steps, once they come, end below the dock's top.
		const { world, button, steps, release } = await openStepsHeld(page, 800, true);
		try {
			const again = steps.getByRole('button', { name: 'Try again', exact: true });
			await expect(again).toBeVisible();
			// A press anywhere else on the page, or a key, would be the reader moving on.
			if (how === 'the pointer') {
				await again.click();
			} else {
				await again.focus();
				await page.keyboard.press('Enter');
			}
			const before = await page.evaluate(() => window.scrollY);
			await release();
			expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
			const { bottom } = await steps.evaluate((region) => region.getBoundingClientRect());
			const dockTop = await page
				.getByRole('region', { name: 'Your review' })
				.evaluate((dock) => dock.getBoundingClientRect().top);
			expect(bottom).toBeLessThanOrEqual(dockTop);
			// Try again is gone: the keyboard is back on the button that opened the steps.
			await expect(button).toBeFocused();
		} finally {
			await world.close();
		}
	});
}

// Only Try again's own keyboard is handed back: once the focus has left it, as
// the reader setting it down, the steps that come leave the focus where it is.
test('steps that come after the focus left Try again leave the keyboard where it is', async ({
	page
}) => {
	const { world, button, steps, release } = await openStepsHeld(page, 800, true);
	try {
		const again = steps.getByRole('button', { name: 'Try again', exact: true });
		await expect(again).toBeVisible();
		// Asked again by script and the focus let go of, with no input that moves on.
		await again.evaluate((element) => {
			if (!(element instanceof HTMLElement)) throw new Error('Try again is no element.');
			element.focus();
			element.click();
			element.blur();
		});
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
		await release();
		await expect(button).not.toBeFocused();
		expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
	} finally {
		await world.close();
	}
});
