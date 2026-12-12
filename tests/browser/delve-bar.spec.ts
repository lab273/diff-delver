import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';
import {
	SCROLL_STARTS_WITHIN_FRAMES,
	SCROLL_STARTS_WITHIN_MS
} from '../../src/lib/ui/viewer/reader-input.ts';

// A Delve's bar (DESIGN 8.2): its tools are never cut off however long the
// title, it draws in as the reader scrolls down and opens out as they scroll up,
// and neither moves the code. Journeys run with reduced motion; here the bar
// slides, as it does for most people.
test.use({ reducedMotion: 'no-preference', viewport: { width: 1000, height: 600 } });

const LONG_SUBJECTS = [
	'Read every price list in one pass, keep the words of each line as they were written, and say which of them changed since the shop last looked at its prices',
	'Write the prices out again in the order the shop reads them, with the old price beside each one that changed and a line that says how many changed in all'
];

/** A Delve of two commits with long subjects, and enough lines to scroll, opened. */
async function openLongDelve(page: Page, world: JourneyWorld): Promise<void> {
	const directory = await world.repository('reading');
	const repo = GitRepo.open(absolutePath(directory));
	await repo.commit('Before the long ones');
	const from = (await repo.git('rev-parse', 'HEAD')).trim();
	for (const [n, subject] of LONG_SUBJECTS.entries()) {
		for (const name of ['first.txt', 'second.txt', 'third.txt']) {
			const lines = Array.from({ length: 80 }, (_, i) => `${name} ${String(i + n)}\n`);
			await repo.write(name, lines.join(''));
		}
		await repo.commit(subject);
	}
	const to = (await repo.git('rev-parse', 'HEAD')).trim();
	await page.goto((await world.command(['open', `${from}..${to}`], directory)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(
		page.getByRole('heading', { level: 1, name: /^2 commits: “Read every/ })
	).toBeVisible();
}

const bar = (page: Page) => page.locator('header.delve');
const compact = (page: Page) => page.locator('header.delve.compact');

/**
 * Where what follows the bar starts in the document: were the bar to take more
 * or less room in the page, everything under it would move on the screen.
 */
function underTheBar(page: Page): Promise<number> {
	return bar(page).evaluate((header) => {
		const next = header.nextElementSibling;
		if (next === null) throw new Error('Nothing follows the bar.');
		return next.getBoundingClientRect().top + window.scrollY;
	});
}

/** The window's scroll on every frame while `act` runs and for a while after. */
async function scrollsDuring(page: Page, act: () => Promise<void>): Promise<number[]> {
	const recording = page.evaluate(
		() =>
			new Promise<number[]>((resolve) => {
				const seen: number[] = [];
				const start = performance.now();
				const record = (): void => {
					seen.push(window.scrollY);
					if (performance.now() - start < 500) requestAnimationFrame(record);
					else resolve(seen);
				};
				requestAnimationFrame(record);
			})
	);
	await act();
	return recording;
}

/** Where the window's scroll is once a move under way has arrived: the same for ten frames. */
function settledScroll(page: Page): Promise<number> {
	return page.evaluate(
		() =>
			new Promise<number>((resolve) => {
				let last = window.scrollY;
				let still = 0;
				const look = (): void => {
					still = window.scrollY === last ? still + 1 : 0;
					last = window.scrollY;
					if (still >= 10) resolve(last);
					else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			})
	);
}

test('the tools keep their place beside a long title at every width', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		for (const width of [1280, 1000, 760, 600, 390]) {
			await page.setViewportSize({ width, height: 600 });
			const place = await page.evaluate(() => {
				const box = (selector: string): DOMRect | undefined =>
					document.querySelector(selector)?.getBoundingClientRect();
				const tools = box('[role="group"][aria-label="Tools"]');
				const title = box('h1');
				if (tools === undefined || title === undefined) throw new Error('No tools or title.');
				const overlap =
					tools.left < title.right &&
					title.left < tools.right &&
					tools.top < title.bottom &&
					title.top < tools.bottom;
				return { right: tools.right, overlap };
			});
			expect(place.right, `the tools at ${String(width)} pixels`).toBeLessThanOrEqual(width);
			expect(place.overlap, `the tools over the title at ${String(width)} pixels`).toBe(false);
			await expect(page.getByRole('button', { name: /^More/ })).toBeInViewport({ ratio: 1 });
		}
	} finally {
		await world.close();
	}
});

test('scrolling down draws the bar in and up opens it out, never moving the code', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		const before = await underTheBar(page);
		const fullHeight = await bar(page).evaluate((header) => header.getBoundingClientRect().height);

		await page.mouse.move(600, 400);
		await page.mouse.wheel(0, 900);
		await expect(compact(page)).toHaveCount(1);
		expect(await underTheBar(page)).toBe(before);
		// Drawn in, it keeps its room in the page: only its last line is in the window.
		expect(await bar(page).evaluate((header) => header.getBoundingClientRect().height)).toBe(
			fullHeight
		);
		const shown = await bar(page).evaluate((header) => header.getBoundingClientRect().bottom);
		expect(shown).toBeLessThan(fullHeight);

		await page.mouse.wheel(0, -200);
		await expect(compact(page)).toHaveCount(0);
		expect(await underTheBar(page)).toBe(before);
	} finally {
		await world.close();
	}
});

test('the page’s own scrolling keeps the bar as it is, and a move down the page draws it in', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		// The page's own scrolling, as when it keeps the reader's place, changes nothing.
		await page.evaluate(() => {
			window.scrollBy(0, 700);
		});
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(700);
		await expect(compact(page)).toHaveCount(0);
		await page.evaluate(() => {
			window.scrollTo(0, 0);
		});
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

		// A move the page makes down the page, past the bar, draws it in; one up the
		// page leaves it as it is.
		const toggle = (name: string) => page.getByRole('button', { name, exact: true });
		for (const name of ['first.txt', 'second.txt', 'third.txt']) {
			await page.keyboard.press('j');
			await expect(toggle(name)).toBeFocused();
			await settledScroll(page);
		}
		await expect(compact(page)).toHaveCount(1);
		await page.keyboard.press('k');
		await expect(toggle('second.txt')).toBeFocused();
		await settledScroll(page);
		await expect(compact(page)).toHaveCount(1);

		const settled = await settledScroll(page);
		await page.evaluate(() => {
			window.scrollBy(0, -40);
		});
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(settled - 40);
		await expect(compact(page)).toHaveCount(1);

		// The keyboard in the bar opens it out.
		await page.getByRole('button', { name: 'Search', exact: true }).focus();
		await expect(compact(page)).toHaveCount(0);
	} finally {
		await world.close();
	}
});

/** Presses a control in the bar, or the page, with the mouse or a finger, then scrolls down as a reader. */
async function pressThenRead(page: Page, touch: boolean): Promise<void> {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		const press = async (
			name: RegExp | string,
			role: 'button' | 'menuitemradio'
		): Promise<void> => {
			const control = page.getByRole(role, { name, exact: typeof name === 'string' });
			if (touch) await control.tap();
			else await control.click();
		};
		const pressAt = async (x: number, y: number): Promise<void> => {
			if (touch) await page.touchscreen.tap(x, y);
			else await page.mouse.click(x, y);
		};
		// A menu opened by a press keeps the bar full while it is open, and only then.
		await press(/^View/, 'button');
		const sideBySide = /^Side by side/;
		await press(sideBySide, 'menuitemradio');
		await page.mouse.move(200, 500);
		await page.mouse.wheel(0, 900);
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
		await expect(compact(page)).toHaveCount(0);
		// A press elsewhere puts the menu away: below it, which on a phone reaches far down the window.
		const menu = await page.getByRole('menu').boundingBox();
		if (menu === null) throw new Error('The View menu is not drawn.');
		const below = Math.max(500, menu.y + menu.height + 40);
		const height = page.viewportSize()?.height ?? 0;
		if (below > height - 10) throw new Error('The View menu leaves no room below it to press.');
		await pressAt(200, below);
		await expect(page.getByRole('menuitemradio', { name: sideBySide })).toBeHidden();
		await settledScroll(page);
		await page.mouse.wheel(0, 300);
		await expect(compact(page)).toHaveCount(1);

		// Search, pressed and put away again by a press, leaves the bar free too.
		await page.mouse.wheel(0, -100);
		await expect(compact(page)).toHaveCount(0);
		await press('Search', 'button');
		await expect(page.getByRole('searchbox')).toBeFocused();
		await press('Close', 'button');
		await expect(page.getByRole('searchbox')).toBeHidden();
		await settledScroll(page);
		await page.mouse.wheel(0, 300);
		await expect(compact(page)).toHaveCount(1);
	} finally {
		await world.close();
	}
}

test('a press that leaves focus in the bar still lets it draw in', async ({ page }) => {
	await pressThenRead(page, false);
});

test('the keyboard moving through the drawn-in bar, and a menu of it, never scrolls the page', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		await page.mouse.move(600, 400);
		await page.mouse.wheel(0, 900);
		await expect(compact(page)).toHaveCount(1);
		const scrolled = await settledScroll(page);
		expect(scrolled).toBeGreaterThan(300);

		// From nothing focused, Tab goes through the bar: the name, the title, Search, Open file,
		// View and More. Each is on the screen already, so none of them moves the page.
		const more = page.getByRole('button', { name: /^More/ });
		const reached: string[] = [];
		for (let press = 0; press < 12; press++) {
			await page.keyboard.press('Tab');
			reached.push(await page.evaluate(() => document.activeElement?.textContent.trim() ?? ''));
			expect(await settledScroll(page), `after Tab reached “${reached.join('”, “')}”`).toBe(
				scrolled
			);
			if (await more.evaluate((button) => button === document.activeElement)) break;
		}
		await expect(more).toBeFocused();
		// The keyboard in it holds it full.
		await expect(compact(page)).toHaveCount(0);

		// Its menu, opened and gone through with the keys, leaves the page where it was too.
		await page.keyboard.press('Enter');
		await expect(page.getByRole('menu')).toBeVisible();
		for (const key of ['ArrowDown', 'ArrowDown', 'End', 'ArrowUp', 'Home']) {
			await page.keyboard.press(key);
			expect(await settledScroll(page), `after ${key} in the menu`).toBe(scrolled);
		}
		await page.keyboard.press('Escape');
		await expect(more).toBeFocused();
		expect(await settledScroll(page)).toBe(scrolled);
	} finally {
		await world.close();
	}
});

test('Tab from nothing focused to More, with the bar opened out while scrolled down, never scrolls the page', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		await page.mouse.move(600, 400);
		await page.mouse.wheel(0, 900);
		await expect(compact(page)).toHaveCount(1);
		await page.mouse.wheel(0, -200);
		await expect(compact(page)).toHaveCount(0);
		const scrolled = await settledScroll(page);
		expect(scrolled).toBeGreaterThan(300);
		await page.evaluate(() => {
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		});

		const more = page.getByRole('button', { name: /^More/ });
		for (let press = 0; press < 12; press++) {
			await page.keyboard.press('Tab');
			expect(await settledScroll(page), `after Tab ${String(press + 1)}`).toBe(scrolled);
			if (await more.evaluate((button) => button === document.activeElement)) break;
		}
		await expect(more).toBeFocused();
	} finally {
		await world.close();
	}
});

// The dock along the foot is always on the screen too, and has the same margin at its end.
test('Tab from the last line of the diff into the dock, and through it, never scrolls the page', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		await page.mouse.move(600, 400);
		await page.mouse.wheel(0, 20_000);
		await settledScroll(page);
		// A little short of the page's end, so the page could scroll down, with the last line
		// still above the dock.
		await page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight - window.innerHeight - 30);
		});
		const toggle = page.getByRole('button', { name: 'Your review', exact: true });
		const numbers = page.locator('button[aria-label^="Comment on, flag or ask about line"]');
		await expect(numbers.last()).toBeInViewport();
		await settledScroll(page);
		// The keyboard on the last line's number, as a click on its code puts it.
		await numbers.last().evaluate((number) => {
			if (number instanceof HTMLElement) number.focus({ preventScroll: true });
		});
		const scrolled = await settledScroll(page);

		await page.keyboard.press('Tab');
		await expect(toggle).toBeFocused();
		expect(await settledScroll(page), 'after Tab reached Your review').toBe(scrolled);

		// Opened, Tab to its box and Shift+Tab back leave the page where it was too.
		await page.keyboard.press('Enter');
		const words = page.getByRole('textbox', { name: /^Your overall review/ });
		await expect(words).toBeVisible();
		await page.keyboard.press('Tab');
		await expect(words).toBeFocused();
		expect(await settledScroll(page), 'after Tab to the box').toBe(scrolled);
		await page.keyboard.press('Shift+Tab');
		await expect(toggle).toBeFocused();
		expect(await settledScroll(page), 'after Shift+Tab back').toBe(scrolled);
	} finally {
		await world.close();
	}
});

// Tab past the dock's last control goes to the browser's own controls, here to nothing, and
// Shift+Tab back gives the keyboard to that control again, put away or open (dd-daq.81).
for (const open of [false, true]) {
	test(`Shift+Tab back in from past the end, the dock ${open ? 'open' : 'put away'}, never scrolls the page`, async ({
		page
	}) => {
		const world = await makeJourneyWorld();
		try {
			await openLongDelve(page, world);
			const dock = page.locator('[data-overall-review]');
			let last = page.getByRole('button', { name: 'Your review', exact: true });
			if (open) {
				await last.click();
				// Something to finish, so the last control is at the foot of the dock's body.
				await page.getByRole('textbox', { name: /^Your overall review/ }).fill('Reads well.');
				last = dock.getByRole('button', { name: 'Show what will be copied' });
			}
			await expect(last).toBeVisible();
			await page.evaluate(() => {
				window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) / 2);
			});
			const scrolled = await settledScroll(page);
			expect(scrolled).toBeGreaterThan(300);
			await last.evaluate((control) => {
				if (control instanceof HTMLElement) control.focus({ preventScroll: true });
			});
			await page.keyboard.press('Tab');
			await expect
				.poll(() => page.evaluate(() => document.activeElement === document.body))
				.toBe(true);
			expect(await settledScroll(page), 'after Tab past the end').toBe(scrolled);

			await page.keyboard.press('Shift+Tab');
			await expect(last).toBeFocused();
			expect(await settledScroll(page), 'after Shift+Tab back in').toBe(scrolled);
		} finally {
			await world.close();
		}
	});
}

// From the browser's own controls the window takes the focus back first, then the dock's last
// control has it, from nothing. Headless Chromium has no controls to Tab into, so the test plays
// both: the window's focus event, then focus that scrolls as the browser's would (dd-daq.81).
test('focus coming back to the open dock as the window takes the focus back never scrolls the page', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		const dock = page.locator('[data-overall-review]');
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		await page.getByRole('textbox', { name: /^Your overall review/ }).fill('Reads well.');
		const last = dock.getByRole('button', { name: 'Show what will be copied' });
		await expect(last).toBeVisible();
		await page.evaluate(() => {
			window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) / 2);
		});
		const scrolled = await settledScroll(page);
		expect(scrolled).toBeGreaterThan(300);
		await page.evaluate(() => {
			const focused = document.activeElement;
			if (focused instanceof HTMLElement) focused.blur();
		});
		expect(await settledScroll(page), 'after the keyboard left the page').toBe(scrolled);

		await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
		await last.evaluate((control) => {
			if (control instanceof HTMLElement) control.focus();
		});
		await expect(last).toBeFocused();
		expect(await settledScroll(page), 'after the window took the focus back').toBe(scrolled);
	} finally {
		await world.close();
	}
});

test.describe('on a phone', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 700 } });

	test('a tap that leaves focus in the bar still lets it draw in', async ({ page }) => {
		await pressThenRead(page, true);
	});

	test('the page’s own scroll up just after a tap leaves the bar drawn in', async ({ page }) => {
		const world = await makeJourneyWorld();
		try {
			await openLongDelve(page, world);
			await page.mouse.move(200, 500);
			await page.mouse.wheel(0, 900);
			await expect(compact(page)).toHaveCount(1);
			const settled = await settledScroll(page);
			// The page answers the tap by scrolling up on its own, as when it brings a
			// box the tap opened into view: a tap scrolls nothing, so that is the page's.
			await page.evaluate(() => {
				window.addEventListener(
					'click',
					() => {
						window.scrollBy(0, -150);
					},
					{ once: true }
				);
			});
			await page.touchscreen.tap(200, 500);
			await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(settled - 150);
			await settledScroll(page);
			await expect(compact(page)).toHaveCount(1);
		} finally {
			await world.close();
		}
	});

	test('a touch on something taken off the page lets go once lifted', async ({ page }) => {
		const world = await makeJourneyWorld();
		const cdp = await page.context().newCDPSession(page);
		const touch = (type: 'touchStart' | 'touchEnd', y?: number): Promise<unknown> =>
			cdp.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: y === undefined ? [] : [{ x: 200, y }]
			});
		try {
			await openLongDelve(page, world);
			await page.mouse.move(200, 500);
			await page.mouse.wheel(0, 900);
			await expect(compact(page)).toHaveCount(1);
			const settled = await settledScroll(page);
			// Something under the finger goes while it is down, as a menu or a box may, so the
			// touch's end goes to it alone and never reaches the window.
			await page.evaluate(() => {
				const under = document.createElement('div');
				under.id = 'under-the-finger';
				under.style.cssText = 'position:fixed;inset:0;z-index:100';
				document.body.append(under);
			});
			await touch('touchStart', 500);
			await page.evaluate(() => document.getElementById('under-the-finger')?.remove());
			await touch('touchEnd');
			// Long enough that the touch no longer counts as input just given.
			await page.evaluate(
				({ ms, frames }) =>
					new Promise<void>((resolve) => {
						const start = performance.now();
						let drawn = 0;
						const look = (): void => {
							drawn += 1;
							if (drawn > frames && performance.now() - start > ms) resolve();
							else requestAnimationFrame(look);
						};
						requestAnimationFrame(look);
					}),
				{ ms: SCROLL_STARTS_WITHIN_MS, frames: SCROLL_STARTS_WITHIN_FRAMES }
			);
			// The page scrolls up on its own: with the finger lifted, that is the page's, which
			// leaves the bar drawn in.
			await page.evaluate(() => {
				window.scrollBy(0, -150);
			});
			await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(settled - 150);
			await settledScroll(page);
			await expect(compact(page)).toHaveCount(1);
		} finally {
			await world.close();
		}
	});
});

test('with reduced motion, a move down the page that draws the bar in lands at once under it', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await openLongDelve(page, world);
		const toggle = (name: string) => page.getByRole('button', { name, exact: true });
		await page.keyboard.press('j');
		await expect(toggle('first.txt')).toBeFocused();
		await expect(compact(page)).toHaveCount(0);
		const from = await page.evaluate(() => window.scrollY);

		// The move is worked out against the bar drawn in, so it takes one place and keeps it:
		// worked out against the full bar, it would leave a strip above the file and be put right after.
		const places = await scrollsDuring(page, () => page.keyboard.press('j'));
		await expect(toggle('second.txt')).toBeFocused();
		await expect(compact(page)).toHaveCount(1);
		expect(new Set(places.filter((y) => y !== from)).size).toBe(1);
		/** How far the part focused starts under what shows of the bar: its margin, as when it eases there. */
		const gap = await page.evaluate(() => {
			const header = document.querySelector('header.delve');
			const part = document.activeElement?.closest('article.part');
			if (header === null || part == null) throw new Error('No bar or part focused.');
			return part.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
		});
		expect(gap).toBe(16);
	} finally {
		await world.close();
	}
});

test('a move begun before the lines come draws the bar in once it goes down past it', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		// Every file's lines are held, as a busy daemon holds them: the page is too short for a
		// move to go anywhere until they come.
		const lines = Promise.withResolvers<undefined>();
		const part = (url: URL): boolean => url.pathname.endsWith('/part');
		await page.route(part, async (route) => {
			await lines.promise;
			await route.fallback();
		});
		await openLongDelve(page, world);
		const toggle = (name: string) => page.getByRole('button', { name, exact: true });
		await page.keyboard.press('j');
		await expect(toggle('first.txt')).toBeFocused();
		await page.keyboard.press('j');
		await expect(toggle('second.txt')).toBeFocused();
		const fullHeight = await bar(page).evaluate((header) => header.getBoundingClientRect().height);
		expect(await page.evaluate(() => window.scrollY)).toBeLessThan(fullHeight);
		await expect(compact(page)).toHaveCount(0);

		// The lines come, the page grows, and the move carries on down to the file, past the bar.
		lines.resolve(undefined);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const settled = await settledScroll(page);
		expect(settled).toBeGreaterThan(fullHeight);
		await expect(compact(page)).toHaveCount(1);
		const gap = await page.evaluate(() => {
			const header = document.querySelector('header.delve');
			const part = document.activeElement?.closest('article.part');
			if (header === null || part == null) throw new Error('No bar or part focused.');
			return part.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
		});
		expect(gap).toBe(16);
		await page.unroute(part);
	} finally {
		await world.close();
	}
});

test('a line the keyboard is put on before its lines come draws the bar in once it goes down to it', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		// The lines are held, so the page is too short to move anywhere when the keys are pressed;
		// the last file's are held longest.
		const lines = Promise.withResolvers<undefined>();
		const last = Promise.withResolvers<undefined>();
		const part = (url: URL): boolean => url.pathname.endsWith('/part');
		await page.route(part, async (route) => {
			await lines.promise;
			if (new URL(route.request().url()).searchParams.get('path') === 'third.txt') {
				await last.promise;
			}
			await route.fallback();
		});
		await openLongDelve(page, world);
		const toggle = (name: string) => page.getByRole('button', { name, exact: true });
		for (const name of ['first.txt', 'second.txt', 'third.txt']) {
			await page.keyboard.press('j');
			await expect(toggle(name)).toBeFocused();
		}
		// q waits for the file's lines, then puts the keyboard on one of them.
		await page.keyboard.press('q');
		const numbers = (name: string) =>
			page
				.getByRole('article', { name })
				.getByRole('button', { name: /^Comment on, flag or ask about line/ });
		lines.resolve(undefined);
		await expect(numbers('second.txt').first()).toBeAttached();
		await expect(numbers('first.txt').first()).toBeAttached();
		await expect(compact(page)).toHaveCount(0);
		last.resolve(undefined);
		const number = numbers('third.txt').first();
		await expect(number).toBeFocused();
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		await settledScroll(page);
		const fullHeight = await bar(page).evaluate((header) => header.getBoundingClientRect().height);
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(fullHeight);
		// The page went down to the line on its own, so the bar is drawn in, never over the line.
		await expect(compact(page)).toHaveCount(1);
		const clear = await number.evaluate((line) => {
			const header = document.querySelector('header.delve');
			if (header === null) throw new Error('No bar.');
			return line.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
		});
		expect(clear).toBeGreaterThanOrEqual(0);
		await page.unroute(part);
	} finally {
		await world.close();
	}
});

test('an agent’s sections that come while a file is kept at the top put it at the top, not where it had got to', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		// The lines are held, so the page is too short to put the file at the top yet.
		const lines = Promise.withResolvers<undefined>();
		const part = (url: URL): boolean => url.pathname.endsWith('/part');
		await page.route(part, async (route) => {
			await lines.promise;
			await route.fallback();
		});
		await openLongDelve(page, world);
		const toggle = (name: string) => page.getByRole('button', { name, exact: true });
		await page.keyboard.press('j');
		await page.keyboard.press('j');
		await expect(toggle('second.txt')).toBeFocused();
		const report = new URL(page.url()).pathname.split('/').at(-1) ?? '';

		// The agent sorts the diff meanwhile, which the page regroups as it is asked again.
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'lists', title: 'Price lists' },
				{ id: 'last', title: 'The last list' }
			]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [
				{ file: 'first.txt', section: 'lists' },
				{ file: 'second.txt', section: 'lists' },
				{ file: 'third.txt', section: 'last' }
			]
		});
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await expect(page.getByRole('region', { name: 'Price lists', exact: true })).toBeVisible();

		// Once the lines come, the file is under the bar, where it was to be kept, and the page,
		// gone down past the bar to put it there, has drawn the bar in.
		lines.resolve(undefined);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		await settledScroll(page);
		await expect(compact(page)).toHaveCount(1);
		const gap = await toggle('second.txt').evaluate((button) => {
			const header = document.querySelector('header.delve');
			const second = button.closest('article.part');
			if (header === null || second === null) throw new Error('No bar or second file.');
			return second.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
		});
		expect(gap).toBe(16);
		await page.unroute(part);
	} finally {
		await world.close();
	}
});

test('drawn in, the bar keeps the room it takes full as the window changes', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		await page.mouse.move(600, 400);
		await page.mouse.wheel(0, 900);
		await expect(compact(page)).toHaveCount(1);

		for (const width of [600, 1000]) {
			await page.setViewportSize({ width, height: 600 });
			await page.mouse.move(width / 2, 400);
			await expect(compact(page)).toHaveCount(1);
			const drawnIn = await underTheBar(page);
			// What shows of it is its last line, at the top of the window, once it has slid there.
			const shown = (): Promise<{ top: number; lineTop: number }> =>
				bar(page).evaluate((header) => {
					const line = header.firstElementChild;
					if (line === null) throw new Error('The bar has no line.');
					return {
						top: header.getBoundingClientRect().top,
						lineTop: line.getBoundingClientRect().top
					};
				});
			await expect
				.poll(async () => (await shown()).lineTop, `its line at ${String(width)} pixels`)
				.toBe(0);
			expect((await shown()).top, `the bar's top at ${String(width)} pixels`).toBeLessThan(0);

			await page.mouse.wheel(0, -100);
			await expect(compact(page)).toHaveCount(0);
			expect(await underTheBar(page), `the code at ${String(width)} pixels`).toBe(drawnIn);
			await settledScroll(page);
			await page.mouse.wheel(0, 300);
			await expect(compact(page)).toHaveCount(1);
		}
	} finally {
		await world.close();
	}
});

test('drawn in, a long title, a notice and a pull request’s link leave the tools whole', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('on-github');
		const long =
			'Add a discount rate to every price list the shop reads, and say beside each price which rate it was given';
		await world.retitlePullRequest(7, long);
		const pull = 'https://github.com/acme/shop/pull/7';
		// Enough lines to scroll at every width.
		await world.pushToPullRequest(
			shop,
			7,
			'src/coupon.ts',
			Array.from(
				{ length: 120 },
				(_, i) => `export const COUPON_${String(i)} = ${String(i)};\n`
			).join(''),
			'Add coupons'
		);
		const first = await world.command(['open', pull], shop);
		await page.goto(first.address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		// A second version, so the first, shown again, says a newer one is there.
		await world.pushToPullRequest(shop, 7, 'src/more.ts', 'export const MORE = 1;\n', 'Add more');
		await world.command(['open', pull], shop);
		await page.goto(`${new URL(first.address).origin}${new URL(first.address).pathname}?version=1`);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(
			page.getByRole('heading', { level: 1, name: /Add a discount rate to every/ })
		).toBeVisible();
		await expect(bar(page).locator('.notices')).toBeVisible();
		await expect(bar(page).getByRole('link', { name: /GitHub$/ })).toHaveCount(1);

		for (const width of [769, 850, 1000, 390]) {
			await page.setViewportSize({ width, height: 500 });
			await page.evaluate(() => {
				window.scrollTo(0, 0);
			});
			await page.mouse.move(Math.min(width - 20, 300), 400);
			await page.mouse.wheel(0, 600);
			await expect(compact(page), `drawn in at ${String(width)} pixels`).toHaveCount(1);
			const place = await page.evaluate(() => {
				const box = (selector: string): DOMRect => {
					const found = document.querySelector(`header.delve ${selector}`);
					if (found === null) throw new Error(`No ${selector} in the bar.`);
					return found.getBoundingClientRect();
				};
				const overlap = (a: DOMRect, b: DOMRect): boolean =>
					a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
				const tools = box('[role="group"][aria-label="Tools"]');
				const title = box('h1');
				const notice = box('.notices');
				return {
					tools,
					overTitle: overlap(tools, title),
					overNotice: overlap(tools, notice),
					titleOverNotice: overlap(title, notice)
				};
			});
			const at = `at ${String(width)} pixels`;
			expect(place.tools.right, `the tools ${at}`).toBeLessThanOrEqual(width);
			expect(place.tools.left, `the tools ${at}`).toBeGreaterThanOrEqual(0);
			expect(place.tools.top, `the tools ${at}`).toBeGreaterThanOrEqual(0);
			expect(place.overTitle, `the tools over the title ${at}`).toBe(false);
			expect(place.overNotice, `the tools over the notice ${at}`).toBe(false);
			expect(place.titleOverNotice, `the title over the notice ${at}`).toBe(false);
			await expect(page.getByRole('button', { name: /^More/ })).toBeInViewport({ ratio: 1 });
			await expect(bar(page).locator('.notices')).toBeInViewport({ ratio: 1 });
		}
	} finally {
		await world.close();
	}
});

test('a Tab that scrolls nothing, then Enter, leaves the page’s own scrolling after them the page’s', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		const reviewed = page.getByRole('checkbox', { name: 'Reviewed: second.txt', exact: true });
		/** Tab to the Reviewed box beside a file's name on the screen, Enter on it, and the page scrolls by `by`. */
		const tabEnterThenScroll = async (by: number): Promise<void> => {
			await page.getByRole('button', { name: 'second.txt', exact: true }).focus();
			const at = await settledScroll(page);
			await page.keyboard.press('Tab');
			await expect(reviewed).toBeFocused();
			expect(await page.evaluate(() => window.scrollY)).toBe(at);
			await page.keyboard.press('Enter');
			await page.evaluate((y) => {
				window.scrollBy(0, y);
			}, by);
			await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(at + by);
			await settledScroll(page);
		};

		// Drawn in, the page scrolling up after them leaves it drawn in.
		await page.mouse.move(600, 400);
		await page.mouse.wheel(0, 900);
		await expect(compact(page)).toHaveCount(1);
		await tabEnterThenScroll(-40);
		await expect(compact(page)).toHaveCount(1);

		// Full, the page scrolling down after them leaves it full.
		await page.mouse.move(600, 400);
		await page.mouse.wheel(0, -200);
		await expect(compact(page)).toHaveCount(0);
		await tabEnterThenScroll(40);
		await expect(compact(page)).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('a Tab that scrolls the page down, with Enter in the same frame, is the reader’s scroll', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		await expect(compact(page)).toHaveCount(0);
		// Tab's own scroll, as focus moving to a file far down makes it, and Enter's key before
		// the frame that tells of the scroll.
		await page.evaluate(() => {
			const key = (name: string): void => {
				window.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
			};
			const toggle = [...document.querySelectorAll('button')].find(
				(button) => button.textContent.trim() === 'third.txt'
			);
			if (toggle === undefined) throw new Error('The third file is not drawn.');
			key('Tab');
			toggle.focus();
			key('Enter');
		});
		await settledScroll(page);
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(300);
		await expect(compact(page)).toHaveCount(1);
	} finally {
		await world.close();
	}
});

test('the button and the steps for having an agent sort a Delve, brought into view, are clear of the bar and the dock', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('shop');
		// J20's window, where all the steps fit between the bar and the dock.
		await page.setViewportSize({ width: 1280, height: 800 });
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const button = page.getByRole('button', { name: 'Have an agent sort this', exact: true });
		await button.click();
		const steps = page.getByRole('region', { name: 'Have a coding agent sort this Delve' });
		await expect(steps).toBeVisible();
		await settledScroll(page);
		expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
		await expect(compact(page)).toHaveCount(1);
		await expect(button).toBeFocused();
		const barBottom = await bar(page).evaluate((header) => header.getBoundingClientRect().bottom);
		const buttonTop = await button.evaluate((opener) => opener.getBoundingClientRect().top);
		expect(buttonTop).toBeGreaterThanOrEqual(barBottom);
		const { bottom } = await steps.evaluate((region) => region.getBoundingClientRect());
		const dockTop = await page
			.getByRole('region', { name: 'Your review' })
			.evaluate((dock) => dock.getBoundingClientRect().top);
		expect(bottom).toBeLessThanOrEqual(dockTop);
	} finally {
		await world.close();
	}
});
