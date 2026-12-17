import { expect, test } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('SVG backgrounds cover both sides and stay out of the pixel difference', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('images');
		await page.setViewportSize({ width: 390, height: 820 });
		await page.goto((await world.command([], directory)).address);
		const logo = page.getByRole('article', { name: 'assets/logo.svg' });
		await logo.scrollIntoViewIfNeeded();
		const grounds = logo.getByRole('group', { name: 'Background for assets/logo.svg' });
		const pick = (name: string) => grounds.getByRole('button', { name, exact: true });
		const mode = (name: string) => logo.getByRole('button', { name, exact: true }).click();
		await expect(pick('Transparent')).toHaveAttribute('aria-pressed', 'true');
		const frames = logo.locator('.frame');
		await expect(frames).toHaveCount(2);
		for (const [name, colour] of [
			['White', 'rgb(255, 255, 255)'],
			['Black', 'rgb(0, 0, 0)'],
			['Magenta', 'rgb(255, 0, 255)']
		] as const) {
			await pick(name).click();
			await expect(pick(name)).toHaveAttribute('aria-pressed', 'true');
			await expect(frames.first()).toHaveCSS('background-color', colour);
			await expect(frames.last()).toHaveCSS('background-color', colour);
		}
		await mode('Slider');
		await expect(logo.locator('.after')).toHaveCSS('background-color', 'rgb(255, 0, 255)');
		await mode('Onion skin');
		await expect(frames).toHaveCSS('background-color', 'rgb(255, 0, 255)');
		await mode('Pixel difference');
		await expect(grounds).toHaveCount(0);
		await expect(logo.getByRole('img', { name: /The pixels that changed/ })).toBeVisible();
		await mode('Side by side');
		await expect(pick('Magenta')).toHaveAttribute('aria-pressed', 'true');
		await pick('Transparent').click();
		await expect(frames.first()).toHaveCSS('background-image', /conic-gradient/);
	} finally {
		await world.close();
	}
});

test('an SVG cannot run scripts or load external resources, even opened directly', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('nothing-new');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'probe.svg',
			`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" onload="this.setAttribute('data-loaded','yes')">
			<script>document.documentElement.setAttribute('data-ran','yes')</script>
			<script href="/svg-probe.js"/>
			<image href="/svg-probe.png" width="16" height="16"/>
			<circle cx="16" cy="16" r="8" fill="red"/>
		</svg>`
		);
		await repo.git('add', 'probe.svg');
		const requests: string[] = [];
		await page.route('**/svg-probe.*', async (route) => {
			requests.push(route.request().url());
			await route.abort();
		});
		await page.goto((await world.command([], directory)).address);
		const part = page.getByRole('article', { name: 'probe.svg' });
		const img = part.getByRole('img', { name: 'Added: probe.svg' });
		const url = await img.evaluate(async (element: HTMLImageElement) => {
			await element.decode();
			return element.src;
		});
		await expect(part.locator('script')).toHaveCount(0);
		await expect(part.getByRole('button', { name: 'Black', exact: true })).toBeVisible();
		await page.goto(url);
		await expect(page.locator('svg > circle')).toHaveCount(1);
		await expect(page.locator('[data-loaded], [data-ran]')).toHaveCount(0);
		expect(requests).toEqual([]);
	} finally {
		await world.close();
	}
});
