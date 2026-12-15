import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

// Journeys run with reduced motion, so a move jumps there. Without it, a move
// the page makes eases into place over a few frames (`page-mover.ts`).
test.use({ reducedMotion: 'no-preference', viewport: { width: 880, height: 500 } });

/** The window's scroll on every frame while `act` runs and for a while after. */
async function scrollsDuring(page: Page, act: () => Promise<void>): Promise<number[]> {
	const recording = page.evaluate(
		() =>
			new Promise<number[]>((resolve) => {
				const seen: number[] = [];
				const start = performance.now();
				const record = (): void => {
					seen.push(window.scrollY);
					if (performance.now() - start < 800) requestAnimationFrame(record);
					else resolve(seen);
				};
				requestAnimationFrame(record);
			})
	);
	await act();
	return recording;
}

test('a move to the next file eases into place, and jumps with reduced motion', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('reading');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.commit('Base for the easing check');
		for (const name of ['first.txt', 'second.txt', 'third.txt']) {
			await repo.write(name, Array.from({ length: 130 }, (_, i) => `${name} ${i + 1}\n`).join(''));
		}
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const toggle = (name: string) => page.getByRole('button', { name, exact: true });
		await page.keyboard.press('j');
		await expect(toggle('first.txt')).toBeFocused();

		const scrolled = (): Promise<number> => page.evaluate(() => window.scrollY);
		const start = await scrolled();
		const eased = await scrollsDuring(page, () => page.keyboard.press('j'));
		await expect(toggle('second.txt')).toBeFocused();
		const end = eased.at(-1) ?? 0;
		expect(end - start).toBeGreaterThan(1000);
		// Several frames on the way, each further along, none past where it stops.
		const between = eased.filter((y) => y > start + 1 && y < end - 1);
		expect(between.length).toBeGreaterThanOrEqual(3);
		expect(eased).toEqual([...eased].sort((a, b) => a - b));

		await page.emulateMedia({ reducedMotion: 'reduce' });
		const from = await scrolled();
		const jumped = await scrollsDuring(page, () => page.keyboard.press('j'));
		await expect(toggle('third.txt')).toBeFocused();
		const to = jumped.at(-1) ?? 0;
		expect(to - from).toBeGreaterThan(1000);
		// There at once: from the first frame that moved, every one is where it stops.
		const moved = jumped.slice(jumped.findIndex((y) => y !== from));
		expect(moved.filter((y) => y !== to)).toEqual([]);
	} finally {
		await world.close();
	}
});

test('typing straight after a comment box opens puts it wholly in view rather than stopping its move partway', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('reading');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.commit('Base for the typing check');
		await repo.write(
			'first.txt',
			Array.from({ length: 130 }, (_, i) => `line ${i + 1}\n`).join('')
		);
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);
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
		// Once the page has stopped moving: where it stopped, not where it went next.
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					let last = window.scrollY;
					let still = 0;
					const watch = (): void => {
						still = window.scrollY === last ? still + 1 : 0;
						last = window.scrollY;
						if (still >= 20) resolve();
						else requestAnimationFrame(watch);
					};
					requestAnimationFrame(watch);
				})
		);
		expect(await save.evaluate(inRoom)).toBe(true);
		expect(await field.evaluate(inRoom)).toBe(true);
	} finally {
		await world.close();
	}
});

/** Waits until the window's scroll has not changed for 20 frames. */
async function stillness(page: Page): Promise<void> {
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				let last = window.scrollY;
				let still = 0;
				const watch = (): void => {
					still = window.scrollY === last ? still + 1 : 0;
					last = window.scrollY;
					if (still >= 20) resolve();
					else requestAnimationFrame(watch);
				};
				requestAnimationFrame(watch);
			})
	);
}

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
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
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
	await button.click();
	const steps = page.getByRole('region', { name: 'Have a coding agent sort this Delve' });
	if (!failFirst) {
		await expect(steps.getByText('Working out the commands for this Delve…')).toBeVisible();
	}
	const arrived = async (): Promise<void> => {
		await expect(steps.getByRole('button', { name: 'Copy the sentence' })).toBeAttached();
		await stillness(page);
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
		await stillness(page);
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
		await stillness(page);
		const start = await page.evaluate(() => window.scrollY);
		await page.clock.install();
		await page.clock.pauseAt(Date.now() + 1000);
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
		await page.clock.runFor(1000);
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
