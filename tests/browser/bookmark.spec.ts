import { expect, test, type Locator } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

test.use({ viewport: { width: 420, height: 660 }, hasTouch: true });

/**
 * A touch where a control is. Playwright's own `tap` first scrolls the page as
 * if a control kept at the top of the screen were behind what is kept there.
 */
async function touch(control: Locator): Promise<void> {
	await expect(control).toBeInViewport({ ratio: 1 });
	const box = await control.boundingBox();
	if (box === null) throw new Error('The control is not on the page.');
	await control.page().touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

// Journeys use the keyboard. Exercise the bookmark in the More menu with a touch screen.
test('bookmarks an expanded unchanged line by touch and restores a bounded window', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('long-file');
		const repo = GitRepo.open(absolutePath(directory));
		const path = 'data/rows.txt';
		const context = Array.from({ length: 180 }, (_, i) => `context ${String(i + 1)}\n`).join('');
		await repo.write(path, `before first\n${context}before last\n`);
		await repo.commit('Put unchanged context between two changes');
		await repo.write(path, `after first\n${context}after last\n`);
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: path });
		const gap = file.getByRole('button', { name: 'Show all 174 unchanged lines' });
		await gap.tap();
		const row = file.getByRole('row', { name: /context 90$/ });
		await expect(row).toBeVisible();
		await row.evaluate((element) => {
			element.scrollIntoView({ block: 'start' });
			const header = element.closest('article')?.querySelector('header');
			// The browser itself keeps the bar clear.
			window.scrollBy(0, 1 - (header?.getBoundingClientRect().height ?? 0));
		});
		const more = page.getByRole('button', { name: 'More', exact: true });
		const save = page.getByRole('menuitem', { name: 'Bookmark this spot' });
		const before = await page.evaluate(() => window.scrollY);
		await touch(more);
		await touch(save);
		expect(await page.evaluate(() => window.scrollY)).toBe(before);

		await page.reload();
		const back = page.getByRole('menuitem', { name: `Return to bookmark ${path}` });
		// Restoring the reading position folds the tools away on a phone.
		await touch(page.getByRole('button', { name: 'Show Delve tools' }));
		await touch(more);
		await touch(back);
		await expect(row).toBeFocused();
		await expect(row).toBeInViewport({ ratio: 1 });
		await expect(file.getByRole('row', { name: /context 70$/ })).toBeVisible();
		await expect(file.getByRole('row', { name: /context 110$/ })).toBeVisible();
		await expect(file.getByRole('row', { name: /context 69$/ })).toHaveCount(0);
		await expect(file.getByRole('row', { name: /context 111$/ })).toHaveCount(0);
		await file.getByRole('button', { name: 'Show all 133 unchanged lines' }).tap();
		await expect(row).toHaveCount(1);
		await expect(file.getByRole('row', { name: /context 111$/ })).toBeVisible();
	} finally {
		await world.close();
	}
});

// After a reload the page goes back, quietly, to where the reader was (the page's
// `snapshot`), opening a window of unchanged lines around that line. The reader
// returning to a bookmark a few lines away, while that window's lines are still
// arriving, is given the window around the bookmarked line, not the other one.
test('returning to a bookmark opens its own window while the reading place is restored', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('long-file');
		const repo = GitRepo.open(absolutePath(directory));
		const path = 'data/rows.txt';
		const context = Array.from({ length: 180 }, (_, i) => `context ${String(i + 1)}\n`).join('');
		await repo.write(path, `before first\n${context}before last\n`);
		await repo.commit('Put unchanged context between two changes');
		await repo.write(path, `after first\n${context}after last\n`);
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: path });
		await file.getByRole('button', { name: 'Show all 174 unchanged lines' }).tap();
		const row = file.getByRole('row', { name: /context 90$/ });
		await expect(row).toBeVisible();
		await row.evaluate((element) => {
			element.scrollIntoView({ block: 'start' });
			const header = element.closest('article')?.querySelector('header');
			window.scrollBy(0, 1 - (header?.getBoundingClientRect().height ?? 0));
		});
		const more = page.getByRole('button', { name: 'More', exact: true });
		await touch(more);
		await touch(page.getByRole('menuitem', { name: 'Bookmark this spot' }));
		await expect(page.getByText(`Bookmarked ${path}, line 91.`, { exact: false })).toBeVisible();
		// The reader reads on a few lines up, so the page is left at another line than the bookmark's.
		const rowHeight = await row.evaluate((element) => element.getBoundingClientRect().height);
		await page.evaluate((by) => {
			window.scrollBy(0, by);
		}, -5 * rowHeight);

		// The unchanged lines the restore asks for are held until the bookmark is being returned to.
		const release = Promise.withResolvers<undefined>();
		const asked: string[] = [];
		await page.route('**/api/diffs/*/lines?*', async (route) => {
			const first = new URL(route.request().url()).searchParams.get('first') ?? '';
			asked.push(first);
			if (asked.length === 1) await release.promise;
			await route.continue();
		});
		await page.reload();
		await expect.poll(() => asked.length).toBe(1);
		// The restore asks for the window around where the reader was, not around the bookmark.
		expect(asked[0]).not.toBe('71');
		await touch(more);
		await touch(page.getByRole('menuitem', { name: `Return to bookmark ${path}` }));
		release.resolve(undefined);

		await expect(row).toBeFocused();
		await expect(row).toBeInViewport({ ratio: 1 });
		await expect(file.getByRole('row', { name: /context 70$/ })).toBeVisible();
		await expect(file.getByRole('row', { name: /context 110$/ })).toBeVisible();
		await expect(file.getByRole('row', { name: /context 69$/ })).toHaveCount(0);
		await expect(file.getByRole('row', { name: /context 111$/ })).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('uses visible code ahead of the bottom of the preceding file', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('long-file');
		const repo = GitRepo.open(absolutePath(directory));
		const context = Array.from({ length: 25 }, (_, i) => `context ${String(i + 1)}\n`).join('');
		await repo.write('a.txt', `before A\n${context}`);
		await repo.write('b.txt', `before B\n${context}`);
		await repo.write('c.txt', 'before C\n');
		await repo.commit('Give each file a collapsed context footer');
		await repo.write('a.txt', `after A\n${context}`);
		await repo.write('b.txt', `after B\n${context}`);
		await repo.write('c.txt', context);
		await page.goto((await world.command([], directory)).address);
		const first = page.getByRole('article', { name: 'a.txt' });
		const second = page.getByRole('article', { name: 'b.txt' });
		await expect(
			first.getByRole('button', { name: 'Show all 22 unchanged lines below' })
		).toBeVisible();
		await expect(second.getByRole('row', { name: /after B$/ })).toBeVisible();
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		// Leave a few pixels of the first file's collapsed context footer in view.
		await first.evaluate((element) => {
			const bar = document.querySelector('body header');
			window.scrollBy(
				0,
				element.getBoundingClientRect().bottom - 8 - (bar?.getBoundingClientRect().height ?? 0)
			);
		});
		await expect(first).toBeInViewport();
		await expect(second.getByRole('row', { name: /after B$/ })).toBeInViewport();
		await touch(page.getByRole('button', { name: 'More', exact: true }));
		await touch(page.getByRole('menuitem', { name: 'Bookmark this spot' }));
		await expect(page.getByText(/^Bookmarked b\.txt, line/)).toBeVisible();
	} finally {
		await world.close();
	}
});

test('explains when the bookmarked section is filtered but another part of the file is visible', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('reading');
		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1);
		const file = 'src/pairs.ts';
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [{ id: 'prices', title: 'Price updates' }]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [{ file, hunks: ['h1'], section: 'prices' }]
		});
		await page.goto(address);
		const prices = page
			.getByRole('region', { name: 'Price updates' })
			.getByRole('article', { name: file });
		const row = prices.getByRole('row', { name: /price5 = 55;/ });
		await expect(row).toBeVisible();
		await row.evaluate((element) => {
			element.scrollIntoView({ block: 'start' });
			window.scrollBy(0, 1);
		});
		const more = page.getByRole('button', { name: 'More', exact: true });
		await touch(more);
		await touch(page.getByRole('menuitem', { name: 'Bookmark this spot' }));
		await prices.getByRole('checkbox', { name: 'Reviewed: src/pairs.ts' }).check();
		await page.keyboard.press('u');
		await expect(prices).toBeHidden();
		await expect(page.getByRole('article', { name: file })).toBeVisible();
		await touch(more);
		await touch(page.getByRole('menuitem', { name: 'Return to bookmark src/pairs.ts' }));
		await expect(
			page.getByText(
				'The filters hide the bookmarked line in src/pairs.ts. Show everything to return to it.'
			)
		).toBeVisible();
	} finally {
		await world.close();
	}
});
