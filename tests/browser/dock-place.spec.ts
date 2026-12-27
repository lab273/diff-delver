/**
 * Where the dock, "Your review", is held (dd-daq.99). On a wide window it is at
 * the foot of the window with `position: fixed`, across it, with the end of the
 * diff scrolling clear above it. On a narrow window, where the outline is put
 * away behind Sections, it is under the bars at the top instead: Firefox for
 * Android draws what is fixed at the window's foot away from it as its toolbar
 * hides and shows, and leaves what is at the top where it is. That toolbar
 * cannot be played here, in Chromium; what can be checked is that the dock sits
 * where it should and works there: a tap on its toggle opens it and puts it
 * away, and, at the top, it opens down over the page and keeps no room at the
 * page's end.
 */
import { expect, test, type Page } from '@playwright/test';
import { declarationsShown } from '../support/declarations-shown.ts';
import { openLongDelve } from '../support/long-delve.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

async function boxOf(page: Page, selector: string) {
	const box = await page.locator(selector).boundingBox();
	if (box === null) throw new Error(`${selector} is not drawn.`);
	return box;
}

const dockBox = (page: Page) => boxOf(page, '[data-overall-review]');

async function open(page: Page, size: { width: number; height: number }) {
	await page.setViewportSize(size);
	const world = await makeJourneyWorld();
	const repo = await world.repository('shop');
	await page.goto((await world.command([], repo)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	// Declarations changed moves what is below it as it comes, so it is waited for.
	await declarationsShown(page);
	const toggle = page.getByRole('button', { name: 'Your review', exact: true });
	await expect(toggle).toBeVisible();
	const width = await page.evaluate(() => document.documentElement.clientWidth);
	// A tap on the toggle, where it is drawn.
	const tapToggle = async (): Promise<void> => {
		const box = await toggle.boundingBox();
		if (box === null) throw new Error('The toggle is not drawn.');
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	};
	const toEnd = () =>
		page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
		});
	return { world, toggle, width, tapToggle, toEnd };
}

test('the dock is held at the foot of the window on a desktop', async ({ page }) => {
	const size = { width: 1280, height: 800 };
	const { world, toggle, width, tapToggle, toEnd } = await open(page, size);
	try {
		const atFoot = async (): Promise<void> => {
			const box = await dockBox(page);
			expect({ left: box.x, width: box.width, bottom: box.y + box.height }).toEqual({
				left: 0,
				width,
				bottom: size.height
			});
		};
		const checkEnd = async (): Promise<void> => {
			// The dock grows before its ResizeObserver updates the space at the
			// end of the page. Scrolling earlier leaves us at the old end forever.
			await page.waitForFunction(() => {
				const room = document.querySelector<HTMLElement>('.dock-room');
				const dock = document.querySelector<HTMLElement>('[data-overall-review]');
				return dock && dock.offsetHeight > 0 && room?.offsetHeight === dock.offsetHeight;
			});
			await toEnd();
			await atFoot();
			const dock = await dockBox(page);
			const content = await boxOf(page, 'main.content');
			const lastLine = await page.locator('main.content tr').last().boundingBox();
			expect(content.y + content.height).toBeLessThanOrEqual(dock.y + 0.5);
			expect((lastLine?.y ?? Infinity) + (lastLine?.height ?? 0)).toBeLessThanOrEqual(dock.y + 0.5);
		};
		await atFoot();
		await checkEnd();

		// A tap on the toggle opens the dock and puts it away again.
		await tapToggle();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await atFoot();

		// Open, the dock is at its tallest, and the end of the diff still scrolls clear above it.
		await checkEnd();

		await tapToggle();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await atFoot();
	} finally {
		await world.close();
	}
});

test('the dock is held under the bars at the top on a phone', async ({ page }) => {
	const size = { width: 390, height: 844 };
	const { world, toggle, width, tapToggle, toEnd } = await open(page, size);
	try {
		// Its line is just under the Sections row, across the window.
		const underBars = async (): Promise<void> => {
			await expect
				.poll(async () => {
					const sections = await boxOf(page, '[data-sections-bar]');
					const box = await dockBox(page);
					return {
						left: box.x,
						width: box.width,
						top: Math.round(box.y - (sections.y + sections.height))
					};
				})
				.toEqual({ left: 0, width, top: 0 });
		};
		await underBars();

		// The end of the diff reaches the window's foot, with nothing kept there for the dock,
		// and the dock is still under the bars.
		await toEnd();
		await underBars();
		const content = await boxOf(page, 'main.content');
		const lastLine = await page.locator('main.content tr').last().boundingBox();
		expect(lastLine).not.toBeNull();
		expect(Math.abs(content.y + content.height - size.height)).toBeLessThanOrEqual(0.5);
		expect((lastLine?.y ?? Infinity) + (lastLine?.height ?? 0)).toBeLessThanOrEqual(
			size.height + 0.5
		);
		expect(
			await page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom)
		).toBe('16px');

		// A tap on the toggle opens the dock down over the page, its foot within the window,
		// and leaves its line where it was.
		await tapToggle();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await underBars();
		const line = await dockBox(page);
		const body = await boxOf(page, '[data-footer-body]');
		// Its own edge over the line's, so one edge is drawn between them.
		expect(Math.abs(body.y - (line.y + line.height))).toBeLessThanOrEqual(1);
		expect(body.x).toBe(0);
		expect(body.width).toBe(width);
		expect(body.height).toBeGreaterThan(0);
		expect(body.y + body.height).toBeLessThanOrEqual(size.height);
		// Over the page, which does not move: the end of the diff is still at the window's foot.
		const after = await boxOf(page, 'main.content');
		expect(Math.abs(after.y + after.height - size.height)).toBeLessThanOrEqual(0.5);
		// What is drawn there is the dock's, so a tap in it lands in it.
		const hit = await page.evaluate(
			({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-footer-body]') != null,
			{ x: body.x + body.width / 2, y: body.y + body.height / 2 }
		);
		expect(hit).toBe(true);

		await tapToggle();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await underBars();
	} finally {
		await world.close();
	}
});

test('opening the phone review preserves the reading position and search puts it away', async ({
	page
}) => {
	const { world, toggle, tapToggle } = await open(page, { width: 390, height: 844 });
	try {
		// The header can follow the panel, but the underlying diff stays put.
		await page.evaluate(() => {
			window.scrollTo(0, 600);
		});
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const readingPosition = () => page.evaluate(() => window.scrollY);
		const before = await readingPosition();
		await tapToggle();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		expect(await readingPosition()).toBe(before);

		// The search opened from something in the dock's body: with nothing in the draft it
		// has no button, so its heading is given the keyboard.
		await page
			.locator('[data-footer-body] h3')
			.first()
			.evaluate((heading) => {
				if (!(heading instanceof HTMLElement)) return;
				heading.tabIndex = -1;
				heading.focus();
			});
		await page.keyboard.press('/');
		const search = page.locator('#search-input');
		await expect(search).toBeFocused();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await expect(search).toBeVisible();
		// Nothing is drawn over the box: what is at its middle is the box.
		const box = await search.boundingBox();
		if (box === null) throw new Error('The search box is not drawn.');
		const hit = await page.evaluate(
			({ x, y }) => document.elementFromPoint(x, y)?.id === 'search-input',
			{ x: box.x + box.width / 2, y: box.y + box.height / 2 }
		);
		expect(hit).toBe(true);

		// Closed, it gives the keyboard to the dock's toggle, since the control it came from
		// was put away with the dock.
		await page.keyboard.press('Escape');
		await expect(toggle).toBeFocused();
		// The dock was put away for this page alone: opened again, it is open as remembered.
		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
	} finally {
		await world.close();
	}
});

test('the dock keeps what is typed and the keyboard as the window crosses the width', async ({
	page
}) => {
	const { world } = await open(page, { width: 1280, height: 800 });
	try {
		await page.keyboard.press('v');
		const box = page.getByRole('textbox', { name: /^Your overall review/ });
		await expect(box).toBeFocused();
		await page.keyboard.type('Words not saved yet');

		await page.setViewportSize({ width: 390, height: 844 });
		await expect
			.poll(async () => {
				const sections = await boxOf(page, '[data-sections-bar]');
				return Math.round((await dockBox(page)).y - (sections.y + sections.height));
			})
			.toBe(0);
		await expect(box).toBeFocused();
		await expect(box).toHaveValue('Words not saved yet');

		await page.setViewportSize({ width: 1280, height: 800 });
		await expect
			.poll(async () => {
				const dock = await dockBox(page);
				return dock.y + dock.height;
			})
			.toBe(800);
		await expect(box).toBeFocused();
		await expect(box).toHaveValue('Words not saved yet');
	} finally {
		await world.close();
	}
});

test('the page as the server draws it keeps the dock line’s room at the top of a phone', async ({
	browser
}) => {
	const size = { width: 390, height: 844 };
	const world = await makeJourneyWorld();
	try {
		// The same page before and after hydration. A Markdown-only change
		// needs no declaration index while we measure the initial layout.
		const repo = await world.repository('readme');
		const { address } = await world.command([], repo);
		// Where the diff starts, and whether the dock's line is drawn anywhere.
		const place = (page: Page) =>
			page.evaluate(() => {
				const content = document.querySelector('main.content');
				const docks = [...document.querySelectorAll('[data-overall-review]')];
				return {
					top: content === null ? null : content.getBoundingClientRect().top,
					docksShown: docks.filter((dock) => dock.getClientRects().length > 0).length
				};
			});
		const before = await browser.newContext({ viewport: size, javaScriptEnabled: false });
		const served = await before.newPage();
		await served.goto(address);
		await expect(served.locator('article.part').first()).toBeVisible();
		const drawn = await place(served);
		await before.close();

		const after = await browser.newContext({ viewport: size });
		const page = await after.newPage();
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('main.content tr').first()).toBeVisible();
		await page.evaluate(() => {
			window.scrollTo(0, 0);
		});
		const started = await place(page);
		await after.close();

		// Before the page's scripts run the dock at the foot is not shown, and its line's room
		// is kept at the top, so the diff does not move when it is placed there.
		expect(drawn.docksShown).toBe(0);
		expect(started.docksShown).toBe(1);
		expect(drawn.top).not.toBeNull();
		expect(drawn.top).toBe(started.top);
	} finally {
		await world.close();
	}
});

test('the dock waits for a question asked in it, and keeps where its body was scrolled, as the window crosses the width', async ({
	page
}) => {
	await page.setViewportSize({ width: 1280, height: 600 });
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 12, after', exact: true })
			.click();
		const box = page.getByRole('form', { name: 'New comment on After, line 12', exact: true });
		await box.getByRole('textbox', { name: 'Comment' }).fill('Is this safe?');
		await box.getByRole('button', { name: 'Save comment', exact: true }).click();
		await expect(file.getByRole('article', { name: 'Your comment on After, line 12' })).toHaveCount(
			1
		);

		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		const body = page.locator('[data-footer-body]');
		await expect(body).toBeVisible();
		const scrollTop = () => body.evaluate((element) => element.scrollTop);
		const underSections = async (): Promise<number> => {
			const sections = await boxOf(page, '[data-sections-bar]');
			return Math.round((await dockBox(page)).y - (sections.y + sections.height));
		};

		// The question before deleting the comment, asked in the dock, stays modal while the
		// window narrows, and the dock moves under the bars once it is answered.
		await body
			.getByRole('button', { name: 'Delete your comment on src/lexer.ts, After, line 12' })
			.click();
		const question = page.getByRole('dialog', { name: 'Delete this comment?' });
		await expect(question).toBeVisible();
		await expect(question.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
		await page.setViewportSize({ width: 390, height: 600 });
		// Once the page has taken the narrow width, the question is still modal and the dock
		// still where it was.
		await expect(page.locator('[data-sections-bar]')).toBeVisible();
		await expect(page.locator('.dock-top:empty')).toHaveCount(1);
		await expect(page.locator('dialog:modal')).toHaveCount(1);
		await expect(page.locator('.dock-foot [data-overall-review]')).toHaveCount(1);
		// Dismissing the confirmation from outside leaves the comment intact.
		await page.mouse.click(8, 8);
		await expect(question).toBeHidden();
		await expect(
			body.getByRole('button', { name: 'Delete your comment on src/lexer.ts, After, line 12' })
		).toBeVisible();
		await expect.poll(underSections).toBe(0);

		// Scrolled within itself, its body is where it was after the dock moves.
		await expect
			.poll(() => body.evaluate((element) => element.scrollHeight > element.clientHeight + 40))
			.toBe(true);
		await body.evaluate((element) => {
			element.scrollTop = 40;
		});
		// Wide, its draft is in two columns and shorter: a shorter window still scrolls it 40px.
		await page.setViewportSize({ width: 1280, height: 480 });
		await expect
			.poll(async () => {
				const dock = await dockBox(page);
				return dock.y + dock.height;
			})
			.toBe(480);
		expect(await scrollTop()).toBe(40);
	} finally {
		await world.close();
	}
});

test('on a phone the keyboard reaches the dock under the Sections row, opens and puts it away, and moves clear of it', async ({
	page
}) => {
	const { world, toggle } = await open(page, { width: 390, height: 844 });
	try {
		// Tab goes from Sections to the dock's controls, in the order they are drawn, and on
		// to the diff, never to the place at the foot.
		await page.getByRole('button', { name: 'Sections', exact: true }).focus();
		await page.keyboard.press('Tab');
		await expect(toggle).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(page.getByRole('button', { name: 'Start reviewing', exact: true })).toBeFocused();
		await page.keyboard.press('Tab');
		await expect(page.locator('main.content :focus')).toHaveCount(1);
		expect(await page.evaluate(() => window.scrollY)).toBe(0);

		// `v` opens it at the overall review's box, and Escape puts it away, the page not moving.
		const scrollY = () => page.evaluate(() => window.scrollY);
		// The dock restores the pre-key position on the next frame (keepPage).
		// Start each new scroll after that restoration has run.
		const scrollAfterKey = (top: number) =>
			page.evaluate(
				(y) =>
					new Promise<void>((resolve) => {
						requestAnimationFrame(() => {
							window.scrollTo(0, y);
							resolve();
						});
					}),
				top
			);
		await scrollAfterKey(300);
		expect(await scrollY()).toBe(300);
		await page.keyboard.press('v');
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await expect(page.getByRole('textbox', { name: /^Your overall review/ })).toBeFocused();
		expect(await scrollY()).toBe(300);
		await page.keyboard.press('Escape');
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		expect(await scrollY()).toBe(300);

		// `n` takes the reader to the next part, its head below the dock's line, not under it.
		await scrollAfterKey(0);
		await page.getByRole('button', { name: 'src/cart.ts', exact: true }).focus();
		await page.keyboard.press('n');
		const next = page.getByRole('button', { name: 'src/checkout.ts', exact: true });
		await expect(next).toBeFocused();
		await expect
			.poll(async () => {
				const head = await page
					.getByRole('article', { name: 'src/checkout.ts' })
					.locator('header')
					.boundingBox();
				const dock = await dockBox(page);
				return head !== null && head.y >= dock.y + dock.height - 0.5;
			})
			.toBe(true);
		await expect.poll(scrollY).toBeGreaterThan(0);
	} finally {
		await world.close();
	}
});

test('a file stays pinned below the open phone review and follows it when closed', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const world = await makeJourneyWorld();
	try {
		await openLongDelve(page, world);
		const file = page.getByRole('article', { name: 'second.txt', exact: true });
		const header = file.locator('header');
		const toggle = page.getByRole('button', { name: 'Your review', exact: true });
		await file.evaluate((el) => {
			window.scrollBy(0, el.getBoundingClientRect().top + 150);
		});
		for (const expanded of [true, false]) {
			const top = await page.evaluate(() => window.scrollY);
			await toggle.click();
			await expect(toggle).toHaveAttribute('aria-expanded', String(expanded));
			expect(await page.evaluate(() => window.scrollY)).toBe(top);
			await page.evaluate(() => {
				window.scrollBy(0, 125);
			});
			const edge = await boxOf(page, expanded ? '[data-footer-body]' : '[data-overall-review]');
			// The panel overlaps the bar's one-pixel bottom border.
			const box = await header.boundingBox();
			if (box === null) throw new Error('Missing file header.');
			expect(Math.abs(box.y - (edge.y + edge.height))).toBeLessThanOrEqual(1);
			await header.getByRole('checkbox').click({ trial: true });
			expect(await page.evaluate(() => window.scrollY)).toBe(top + 125);
		}
	} finally {
		await world.close();
	}
});
