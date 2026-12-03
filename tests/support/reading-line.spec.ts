import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from './journey-world.ts';

// The outline marks the file the keyboard is in until the reader scrolls by
// their own input (src/lib/ui/viewer/reading-line.svelte.ts). Space on a file's
// tick box ticks it and scrolls nothing of itself: when the tick puts the file
// away at the foot of the page, the page grows shorter and the browser scrolls
// it up, and that scroll, which comes just after Space, is the page's own, so
// the mark stays on the file (J2's "Changes to files themselves").
test('ticking a file with Space at the foot of the page keeps the outline on it', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('assorted');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

		const outline = page.getByRole('navigation', { name: 'Sections' });
		const marked = outline.locator('a[href^="#part-"][aria-current="location"]');
		const tick = page
			.getByRole('article', { name: 'src/new-name.ts' })
			.getByRole('checkbox', { name: 'Reviewed: src/new-name.ts' });
		await tick.focus();
		// The page at its foot, by no input of the reader's: another file is under the reading line.
		const foot = await page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
			return window.scrollY;
		});
		await expect(marked).toHaveAccessibleName(/^src\/new-name\.ts,/);

		await page.keyboard.press(' ');
		await expect(tick).toBeChecked();
		// The file put away, the page grew shorter and the browser scrolled it up; once that
		// scroll's event has come, two frames on, the outline has said where the reader is. It
		// is read once, not waited for: the page's own refresh, now and then, would mend it.
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(foot);
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							resolve();
						});
					});
				})
		);
		expect(await marked.getAttribute('title')).toBe('src/new-name.ts');

		// A key that scrolls the page is the reader's: the outline follows the line.
		await page.keyboard.press('PageUp');
		await expect(marked).not.toHaveAccessibleName(/^src\/new-name\.ts,/);
	} finally {
		await world.close();
	}
});
