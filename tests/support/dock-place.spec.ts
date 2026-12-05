/**
 * The dock, "Your review", is held at the foot of the window with `position:
 * fixed` (dd-daq.99): Firefox for Android moves what is fixed to the foot with
 * its toolbar, and taps with it, but left the dock sticky at the foot where the
 * toolbar had been. That toolbar cannot be played here, in Chromium; what can
 * be checked is that the dock sits and works as it did when it was sticky: at
 * the window's foot, across it, with the end of the diff scrolling clear above
 * it, and a tap on its toggle opening and putting it away.
 */
import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from './journey-world.ts';

const sizes = [
	{ name: 'a phone', width: 390, height: 844 },
	{ name: 'a desktop', width: 1280, height: 800 }
];

async function dockBox(page: Page) {
	const box = await page.locator('[data-overall-review]').boundingBox();
	if (box === null) throw new Error('The dock is not drawn.');
	return box;
}

for (const size of sizes) {
	test(`the dock is held at the foot of the window on ${size.name}`, async ({ page }) => {
		await page.setViewportSize({ width: size.width, height: size.height });
		const world = await makeJourneyWorld();
		try {
			const repo = await world.repository('shop');
			await page.goto((await world.command([], repo)).address);
			await expect(page.locator('html[data-ready]')).toHaveCount(1);
			const toggle = page.getByRole('button', { name: 'Your review', exact: true });
			await expect(toggle).toBeVisible();

			const width = await page.evaluate(() => document.documentElement.clientWidth);
			const atFoot = async (): Promise<void> => {
				await expect
					.poll(async () => {
						const box = await dockBox(page);
						return { left: box.x, width: box.width, bottom: box.y + box.height };
					})
					.toEqual({ left: 0, width, bottom: size.height });
			};
			await atFoot();

			// The end of the diff scrolls clear above the dock.
			await page.evaluate(() => {
				window.scrollTo(0, document.documentElement.scrollHeight);
			});
			await atFoot();
			const dock = await dockBox(page);
			const content = await page.locator('main.content').boundingBox();
			const lastLine = await page.locator('main.content tr').last().boundingBox();
			expect(content).not.toBeNull();
			expect(lastLine).not.toBeNull();
			expect((content?.y ?? 0) + (content?.height ?? 0)).toBeLessThanOrEqual(dock.y + 0.5);
			expect((lastLine?.y ?? 0) + (lastLine?.height ?? 0)).toBeLessThanOrEqual(dock.y + 0.5);

			// A tap on the toggle, where it is drawn, opens the dock and puts it away again.
			const tapToggle = async (): Promise<void> => {
				const box = await toggle.boundingBox();
				if (box === null) throw new Error('The toggle is not drawn.');
				await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
			};
			await tapToggle();
			await expect(toggle).toHaveAttribute('aria-expanded', 'true');
			await atFoot();

			// Open, the dock is at its tallest, and the end of the diff still scrolls clear above it.
			await page.evaluate(() => {
				window.scrollTo(0, document.documentElement.scrollHeight);
			});
			await expect
				.poll(async () => {
					const open = await dockBox(page);
					const line = await page.locator('main.content tr').last().boundingBox();
					return (line?.y ?? Infinity) + (line?.height ?? 0) <= open.y + 0.5;
				})
				.toBe(true);
			await atFoot();

			await tapToggle();
			await expect(toggle).toHaveAttribute('aria-expanded', 'false');
			await atFoot();
		} finally {
			await world.close();
		}
	});
}
