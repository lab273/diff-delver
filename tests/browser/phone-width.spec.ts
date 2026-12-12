/**
 * A narrow window gives the code most of its width (DESIGN 8.2): each file
 * runs the window's full width, edge to edge, its gutter is narrow, and a line new since the
 * last version, or put back as before, is marked on its marker, or on its
 * number once numbers are shown, in the colour for attention and in its
 * button's name, instead of in a column of its own, which a wide window still
 * draws.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

const numbered = (count: number, change: (i: number) => string | undefined = () => undefined) =>
	`${Array.from({ length: count }, (_, i) => change(i + 1) ?? `line ${String(i + 1)}`).join('\n')}\n`;

async function ready(page: Page): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

/**
 * A Delve of src/long.ts at version 2: line 25 changed since version 1, and
 * line 2 put back as it was before these changes.
 */
async function openUpdated(page: Page, world: JourneyWorld): Promise<Locator> {
	const directory = await world.repository('tested');
	const repo = GitRepo.open(absolutePath(directory));
	await repo.write('src/long.ts', numbered(30));
	await repo.commit('A long file');
	await repo.write(
		'src/long.ts',
		numbered(30, (i) => (i === 2 ? 'mine 2' : i === 20 ? 'mine 20' : undefined))
	);
	await page.goto((await world.command([], directory)).address);
	await ready(page);
	await repo.write(
		'src/long.ts',
		numbered(30, (i) => (i === 20 ? 'mine 20' : i === 25 ? 'mine 25' : undefined))
	);
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await page.getByRole('button', { name: 'Update', exact: true }).click();
	await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
	await ready(page);
	return page.getByRole('article', { name: 'src/long.ts' });
}

/** The button of a line's number, whose name ends with what is said of the line. */
const lineButton = (part: Locator, line: number, side: string, ends: string) =>
	part.getByRole('button', {
		name: `Comment on, flag or ask about line ${String(line)}, ${side}${ends}`,
		exact: true
	});

/** The marker cell on the button's row, which takes its number's place while numbers are hidden. */
const markerOf = (button: Locator) =>
	button.locator('xpath=ancestor::td[1]/following-sibling::td[contains(@class, "marker")][1]');

const background = (locator: Locator) =>
	locator.evaluate((element) => getComputedStyle(element).backgroundColor);

/** A colour of the design scale, as the page draws it. */
const colourOf = (page: Page, token: string) =>
	page.evaluate((name) => {
		const probe = document.createElement('div');
		probe.style.backgroundColor = `var(${name})`;
		document.body.append(probe);
		const colour = getComputedStyle(probe).backgroundColor;
		probe.remove();
		return colour;
	}, token);

test.describe('on a phone', () => {
	test.use({ hasTouch: true, viewport: { width: 390, height: 700 } });

	test('marks a new line on its marker, with no column for it, and gives the code most of the width', async ({
		page
	}) => {
		const world = await makeJourneyWorld();
		try {
			const part = await openUpdated(page, world);
			const fresh = lineButton(part, 25, 'after', ', new since version 1');
			await expect(fresh).toBeVisible();
			await expect(lineButton(part, 24, 'after', '')).toBeVisible();
			// No column is drawn for it: its cells take no width.
			for (const badge of await part.locator('td.badge').all())
				expect((await badge.boundingBox())?.width ?? 0).toBe(0);
			// Its marker, where its number would be, is in the colour for attention; the line above
			// it is not.
			const attention = await colourOf(page, '--color-attention-background');
			expect(await background(markerOf(fresh))).toBe(attention);
			expect(await background(markerOf(lineButton(part, 24, 'after', '')))).not.toBe(attention);

			// The file runs the window's full width, and its code keeps most of it.
			const card = await part.boundingBox();
			expect(card?.x).toBe(0);
			expect(card?.width).toBe(390);
			// Nothing reaches past the window, so the page never scrolls sideways.
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
			const code = await part.locator('td.code').first().boundingBox();
			expect(code?.width ?? 0).toBeGreaterThan(390 * 0.85);

			// A line put back as before, in the changes since, is marked on its marker too.
			await page.keyboard.press('C');
			const putBack = lineButton(
				part,
				2,
				'now',
				', as before: put back as it was before these changes'
			);
			await expect(putBack).toBeVisible();
			const subtle = await colourOf(page, '--color-subtle');
			expect(await background(markerOf(putBack))).toBe(subtle);

			// With numbers shown, the number says it instead.
			await page.getByRole('button', { name: 'View', exact: true }).tap();
			await page
				.getByRole('group', { name: 'Line numbers', exact: true })
				.getByRole('menuitemradio', { name: 'Shown', exact: true })
				.tap();
			await page.keyboard.press('Escape');
			await expect.poll(() => background(putBack.locator('xpath=ancestor::td[1]'))).toBe(subtle);
			await page.keyboard.press('C');
			await expect(fresh).toBeVisible();
			expect(await background(fresh.locator('xpath=ancestor::td[1]'))).toBe(attention);
			expect(await background(markerOf(fresh))).not.toBe(attention);
		} finally {
			await world.close();
		}
	});
});

test('a wide window draws the column that says a line is new', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 800 });
	const world = await makeJourneyWorld();
	try {
		const part = await openUpdated(page, world);
		await expect(lineButton(part, 25, 'after', ', new since version 1')).toBeVisible();
		const badges = part.locator('td.badge').filter({ hasText: 'new' });
		await expect(badges.first()).toBeVisible();
		expect((await badges.first().boundingBox())?.width ?? 0).toBeGreaterThan(30);
	} finally {
		await world.close();
	}
});
