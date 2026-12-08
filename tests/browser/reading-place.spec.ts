import { expect, test, type Page, type Route } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// A Delve's page loaded again, by a reload or by Back from another of diff
// delver's pages, goes back to the file and line the reader was on, once the
// parts it needs have their lines, never by the window's old offset; the
// reader's own input meanwhile stops it, and a new visit opens at the top.
test.use({ viewport: { width: 1000, height: 600 } });

const FILES = ['one.txt', 'two.txt', 'three.txt', 'four.txt', 'five.txt', 'six.txt'];

/** A Delve of six new files of sixty lines, opened, with every part's lines drawn. */
async function openDelve(page: Page, world: JourneyWorld): Promise<void> {
	const directory = await world.repository('reading');
	const repo = GitRepo.open(absolutePath(directory));
	await repo.commit('Before the lists');
	const from = (await repo.git('rev-parse', 'HEAD')).trim();
	for (const name of FILES) {
		const lines = Array.from({ length: 60 }, (_, i) => `${name} line ${String(i + 1)}\n`);
		await repo.write(name, lines.join(''));
	}
	await repo.commit('Add the lists');
	const to = (await repo.git('rev-parse', 'HEAD')).trim();
	await page.goto((await world.command(['open', `${from}..${to}`], directory)).address);
	await settled(page);
}

/** The page ready, nothing on it busy, and the window still for ten frames. */
async function settled(page: Page): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				let last = window.scrollY;
				let still = 0;
				const look = (): void => {
					still = window.scrollY === last ? still + 1 : 0;
					last = window.scrollY;
					if (still >= 10) resolve();
					else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			})
	);
}

/** Scrolls with the wheel, as the reader does, to put the middle of five.txt near the top. */
async function readDeepIn(page: Page): Promise<{ file: string; line: string }> {
	const row = page
		.getByRole('article', { name: 'five.txt' })
		.locator('[data-reading-line="new:30"]');
	const distance = await row.evaluate((marker) => marker.getBoundingClientRect().top - 150);
	await page.mouse.move(500, 300);
	await page.mouse.wheel(0, distance);
	await settled(page);
	const place = await lineAtTop(page);
	expect(place.file).toBe('five.txt');
	return place;
}

/** The file, and the first line of it, that shows under the bar and the file's own header. */
function lineAtTop(page: Page): Promise<{ file: string; line: string }> {
	return page.evaluate(() => {
		const bar = document.querySelector('header.delve')?.getBoundingClientRect().bottom ?? 0;
		for (const part of document.querySelectorAll<HTMLElement>('article.part')) {
			if (part.getBoundingClientRect().bottom <= bar) continue;
			const header = part.querySelector('header')?.getBoundingClientRect().bottom ?? bar;
			const top = Math.max(bar, header);
			for (const row of part.querySelectorAll('tr')) {
				const marker = row.querySelector('[data-reading-line]');
				if (marker === null || row.getBoundingClientRect().bottom <= top + 1) continue;
				return {
					file:
						document
							.getElementById(part.getAttribute('aria-labelledby') ?? '')
							?.textContent.trim() ?? '',
					line: marker.getAttribute('data-reading-line') ?? ''
				};
			}
		}
		return { file: '', line: '' };
	});
}

/** Holds every part's lines until the returned function lets them go. */
async function holdLines(page: Page): Promise<() => Promise<void>> {
	const lines = Promise.withResolvers<undefined>();
	const part = (url: URL): boolean => url.pathname.endsWith('/part');
	const held = async (route: Route): Promise<void> => {
		await lines.promise;
		await route.fallback();
	};
	await page.route(part, held);
	return async () => {
		lines.resolve(undefined);
		await page.unroute(part, held);
	};
}

test('a reloaded Delve goes back to the file and line the reader was on', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		await openDelve(page, world);
		const place = await readDeepIn(page);

		const letGo = await holdLines(page);
		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await letGo();
		await settled(page);
		expect(await lineAtTop(page)).toEqual(place);
	} finally {
		await world.close();
	}
});

test('Back to a Delve from another page goes back to the file and line, and a link to it opens at its top', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openDelve(page, world);
		const address = page.url();
		const place = await readDeepIn(page);

		// Followed where it is, as the bar drawn in shows it: a click would first scroll to it.
		await page.getByRole('link', { name: 'diff delver' }).dispatchEvent('click');
		await expect(page).not.toHaveURL(address);
		const letGo = await holdLines(page);
		await page.goBack();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await letGo();
		await settled(page);
		expect(page.url()).toBe(address);
		expect(await lineAtTop(page)).toEqual(place);

		// Followed by a link, the Delve is a new visit: it opens at its top.
		await page.getByRole('link', { name: 'diff delver' }).dispatchEvent('click');
		await page
			.getByRole('link', { name: /Add the lists/ })
			.first()
			.click();
		await expect(page).toHaveURL(address);
		await settled(page);
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
	} finally {
		await world.close();
	}
});

test('the reader’s own scrolling while the place is coming back stops it', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		await openDelve(page, world);
		await readDeepIn(page);
		const deep = await page.evaluate(() => window.scrollY);

		const letGo = await holdLines(page);
		await page.reload();
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		// The wheel reaches the page some time after it is sent: the lines are let go only
		// once it has, so it comes while the place is still coming back however fast they come.
		await page.evaluate(() => {
			document.documentElement.dataset['wheelHeard'] = 'no';
			window.addEventListener(
				'wheel',
				() => {
					document.documentElement.dataset['wheelHeard'] = 'yes';
				},
				{ capture: true, once: true }
			);
		});
		await page.mouse.move(500, 300);
		await page.mouse.wheel(0, 100);
		await expect(page.locator('html[data-wheel-heard="yes"]')).toHaveCount(1);
		await letGo();
		await settled(page);
		expect(await page.evaluate(() => window.scrollY)).toBeLessThan(deep / 2);
	} finally {
		await world.close();
	}
});

test('a jump from the file reader goes to its line, not to the place the reader left', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await openDelve(page, world);
		await readDeepIn(page);

		// Closing the reader is Back to the Delve's page, which must not take the
		// reader to the place it had before the reader opened.
		await page.keyboard.press('t');
		const input = page.getByRole('combobox', { name: 'File name or path' });
		await expect(input).toBeFocused();
		await input.fill('two');
		await expect(page.getByRole('option', { name: 'two.txt Changed', exact: true })).toBeVisible();
		await page.keyboard.press('Enter');
		const reader = page.getByRole('dialog', { name: 'two.txt' });
		await expect(reader).toBeVisible();
		await reader.getByRole('button', { name: 'Show change at line 40 in the diff' }).click();
		await expect(reader).toBeHidden();
		await settled(page);
		expect((await lineAtTop(page)).file).toBe('two.txt');
	} finally {
		await world.close();
	}
});
