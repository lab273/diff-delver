import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

/**
 * Waits for Declarations changed above the files to be shown, which moves
 * the lines below it, so where a line is drawn stays put while it is
 * dragged over.
 */
async function declarationsShown(page: Page): Promise<void> {
	await expect(
		page.getByRole('region', { name: /^Declarations changed in / }).first()
	).toBeVisible();
	await expect(page.locator('[data-declarations][aria-busy="true"]')).toHaveCount(0);
	await expect(page.getByText('has not read the code of', { exact: false })).toHaveCount(0);
}

// A part's colours may come while the reader is selecting its code. Drawing the
// lines again in colour must leave what they selected selected.
test('colours that come while code is being selected leave the selection as it was', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const release = Promise.withResolvers<undefined>();
		let held = 0;
		await page.route('**/api/diffs/*/colours?*', async (route) => {
			held += 1;
			await release.promise;
			await route.continue();
		});
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const lexer = page.getByRole('article', { name: 'src/lexer.ts' });
		const code = (line: number) =>
			lexer
				.locator('tr', {
					has: page.getByRole('button', {
						name: `Comment on, flag or ask about line ${String(line)}, after`,
						exact: true
					})
				})
				.locator('td.code');
		await expect(code(11)).toBeVisible();
		await expect.poll(() => held).toBeGreaterThan(0);
		await declarationsShown(page);
		await expect(lexer.locator('td.code [class^="code-"]')).toHaveCount(0);

		// The reader drags over three lines, and is still holding the button when the colours come.
		const start = await code(9).boundingBox();
		const end = await code(11).boundingBox();
		if (start === null || end === null) throw new Error('The lines must be drawn');
		await page.mouse.move(start.x + 40, start.y + start.height / 2);
		await page.mouse.down();
		await page.mouse.move(end.x + 120, end.y + end.height / 2, { steps: 5 });
		const selected = () => page.evaluate(() => window.getSelection()?.toString() ?? '');
		const before = await selected();
		expect(before).toContain('Words are split on white space.');

		release.resolve(undefined);
		await expect(lexer.locator('td.code [class^="code-"]').first()).toBeAttached();
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		expect(await selected()).toBe(before);
		// The drag goes on from where it started.
		const middle = await code(10).boundingBox();
		if (middle === null) throw new Error('The line must be drawn');
		await page.mouse.move(middle.x + 120, middle.y + middle.height / 2, { steps: 5 });
		const shorter = await selected();
		expect(shorter.length).toBeLessThan(before.length);
		expect(before.startsWith(shorter.slice(0, 20))).toBe(true);
		await page.mouse.up();
		expect(await selected()).toBe(shorter);
	} finally {
		await world.close();
	}
});

// The browser announces a change of the selection a task after it makes it, so
// colours may come between the press that starts a drag and that announcement.
// Holding every announcement back from the page stands for that, every time.
test('colours that come before a press is announced still leave the drag selecting', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.addInitScript(() => {
			document.addEventListener(
				'selectionchange',
				(event) => {
					event.stopImmediatePropagation();
				},
				{ capture: true }
			);
		});
		const release = Promise.withResolvers<undefined>();
		let held = 0;
		await page.route('**/api/diffs/*/colours?*', async (route) => {
			held += 1;
			await release.promise;
			await route.continue();
		});
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const lexer = page.getByRole('article', { name: 'src/lexer.ts' });
		const code = (line: number) =>
			lexer
				.locator('tr', {
					has: page.getByRole('button', {
						name: `Comment on, flag or ask about line ${String(line)}, after`,
						exact: true
					})
				})
				.locator('td.code');
		await expect(code(11)).toBeVisible();
		await expect.poll(() => held).toBeGreaterThan(0);
		await declarationsShown(page);

		// The reader presses the button on line 9, and the colours come before they drag.
		const start = await code(9).boundingBox();
		const end = await code(11).boundingBox();
		if (start === null || end === null) throw new Error('The lines must be drawn');
		await page.mouse.move(start.x + 40, start.y + start.height / 2);
		await page.mouse.down();
		release.resolve(undefined);
		await expect(lexer.locator('td.code [class^="code-"]').first()).toBeAttached();
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		await page.mouse.move(end.x + 120, end.y + end.height / 2, { steps: 5 });
		await page.mouse.up();
		const selected = await page.evaluate(() => window.getSelection()?.toString() ?? '');
		expect(selected).toContain('Words are split on white space.');
	} finally {
		await world.close();
	}
});
