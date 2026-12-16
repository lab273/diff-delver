import { expect, test, type Page, type Route } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

// A match moved to is kept in the middle of the screen while the parts above it
// fetch their lines (`showMatch` in the Delve's page, `keep-in-place.ts`), until
// the reader moves the page by their own input (`reader-input.ts`). Here the
// lines of every part but the match's are held back, so the page is still
// keeping the match when the reader scrolls: the page's own scroll is pulled
// back, the reader's is not, before the lines come or after.

/**
 * The file the one match is in, last in path order, below forty files of other
 * lines. The match is far enough down it that, kept in the middle, its file is
 * still the one under the reading line when the reader scrolls up a little: the
 * page's current file, which the keeping also ends on, stays the same.
 */
const MATCH_FILE = 'needle.txt';

/**
 * Answers to part requests held back from when the match's part is asked for,
 * as the search moves to it, until they are let go: those of the parts above
 * it that come near the screen with it. (Held any earlier, they would keep the
 * match's own from being asked for, since the page asks for a few at a time.)
 */
class HeldParts {
	holding = false;
	readonly held: Route[] = [];

	async install(page: Page): Promise<void> {
		await page.route(/\/api\/diffs\/[^/]+\/part\?/, async (route) => {
			const path = new URL(route.request().url()).searchParams.get('path');
			if (this.holding && path !== MATCH_FILE) {
				this.held.push(route);
				return;
			}
			await route.continue();
			if (path === MATCH_FILE) this.holding = true;
		});
	}

	async release(): Promise<void> {
		this.holding = false;
		for (const route of this.held.splice(0)) await route.continue();
	}
}

/** Where the current match's top is in the window, once it has stayed put for a few frames. */
function steadyMatchTop(page: Page): Promise<number> {
	return page.evaluate(
		() =>
			new Promise<number>((resolve) => {
				let last = Number.NaN;
				let steady = 0;
				const look = (): void => {
					const match = document.querySelector('[data-current-match]');
					const top = match === null ? Number.NaN : match.getBoundingClientRect().top;
					steady = top === last ? steady + 1 : 0;
					last = top;
					if (steady < 3) requestAnimationFrame(look);
					else resolve(top);
				};
				requestAnimationFrame(look);
			})
	);
}

/**
 * Opens a Delve of forty files and the match's, searches for the match with
 * the lines of every other part held back, and gives where the page keeps it.
 */
async function keptMatch(
	page: Page,
	world: Awaited<ReturnType<typeof makeJourneyWorld>>,
	beforeInput: () => Promise<void> = async () => {}
): Promise<{ parts: HeldParts; centred: number }> {
	const directory = await world.repository('nothing-new');
	const repo = GitRepo.open(absolutePath(directory));
	// Even before any lines load, the file headers must put the match outside
	// the viewport and its 1500px preload margin. Only a few lines each suffice.
	for (let n = 1; n <= 40; n += 1) {
		const name = `fill-${String(n).padStart(2, '0')}.txt`;
		await repo.write(name, Array.from({ length: 5 }, (_, i) => `${name} ${i + 1}\n`).join(''));
	}
	await repo.write(
		MATCH_FILE,
		Array.from({ length: 80 }, (_, i) => (i === 59 ? 'the needle\n' : `hay ${i + 1}\n`)).join('')
	);
	const parts = new HeldParts();
	await parts.install(page);
	await page.goto((await world.command([], directory)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

	await page.keyboard.press('/');
	await page.keyboard.type('the needle');
	await expect(page.getByRole('search')).toContainText('1 match in 1 file');
	await page.keyboard.press('Enter');
	const match = page.locator(`article.part:has([data-current-match])`);
	await expect(match).toHaveCount(1);
	await expect(match.getByRole('button', { name: MATCH_FILE, exact: true })).toHaveCount(1);
	// The parts above it, near the screen now, ask for their lines, which do not come.
	await expect.poll(() => parts.held.length).toBeGreaterThan(0);
	const centred = await steadyMatchTop(page);
	await beforeInput();

	// The page's own scroll, not the reader's: the match is put back in the middle.
	await page.evaluate(() => {
		window.scrollBy(0, -300);
	});
	await expect.poll(() => steadyMatchTop(page)).toBe(centred);
	return { parts, centred };
}

/** Checks the match stays where the reader's scroll left it, and there once the lines come. */
async function staysWhereScrolled(page: Page, parts: HeldParts, centred: number): Promise<void> {
	// Waited for, since the browser scrolls a moment after the input.
	await expect.poll(async () => Math.abs((await steadyMatchTop(page)) - centred) > 50).toBe(true);
	await parts.release();
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	expect(Math.abs((await steadyMatchTop(page)) - centred)).toBeGreaterThan(50);
}

test('a wheel stops the page keeping a search match in the middle', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const { parts, centred } = await keptMatch(page, world);
		const size = page.viewportSize();
		await page.mouse.move((size?.width ?? 0) / 2, (size?.height ?? 0) / 2);
		// A little, so the match's part is still the one the reader is in.
		await page.mouse.wheel(0, -200);
		await staysWhereScrolled(page, parts, centred);
	} finally {
		await world.close();
	}
});

test('a key that scrolls stops the page keeping a search match in the middle', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		// Out of the search box, which keeps keys typed in it, with no input of the reader's.
		const { parts, centred } = await keptMatch(page, world, async () => {
			await page.evaluate(() => {
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			});
		});
		// A few lines' worth, so the match's part is still the one the reader is in, and
		// only their input, not their moving to another part, ends the keeping.
		for (let n = 0; n < 3; n += 1) await page.keyboard.press('ArrowUp');
		await staysWhereScrolled(page, parts, centred);
	} finally {
		await world.close();
	}
});
