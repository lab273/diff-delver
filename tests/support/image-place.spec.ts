import { expect, test, type Locator } from '@playwright/test';
import { makeJourneyWorld } from './journey-world.ts';

/** Where an element is on the page, rounded to the pixel. */
async function placeOf(element: Locator) {
	const box = await element.boundingBox();
	if (box === null) throw new Error('Not drawn');
	return {
		x: Math.round(box.x),
		y: Math.round(box.y),
		width: Math.round(box.width),
		height: Math.round(box.height)
	};
}

// An image whose header gave its size is drawn in its place before its
// picture arrives, so nothing below it moves as it loads. The pictures'
// requests are held until the place has been measured.
test('a changed image keeps its place while its pictures load', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('images');
		const release = Promise.withResolvers<undefined>();
		let asked = 0;
		await page.route('**/api/diffs/*/image?*', async (route) => {
			asked += 1;
			await release.promise;
			await route.continue();
		});
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);

		const badge = page.getByRole('article', { name: 'assets/badge.png' });
		const before = badge.getByRole('img', { name: 'Before: assets/badge.png' });
		const after = badge.getByRole('img', { name: 'After: assets/badge.png' });
		await expect(after).toBeAttached();
		await expect.poll(() => asked).toBeGreaterThanOrEqual(2);
		// Its size is said before either picture has loaded.
		await expect(badge).toContainText('Before PNG, 48 × 32 pixels, 140 bytes');
		const loaded = (picture: Locator) =>
			picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);
		expect(await loaded(before)).toBe(false);
		const waiting = {
			before: await placeOf(before),
			after: await placeOf(after),
			badge: await placeOf(badge)
		};
		// The badge is 48 × 32 pixels, drawn four times its size.
		expect(waiting.before).toMatchObject({ width: 192, height: 128 });

		release.resolve(undefined);
		await expect.poll(() => loaded(before)).toBe(true);
		await expect.poll(() => loaded(after)).toBe(true);
		await expect(badge.locator('[aria-busy="true"]')).toHaveCount(0);
		expect({
			before: await placeOf(before),
			after: await placeOf(after),
			badge: await placeOf(badge)
		}).toEqual(waiting);
	} finally {
		await world.close();
	}
});
