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

// While the pixels are compared, the comparison's picture is given its place
// at the size both sides' headers gave, and the line above it the height its
// words will take, so nothing below it moves when it is drawn, on a phone too,
// where those words wrap. The pictures' requests are held until the place has
// been measured.
for (const width of [1280, 390]) {
	test(`the pixel difference keeps its place while the pixels are compared, ${width} wide`, async ({
		page
	}) => {
		const world = await makeJourneyWorld();
		try {
			await page.setViewportSize({ width, height: 800 });
			const repo = await world.repository('images');
			const release = Promise.withResolvers<undefined>();
			await page.route('**/api/diffs/*/image?*', async (route) => {
				await release.promise;
				await route.continue();
			});
			await page.goto((await world.command([], repo)).address);
			await expect(page.locator('html[data-ready]')).toHaveCount(1);

			const badge = page.getByRole('article', { name: 'assets/badge.png' });
			const below = page.getByRole('article', { name: 'assets/banner.png' });
			await badge.getByRole('button', { name: 'Pixel difference' }).click();
			await expect(badge.getByRole('button', { name: 'Pixel difference' })).toHaveAttribute(
				'aria-pressed',
				'true'
			);
			await expect(badge).toContainText('Comparing the pixels…');
			await expect(badge.locator('[aria-busy="true"]')).toHaveCount(1);
			const waiting = { badge: await placeOf(badge), below: await placeOf(below) };

			release.resolve(undefined);
			const picture = badge.getByRole('img', {
				name: 'The pixels that changed in assets/badge.png, in magenta'
			});
			await expect(picture).toBeVisible();
			await expect(badge.locator('[aria-busy="true"]')).toHaveCount(0);
			await expect(badge).not.toContainText('Comparing the pixels…');
			// The badge is 48 × 32 pixels, drawn four times its size, inside a hairline.
			expect(await placeOf(picture)).toMatchObject({ width: 194, height: 130 });
			expect({ badge: await placeOf(badge), below: await placeOf(below) }).toEqual(waiting);
		} finally {
			await world.close();
		}
	});
}
