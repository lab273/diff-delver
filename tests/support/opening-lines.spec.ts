import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from './journey-world.ts';
import { absolutePath, GitRepo } from './git-repo.ts';

// Lines still being opened when the reader goes to a comment among them are
// waited for, not said to be unavailable. Their answer is held, so it is late.
test('going to a comment in unchanged lines still being opened waits for them', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		const showAll = file.getByRole('button', { name: 'Show all 8 unchanged lines above' });
		const comment = file.getByRole('article', { name: 'Your comment on After, line 3' });

		// A comment on an unchanged line, which is folded away again when the page is loaded again.
		await showAll.click();
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 3, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 3', exact: true }).click();
		const box = page.getByRole('form', { name: 'New comment on After, line 3', exact: true });
		await box.getByRole('textbox', { name: 'Comment' }).fill('Among the unchanged lines.');
		await box.getByRole('button', { name: 'Save comment', exact: true }).click();
		await expect(comment).toBeVisible();
		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(comment).toHaveCount(0);

		const release = Promise.withResolvers<undefined>();
		const asked = Promise.withResolvers<undefined>();
		await page.route('**/api/diffs/*/lines?*', async (route) => {
			asked.resolve(undefined);
			await release.promise;
			await route.continue();
		});
		await showAll.click();
		await asked.promise;
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		await page
			.getByRole('region', { name: 'Draft comments' })
			.getByRole('button', { name: 'Go to its lines: src/lexer.ts, After, line 3' })
			.click();
		const unavailable = page.getByText('Those lines could not be shown', { exact: false });
		// The page has gone to the file, and had frames enough to say what it would of the lines.
		await expect(file.first()).toBeInViewport();
		await page.evaluate(
			() =>
				new Promise((done) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							done(0);
						});
					});
				})
		);
		await expect(unavailable).toHaveCount(0);
		release.resolve(undefined);
		await expect(comment).toBeInViewport();
		await expect(unavailable).toHaveCount(0);
	} finally {
		await world.close();
	}
});

// Going to a comment and returning to a bookmark, both in the same folded lines
// while a step of them is still being opened, each wait for it and then open
// their own window in turn: the second is not dropped because the first is
// under way. The step's answer is held until both are waiting.
test('two returns to lines waiting on the same opening each open their window', async ({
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
		await file.getByRole('button', { name: 'Show all 174 unchanged lines' }).click();

		// A comment on line 151 and a bookmark on line 91, more than a window apart.
		const commented = file.getByRole('row', { name: /context 150$/ });
		await expect(commented).toBeVisible();
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 151, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 151', exact: true }).click();
		const box = page.getByRole('form', { name: 'New comment on After, line 151', exact: true });
		await box.getByRole('textbox', { name: 'Comment' }).fill('Far below the bookmark.');
		await box.getByRole('button', { name: 'Save comment', exact: true }).click();
		const comment = file.getByRole('article', { name: 'Your comment on After, line 151' });
		await expect(comment).toBeVisible();
		const bookmarked = file.getByRole('row', { name: /context 90$/ });
		await bookmarked.evaluate((element) => {
			element.scrollIntoView({ block: 'start' });
			const header = element.closest('article')?.querySelector('header');
			window.scrollBy(0, 1 - (header?.getBoundingClientRect().height ?? 0));
		});
		const more = page.getByRole('button', { name: 'More', exact: true });
		await more.click();
		await page.getByRole('menuitem', { name: 'Bookmark this spot' }).click();
		await expect(page.getByText(`Bookmarked ${path}, line 91.`, { exact: false })).toBeVisible();
		await page.evaluate(() => {
			window.scrollTo(0, 0);
		});
		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(comment).toHaveCount(0);
		await expect(bookmarked).toHaveCount(0);

		// The first step of the folded lines is held while both wait on it.
		const release = Promise.withResolvers<undefined>();
		const asked: string[] = [];
		await page.route('**/api/diffs/*/lines?*', async (route) => {
			asked.push(new URL(route.request().url()).searchParams.get('first') ?? '');
			if (asked.length === 1) await release.promise;
			await route.continue();
		});
		await file.getByRole('button', { name: /more unchanged lines: 5 to 24$/ }).click();
		await expect.poll(() => asked.length).toBe(1);
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		await page
			.getByRole('region', { name: 'Draft comments' })
			.getByRole('button', { name: `Go to its lines: ${path}, After, line 151` })
			.click();
		await more.click();
		await page.getByRole('menuitem', { name: `Return to bookmark ${path}` }).click();
		// Both have gone to the file and, given two frames, begun waiting for its lines; were
		// either slower, the held lines would come first and this test would not catch the race.
		await expect(file.first()).toBeInViewport();
		await page.evaluate(
			() =>
				new Promise((done) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							done(0);
						});
					});
				})
		);
		expect(asked).toEqual(['5']);
		release.resolve(undefined);

		await expect(bookmarked).toBeFocused();
		await expect(bookmarked).toBeInViewport({ ratio: 1 });
		await expect(
			page.getByText('The bookmarked line is unavailable', { exact: false })
		).toHaveCount(0);
		await expect(page.getByText('Those lines could not be shown', { exact: false })).toHaveCount(0);
		await expect(file.getByRole('row', { name: /context 70$/ })).toBeVisible();
		await expect(file.getByRole('row', { name: /context 110$/ })).toBeVisible();
		expect(asked).toEqual(['5', '131', '71']);
	} finally {
		await world.close();
	}
});
