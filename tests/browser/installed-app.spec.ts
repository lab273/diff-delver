import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('the installed app follows the header colour when the system theme changes', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.goto(world.daemon.origin);
		const link = page.locator('link[rel="manifest"]');
		for (const theme of ['dark', 'light'] as const) {
			await page.emulateMedia({ colorScheme: theme });
			const path = `/manifest.webmanifest?theme=${theme}`;
			await expect(link).toHaveAttribute('href', path);
			const response = await page.request.get(new URL(path, page.url()).href);
			const color = await page
				.locator(`meta[name="theme-color"][media="(prefers-color-scheme: ${theme})"]`)
				.getAttribute('content');
			expect(await response.json()).toMatchObject({ id: '/', theme_color: color });
			const header = page.getByRole('banner');
			expect(
				await header.evaluate((element) =>
					getComputedStyle(element).getPropertyValue('--color-subtle').trim()
				)
			).toBe(color);
		}
	} finally {
		await world.close();
	}
});
