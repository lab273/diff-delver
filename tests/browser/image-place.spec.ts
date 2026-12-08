import { expect, test, type Locator } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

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
// been measured. A PNG's pixels are compared at its own size and drawn larger;
// an SVG's as the page draws it, at the screen's resolution, so its canvas has
// as many pixels as the screen shows of it, and the count says how many times
// its size it was compared at.
const comparisons = [
	{
		path: 'assets/badge.png',
		below: 'assets/banner.png',
		ratio: 1,
		canvas: 48,
		count: '170 of 1,536 pixels changed, shown in magenta'
	},
	{
		path: 'assets/logo.svg',
		below: 'assets/new-icon.png',
		ratio: 1,
		canvas: 192,
		count: '9,354 of 36,864 pixels changed, compared at 6 times their size, shown in magenta'
	},
	{
		path: 'assets/logo.svg',
		below: 'assets/new-icon.png',
		ratio: 2,
		canvas: 384,
		count: 'of 147,456 pixels changed, compared at 12 times their size, shown in magenta'
	}
] as const;

for (const { path, below: next, ratio, canvas, count } of comparisons) {
	for (const width of [1280, 390]) {
		test.describe(`${width} wide, ${ratio} screen ${ratio === 1 ? 'pixel' : 'pixels'} to each of the page's`, () => {
			test.use({ viewport: { width, height: 800 }, deviceScaleFactor: ratio });
			test(`the pixel difference of ${path} keeps its place while the pixels are compared`, async ({
				page
			}) => {
				const world = await makeJourneyWorld();
				try {
					const repo = await world.repository('images');
					const release = Promise.withResolvers<undefined>();
					await page.route('**/api/diffs/*/image?*', async (route) => {
						await release.promise;
						await route.continue();
					});
					await page.goto((await world.command([], repo)).address);
					await expect(page.locator('html[data-ready]')).toHaveCount(1);

					const article = page.getByRole('article', { name: path });
					const below = page.getByRole('article', { name: next });
					await article.scrollIntoViewIfNeeded();
					await article.getByRole('button', { name: 'Pixel difference' }).click();
					await expect(article.getByRole('button', { name: 'Pixel difference' })).toHaveAttribute(
						'aria-pressed',
						'true'
					);
					await expect(article).toContainText('Comparing the pixels…');
					await expect(article.locator('[aria-busy="true"]')).toHaveCount(1);
					const waiting = { article: await placeOf(article), below: await placeOf(below) };

					release.resolve(undefined);
					const picture = article.getByRole('img', {
						name: `The pixels that changed in ${path}, in magenta`
					});
					await expect(picture).toBeVisible();
					await expect(article.locator('[aria-busy="true"]')).toHaveCount(0);
					await expect(article).not.toContainText('Comparing the pixels…');
					await expect(article).toContainText(count);
					// The badge is 48 × 32 pixels drawn four times its size, the logo
					// 32 × 32 drawn six times, each inside a hairline.
					expect(await placeOf(picture)).toMatchObject(
						path === 'assets/badge.png' ? { width: 194, height: 130 } : { width: 194, height: 194 }
					);
					expect(
						await picture.locator('canvas').evaluate((drawn: HTMLCanvasElement) => drawn.width)
					).toBe(canvas);
					expect({ article: await placeOf(article), below: await placeOf(below) }).toEqual(waiting);
				} finally {
					await world.close();
				}
			});
		});
	}
}
