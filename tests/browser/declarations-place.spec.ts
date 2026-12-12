import { expect, test, type Page, type Route } from '@playwright/test';
import { BUSY_NOT_DECLARATIONS } from '../../src/lib/ui/viewer/keep-in-place.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

// Declarations changed comes after the parts, once diff delver has read the
// code: a Delve's page loaded again goes back to the reader's line without
// waiting for it, and the panel, drawn above that line when it comes, does
// not move the line the reader is on.
test.use({ viewport: { width: 1000, height: 420 } });

/** What is busy on the page; `BUSY_NOT_DECLARATIONS` leaves out the placeholder of Declarations changed. */
const BUSY = '[aria-busy="true"]';

/** The page ready, nothing on it busy but what `busy` leaves out, and the window still for ten frames. */
async function settled(page: Page, busy: string): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.locator(busy)).toHaveCount(0);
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

/** The first line of a file that shows under the bar and the file's own header, and where it is. */
function lineAtTop(page: Page): Promise<{ line: string; top: number }> {
	return page.evaluate(() => {
		const bar = document.querySelector('header.delve')?.getBoundingClientRect().bottom ?? 0;
		for (const part of document.querySelectorAll<HTMLElement>('article.part')) {
			if (part.getBoundingClientRect().bottom <= bar) continue;
			const header = part.querySelector('header')?.getBoundingClientRect().bottom ?? bar;
			const top = Math.max(bar, header);
			for (const row of part.querySelectorAll('tr')) {
				const marker = row.querySelector('[data-reading-line]');
				const box = row.getBoundingClientRect();
				if (marker === null || box.bottom <= top + 1) continue;
				return {
					line: `${part.getAttribute('aria-labelledby') ?? ''} ${marker.getAttribute('data-reading-line') ?? ''}`,
					top: Math.round(box.top)
				};
			}
		}
		return { line: '', top: 0 };
	});
}

/** Holds the answers to the requests `matches` picks until the returned function lets them go. */
async function hold(page: Page, matches: (url: URL) => boolean): Promise<() => Promise<void>> {
	const answers = Promise.withResolvers<undefined>();
	const held = async (route: Route): Promise<void> => {
		await answers.promise;
		await route.fallback();
	};
	await page.route(matches, held);
	return async () => {
		answers.resolve(undefined);
		await page.unroute(matches, held);
	};
}

test('a reloaded Delve goes back to the reader’s line without waiting for Declarations changed, which then does not move it', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin');
		await page.goto((await world.command([], shop)).address);
		await settled(page, BUSY);
		await expect(page.getByRole('region', { name: /^Declarations changed in / })).not.toHaveCount(
			0
		);

		// The reader reads Discount.kt, below the panel of Declarations changed.
		const row = page
			.getByRole('article', { name: /Discount\.kt/ })
			.locator('[data-reading-line="new:12"]');
		const distance = await row.evaluate((marker) => marker.getBoundingClientRect().top - 150);
		await page.mouse.move(500, 300);
		await page.mouse.wheel(0, distance);
		await settled(page, BUSY);
		const place = await lineAtTop(page);
		expect(place.line).toMatch(/new:\d+$/);

		const letDeclarationsGo = await hold(page, (url) => url.pathname.endsWith('/declarations'));
		await page.reload();
		// Back at the reader's line while Declarations changed is still on its way.
		await settled(page, BUSY_NOT_DECLARATIONS);
		await expect(page.locator(BUSY)).not.toHaveCount(0);
		const back = await lineAtTop(page);
		expect(back.line).toBe(place.line);

		// It comes, above the reader's line, which stays where it was.
		await letDeclarationsGo();
		await settled(page, BUSY);
		await expect(page.getByRole('region', { name: /^Declarations changed in / })).not.toHaveCount(
			0
		);
		expect(await lineAtTop(page)).toEqual(back);
	} finally {
		await world.close();
	}
});
