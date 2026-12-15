import { expect, test } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

for (const finishReview of [false, true]) {
	test(`scrolling during a filtered ${finishReview ? 'section' : 'file'} tick keeps the new reading place`, async ({
		page
	}) => {
		await page.setViewportSize({ width: 880, height: 500 });
		const world = await makeJourneyWorld();
		const release = Promise.withResolvers<undefined>();
		try {
			const directory = await world.repository('reading');
			const repo = GitRepo.open(absolutePath(directory));
			await repo.commit('Base for the viewport check');
			const names = ['first.txt', 'intermediate.txt', 'last.txt'];
			for (const name of names) {
				await repo.write(
					name,
					Array.from({ length: 130 }, (_, i) => `${name} line ${i + 1}\n`).join('')
				);
			}
			await page.goto((await world.command([], directory)).address);
			await expect(page.locator('html[data-ready]')).toHaveCount(1);
			await page.keyboard.press('u');
			const first = page.getByRole('article', { name: 'first.txt', exact: true });
			const last = page.getByRole('article', { name: 'last.txt', exact: true });
			const tick = page.getByRole('checkbox', {
				name: finishReview ? 'All reviewed: Not sorted yet' : 'Reviewed: first.txt'
			});
			const lastLine = last.getByRole('row', { name: /last\.txt line 130$/ });
			// Let the last file load before End so a late layout cannot move the end.
			await last.scrollIntoViewIfNeeded();
			await expect(lastLine).toBeVisible();
			const requested = Promise.withResolvers<undefined>();
			await page.route('**/reviewed', async (route) => {
				requested.resolve(undefined);
				await release.promise;
				await route.continue();
			});
			await tick.focus();
			await page.keyboard.press('Space');
			await requested.promise;
			await expect(first.getByRole('button', { name: 'first.txt' })).toHaveAttribute(
				'aria-expanded',
				'false'
			);
			if (finishReview) {
				await expect(last.getByRole('button', { name: 'last.txt' })).toHaveAttribute(
					'aria-expanded',
					'false'
				);
			}
			await page.keyboard.press('End');

			const distanceFromEnd = (): Promise<number> =>
				page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY);
			await expect.poll(distanceFromEnd).toBeLessThan(2);
			if (!finishReview) await expect(lastLine).toBeInViewport();
			const lastTop = (await last.boundingBox())?.y ?? 0;
			release.resolve(undefined);
			await expect(first).toHaveCount(0);

			if (finishReview) {
				await expect(page.getByRole('heading', { name: 'Everything is reviewed' })).toBeFocused();
			} else {
				await expect(last.getByRole('button', { name: 'last.txt' })).toBeFocused();
				expect((await last.boundingBox())?.y).toBeCloseTo(lastTop, 0);
			}
			await expect.poll(distanceFromEnd).toBeLessThan(2);
		} finally {
			release.resolve(undefined);
			await world.close();
		}
	});
}

test('search shows a match under wrapped sticky controls and the draft review', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 460 });
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('reading');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.commit('Base for the search check');
		const name = 'a-long-file-name-for-a-review-header-that-wraps-to-more-than-one-line.txt';
		await repo.write(
			name,
			Array.from({ length: 150 }, (_, i) =>
				i === 75 ? 'unique needle\n' : `a nearby line ${i + 1}\n`
			).join('')
		);
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const part = page.getByRole('article', { name });
		const line = part.getByRole('row', { name: /a nearby line 40$/ });
		await line.scrollIntoViewIfNeeded();
		await expect(line).toBeInViewport();
		await page.keyboard.press('/');
		const input = page.getByRole('searchbox', { name: 'Search the diff' });
		await expect(input).toBeFocused();
		await input.fill('unique needle');
		await input.press('Enter');
		const match = part.locator('[data-current-match]');
		await expect(match).toContainText('unique needle');

		// Keep this viewport short enough that centring against the window
		// would put the match under the wrapped search and file header. On a
		// window this narrow the draft review is under the bars, above them.
		await expect
			.poll(() =>
				match.evaluate((element) => {
					const search = document.querySelector('[role="search"]')?.getBoundingClientRect();
					const header = element
						.closest('article')
						?.querySelector('header')
						?.getBoundingClientRect();
					const draft = document.querySelector('[data-overall-review]')?.getBoundingClientRect();
					const match = element.getBoundingClientRect();
					const above = Math.max(search?.bottom ?? 0, header?.bottom ?? 0);
					return {
						windowCentreIsCovered: above > innerHeight / 2,
						matchClearsHeader: match.top >= above - 1,
						matchClearsDraft: match.top >= (draft?.bottom ?? Infinity) - 1,
						matchInWindow: match.bottom <= innerHeight + 1
					};
				})
			)
			.toEqual({
				windowCentreIsCovered: true,
				matchClearsHeader: true,
				matchClearsDraft: true,
				matchInWindow: true
			});
	} finally {
		await world.close();
	}
});

test('a historical Delve with no draft still offers the next change on a phone', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('shop');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toBeAttached();
		await page.keyboard.press('v');
		await page
			.getByRole('textbox', { name: /^Your overall review/ })
			.fill('Review to look back on.');
		await page.getByRole('button', { name: 'Finish and copy', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Finished reviews' })).toBeVisible();

		const past = new URL(page.url());
		past.searchParams.set('review', '1');
		await page.goto(past.href);
		await expect(page.locator('html[data-ready]')).toBeAttached();
		const navigation = page.getByRole('region', { name: 'Review navigation' });
		const next = navigation.getByRole('button', { name: 'Start reviewing', exact: true });
		await expect(next).toBeInViewport();
		await next.click();
		// The first thing to read is the declarations the diff changes, then its first file.
		await expect(
			page.getByRole('region', { name: 'Declarations changed in Not sorted yet', exact: true })
		).toBeFocused();
		await page.keyboard.press('n');
		await expect(page.getByRole('button', { name: 'src/cart.ts', exact: true })).toBeFocused();

		await page.getByRole('link', { name: 'Back to the current version' }).click();
		await expect(page.getByRole('button', { name: 'Your review', exact: true })).toHaveAttribute(
			'aria-expanded',
			'true'
		);
	} finally {
		await world.close();
	}
});
