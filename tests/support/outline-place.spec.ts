import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from './git-repo.ts';
import { makeJourneyWorld, type JourneyWorld } from './journey-world.ts';

// The outline beside a diff (DESIGN 8.2) keeps how much is reviewed, and the
// one next step, on the screen: never under the Delve's bar or the line under
// it for what an update brought, and never scrolled out of the outline's own
// top as it keeps the section being read in view or the reader scrolls its
// sections, while the dock leaves room for a few of them; when it does not,
// the whole outline scrolls, so every section can still be reached.

/**
 * The shop's uncommitted changes, updated once on the page, so it says what
 * the update brought; with the dock open first, when asked.
 */
async function openUpdatedShop(page: Page, world: JourneyWorld, dockOpen = false): Promise<void> {
	const directory = await world.repository('shop');
	await page.goto((await world.command([], directory)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	if (dockOpen) {
		const dock = page.getByRole('button', { name: 'Your review', exact: true });
		await dock.click();
		await expect(dock).toHaveAttribute('aria-expanded', 'true');
	}
	const repo = GitRepo.open(absolutePath(directory));
	await repo.write('README.md', '# Shop\n\nA bigger shop.\n');
	// Back on the page, the reviewer updates it in place.
	await page.evaluate(() => {
		window.dispatchEvent(new FocusEvent('blur'));
		window.dispatchEvent(new FocusEvent('focus'));
	});
	await page.getByRole('button', { name: 'Update', exact: true }).click();
	await expect(page.getByRole('heading', { name: /^Updated to version 2/ })).toBeFocused();
}

/** Where the progress line is, and the lowest edge above it it must stay clear of. */
function progressPlace(page: Page): Promise<{ top: number; bottom: number; clearOf: number }> {
	return page.evaluate(() => {
		const box = (selector: string): DOMRect | undefined =>
			document.querySelector(selector)?.getBoundingClientRect();
		const progress = box('[data-progress]');
		const outline = box('aside.outline');
		const bar = box('header.delve');
		if (progress === undefined || outline === undefined || bar === undefined) {
			throw new Error('No progress line, outline or bar.');
		}
		const news = box('section.news');
		return {
			top: progress.top,
			bottom: progress.bottom,
			clearOf: Math.max(bar.bottom, news?.bottom ?? 0, outline.top)
		};
	});
}

/**
 * Scrolls the window toward `y` with the wheel, as a reader does, so the bar
 * draws in and opens out as it would, and waits until it all has settled.
 */
async function scrollTo(page: Page, y: number): Promise<void> {
	const { from, width } = await page.evaluate(() => ({
		from: window.scrollY,
		width: window.innerWidth
	}));
	await page.mouse.move(width - 40, 300);
	await page.mouse.wheel(0, y - from);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				let still = 0;
				let last = '';
				const look = (): void => {
					const bar = document.querySelector('header.delve')?.getBoundingClientRect();
					const now = `${String(window.scrollY)} ${String(bar?.top)} ${String(bar?.bottom)}`;
					still = now === last ? still + 1 : 0;
					last = now;
					if (still >= 10) resolve();
					else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			})
	);
}

test('the progress line stays in sight as the outline keeps the section being read in view', async ({
	page
}) => {
	test.setTimeout(60_000);
	const world = await makeJourneyWorld();
	try {
		// The dock open leaves the outline less room than its sections take, though a row of
		// them still fits under the progress while the update line pushes it down.
		await page.setViewportSize({ width: 1280, height: 660 });
		await openUpdatedShop(page, world, true);
		const sections = page.getByRole('navigation', { name: 'Sections' });
		const expectInSight = async (where: string): Promise<void> => {
			const place = await progressPlace(page);
			expect(place.top, `the progress line's top, ${where}`).toBeGreaterThanOrEqual(
				place.clearOf - 0.5
			);
			expect(place.bottom, `the progress line's bottom, ${where}`).toBeLessThanOrEqual(660);
		};
		await expectInSight('after the update');
		// Reading Ignored, the last section, then back to the first, at the top of the page.
		for (const name of [/^Ignored/, /^Not sorted yet/]) {
			const link = sections.getByRole('link', { name });
			await link.click();
			await expect(link).toHaveAttribute('aria-current', 'location');
			for (const y of [0, 10, 30, 200]) {
				await scrollTo(page, y);
				await expectInSight(`reading ${String(name)}, scrolled to ${String(y)}`);
			}
		}
		const outline = page.getByRole('complementary', { name: 'Outline' });
		await expect(
			outline.getByRole('link', { name: /^Not sorted yet/ }),
			'the section being read, in the outline'
		).toBeInViewport({ ratio: 1 });
		// The reader wheels the sections on past their end: the list stops there, and the
		// outline itself does not scroll on.
		await scrollTo(page, 0);
		const list = await sections.boundingBox();
		if (list === null) throw new Error('No list of sections.');
		// Near its top, under the update line.
		await page.mouse.move(list.x + list.width / 2, list.y + 12);
		// The first turn of the wheel takes the list to its end; the browser keeps that turn
		// to the list it began on, so the next goes on past it.
		const settle = (): Promise<void> =>
			page.evaluate(
				() =>
					new Promise<void>((resolve) => {
						let still = 0;
						let last = '';
						const look = (): void => {
							const now = [...document.querySelectorAll('aside.outline, aside.outline nav')]
								.map((scroller) => String(scroller.scrollTop))
								.concat(String(window.scrollY))
								.join(' ');
							still = now === last ? still + 1 : 0;
							last = now;
							if (still >= 10) resolve();
							else requestAnimationFrame(look);
						};
						requestAnimationFrame(look);
					})
			);
		await page.mouse.wheel(0, 600);
		await settle();
		expect(
			await sections.evaluate((nav) => nav.scrollTop + nav.clientHeight >= nav.scrollHeight - 1),
			'the list of sections, at its end'
		).toBe(true);
		await page.mouse.wheel(0, 100);
		await settle();
		await expectInSight('after wheeling the sections past their end');
	} finally {
		await world.close();
	}
});

test('the outline ends above the dock while the update line pushes it down, and grows as it goes', async ({
	page
}) => {
	test.setTimeout(60_000);
	const world = await makeJourneyWorld();
	try {
		// The dock open leaves the outline less room than its sections take.
		await page.setViewportSize({ width: 1280, height: 600 });
		await openUpdatedShop(page, world, true);
		const place = (): Promise<{ bottom: number; dock: number; list: number; news: number }> =>
			page.evaluate(() => {
				const box = (selector: string): DOMRect | undefined =>
					document.querySelector(selector)?.getBoundingClientRect();
				const outline = box('aside.outline');
				const list = box('aside.outline nav');
				const dock = box('[data-overall-review]');
				if (outline === undefined || list === undefined || dock === undefined) {
					throw new Error('No outline, list of sections or dock.');
				}
				return {
					bottom: outline.bottom,
					dock: dock.top,
					list: list.height,
					news: box('section.news')?.bottom ?? 0
				};
			});
		await scrollTo(page, 0);
		const pushed = await place();
		expect(pushed.news, 'the update line, on the screen').toBeGreaterThan(0);
		expect(pushed.bottom, 'the outline, above the dock under the update line').toBeLessThanOrEqual(
			pushed.dock + 0.5
		);
		await scrollTo(page, 300);
		const past = await place();
		expect(past.news, 'the update line, scrolled away').toBeLessThanOrEqual(0);
		expect(past.bottom, 'the outline, above the dock past the update line').toBeLessThanOrEqual(
			past.dock + 0.5
		);
		expect(past.list, 'the list of sections, past the update line').toBeGreaterThan(pushed.list);
	} finally {
		await world.close();
	}
});

test('opening the dock places the list again, so the section being read starts at its top', async ({
	page
}) => {
	test.setTimeout(60_000);
	const world = await makeJourneyWorld();
	try {
		// The section being read, with its files, fits beside the dock put away, and not
		// beside it open; only the dock's height changes, not where the outline starts.
		await page.setViewportSize({ width: 1280, height: 500 });
		await openUpdatedShop(page, world);
		await scrollTo(page, 0);
		const sections = page.getByRole('navigation', { name: 'Sections' });
		const current = sections.getByRole('link', { name: /^Not sorted yet/ });
		await expect(current).toHaveAttribute('aria-current', 'location');
		/** How far the section being read starts under the list's top, and how far it reaches past what shows of it. */
		const place = (): Promise<{ top: number; past: number }> =>
			sections.evaluate((nav) => {
				const row = nav.querySelector('[aria-current]')?.closest('li');
				if (row == null) throw new Error('No section being read.');
				const list = nav.getBoundingClientRect();
				const box = row.getBoundingClientRect();
				return { top: box.top - list.top, past: box.bottom - list.bottom };
			});
		const before = await place();
		expect(before.past, 'the section being read, beside the dock put away').toBeLessThanOrEqual(0);
		expect(Math.round(before.top), 'the list not yet scrolled to the section').toBeGreaterThan(0);

		const dock = page.getByRole('button', { name: 'Your review', exact: true });
		await dock.click();
		await expect(dock).toHaveAttribute('aria-expanded', 'true');
		// Its files no longer all show: the list is placed again, the section's row at its top.
		await expect.poll(async () => (await place()).past).toBeGreaterThan(0);
		await expect.poll(async () => Math.round((await place()).top)).toBe(0);
	} finally {
		await world.close();
	}
});

test('on a short window every section can still be reached in the outline', async ({ page }) => {
	test.setTimeout(60_000);
	const world = await makeJourneyWorld();
	try {
		await page.setViewportSize({ width: 1280, height: 520 });
		await openUpdatedShop(page, world, true);
		await scrollTo(page, 200);
		const sections = page.getByRole('navigation', { name: 'Sections' });
		const last = sections.getByRole('link', { name: /^Ignored/ });
		await last.focus();
		const place = await last.evaluate((link) => {
			const box = link.getBoundingClientRect();
			const list = link.closest('nav')?.getBoundingClientRect();
			const dock = document.querySelector('[data-overall-review]')?.getBoundingClientRect();
			if (list === undefined || dock === undefined) throw new Error('No list or dock.');
			return { box, list, dock };
		});
		expect(place.box.top, 'the last section, under the top of the list').toBeGreaterThanOrEqual(
			place.list.top - 0.5
		);
		expect(place.box.bottom, 'the last section, above the foot of the list').toBeLessThanOrEqual(
			place.list.bottom + 0.5
		);
		expect(place.box.bottom, 'the last section, above the dock').toBeLessThanOrEqual(
			place.dock.top + 0.5
		);
	} finally {
		await world.close();
	}
});

test('the outline starts under the bar and the update line at every scroll, full and compact', async ({
	page
}) => {
	test.setTimeout(60_000);
	const world = await makeJourneyWorld();
	try {
		await page.setViewportSize({ width: 1280, height: 600 });
		await openUpdatedShop(page, world);
		for (const width of [1280, 1000, 760, 390]) {
			await page.setViewportSize({ width, height: 600 });
			let compact = false;
			for (const y of [0, 10, 30, 60, 300, 0]) {
				await scrollTo(page, y);
				compact ||= (await page.locator('header.delve.compact').count()) > 0;
				const place = await page.evaluate(() => {
					const box = (selector: string): DOMRect | undefined =>
						document.querySelector(selector)?.getBoundingClientRect();
					const bar = box('header.delve');
					// Beside the diff, the outline; on a narrow window, the bar of sections in its place.
					const outline = box('aside.outline') ?? box('[data-sections-bar]');
					if (bar === undefined || outline === undefined) throw new Error('No bar or outline.');
					const news = box('section.news');
					return { top: outline.top, clearOf: Math.max(bar.bottom, news?.bottom ?? 0) };
				});
				expect(
					place.top,
					`the outline at ${String(width)} pixels, scrolled to ${String(y)}`
				).toBeGreaterThanOrEqual(place.clearOf - 0.5);
			}
			expect(compact, `the bar drawn in at ${String(width)} pixels`).toBe(true);
		}
	} finally {
		await world.close();
	}
});
