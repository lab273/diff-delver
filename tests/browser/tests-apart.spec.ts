import { expect, test } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('putting tests apart keeps the keyboard’s line, what is typed, the search and what is fetched', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const { address } = await world.command([], directory);
		const asked: string[] = [];
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (/^\/api\/diffs\/[^/]+(\/part)?$/.test(url.pathname)) {
				asked.push(
					`${url.pathname.endsWith('/part') ? 'part' : 'frame'} ${url.searchParams.get('view') ?? ''}`
				);
			}
		});
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const files = page.getByRole('article');
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);
		await expect(files.first()).toHaveAccessibleName(/snap$/);
		const line = page
			.getByRole('article', { name: 'src/discount.test.ts' })
			.getByRole('button', { name: /line 2/ });

		// On a line: the keyboard is on the same line after, and nothing is fetched again but the frame.
		await line.focus();
		asked.length = 0;
		await page.keyboard.press('T');
		await expect(files.first()).toHaveAccessibleName('src/cart.ts');
		await expect(line).toBeFocused();
		expect(asked).toEqual(['frame tests-separate']);

		// Lines being taken: it waits until they are let go.
		await page.keyboard.press('Shift+ArrowUp');
		await page.keyboard.press('T');
		await expect(
			page.getByText('Finish choosing lines to see tests with their section.')
		).toBeVisible();
		await expect(files.first()).toHaveAccessibleName('src/cart.ts');
		// Asked back while it waits: nothing is left to wait for, and nothing says so.
		await page.keyboard.press('T');
		await expect(page.getByText(/^Finish choosing lines/)).toHaveCount(0);
		await page.keyboard.press('T');
		await expect(page.getByText(/^Finish choosing lines/)).toBeVisible();
		await page.keyboard.press('Escape');
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await expect(files.first()).toHaveAccessibleName(/snap$/);

		// Words typed and not saved are in their box after.
		await line.focus();
		await page.keyboard.press('c');
		await page.keyboard.type('Why a tenth?');
		const words = page.getByRole('textbox', { name: /Comment/ });
		await expect(words).toHaveValue('Why a tenth?');
		const view = page.getByRole('button', { name: 'View', exact: true });
		await view.focus();
		await page.keyboard.press('T');
		await expect(files.first()).toHaveAccessibleName('src/cart.ts');
		await expect(words).toHaveValue('Why a tenth?');
		await expect(view).toBeFocused();

		// The search stays open, counted again.
		await page.keyboard.press('/');
		await page.keyboard.type('discount');
		const search = page.getByRole('search');
		await expect(search).toContainText('4 matches in 2 files.');
		await view.focus();
		await page.keyboard.press('T');
		await expect(files.first()).toHaveAccessibleName(/snap$/);
		await expect(search.getByRole('status')).toContainText('4 matches in 2 files.');

		// Opened again in the remembered view, its frame is asked for once.
		await page.keyboard.press('T');
		await expect(files.first()).toHaveAccessibleName('src/cart.ts');
		await page.goto(new URL('/', address).href);
		asked.length = 0;
		await page.getByRole('link', { name: 'Uncommitted changes' }).click();
		await expect(files.first()).toHaveAccessibleName('src/cart.ts');
		expect(asked.filter((a) => a.startsWith('frame'))).toEqual(['frame tests-separate']);
	} finally {
		await world.close();
	}
});

test('each tab shows tests its own way through an update, and a past review shows them either way', async ({
	page,
	context
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const files = page.getByRole('article');
		await expect(files.first()).toHaveAccessibleName(/snap$/);

		const other = await context.newPage();
		await other.goto(page.url());
		await expect(other.locator('html[data-ready]')).toHaveCount(1);
		const remembered = other.waitForResponse((r) => new URL(r.url()).pathname === '/api/settings');
		await other.keyboard.press('T');
		await expect(other.getByRole('article').first()).toHaveAccessibleName('src/cart.ts');
		await remembered;
		await other.close();

		// A review finished on version 1, then version 2, in the view this tab shows.
		await page
			.getByRole('button', { name: /line 2/ })
			.first()
			.focus();
		await page.keyboard.press('f');
		await page.getByRole('button', { name: 'Finish review' }).first().click();
		await page.getByRole('button', { name: 'Finish and copy' }).click();
		await expect(page.getByText(/Review 1/).first()).toBeVisible();
		await GitRepo.open(absolutePath(directory)).write('src/zoo.ts', 'export const zoo = 1;\n');
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await page.getByRole('button', { name: 'Update', exact: true }).click();
		await expect(page.getByRole('article', { name: 'src/zoo.ts' })).toBeVisible();
		await expect(files.first()).toHaveAccessibleName(/snap$/);

		await page.goto(`${new URL(page.url()).origin}${new URL(page.url()).pathname}?review=1`);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(files.first()).toHaveAccessibleName('src/cart.ts');
		await page.keyboard.press('T');
		await expect(files.first()).toHaveAccessibleName(/snap$/);
		await page.keyboard.press('T');
		await expect(files.first()).toHaveAccessibleName('src/cart.ts');
	} finally {
		await world.close();
	}
});

test('the keyboard, the search’s match and a question stay where they were, with tests put apart', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1) ?? '';
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'totals', title: 'Totals', summary: 'Adds up.' },
				{ id: 'smoke', title: 'Smoke', summary: 'Only a test.', look_for: 'It may hang.' }
			]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [
				{ file: 'src/cart.ts', section: 'totals' },
				{ file: 'src/rounding.rs', section: 'totals' },
				{ file: 'src/rounding.rs', lines: '-9,+9', role: 'test', section: 'totals' },
				{ file: 'src/cart.test.ts', section: 'totals' },
				{ file: 'test/smoke.test.ts', section: 'smoke' }
			]
		});
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const apart = page.getByRole('region', { name: 'Tests: Totals', exact: true });
		const said = page.locator('[aria-live=polite]');
		const toggle = async (): Promise<void> => {
			const was = await apart.count();
			await page.keyboard.press('T');
			await expect(apart).toHaveCount(1 - was);
		};
		/** Focuses one, puts tests apart and back, and finds the keyboard on each in turn. */
		const keeps = async (before: string, after: string): Promise<void> => {
			await page.locator(before).focus();
			await toggle();
			await expect(page.locator(after)).toBeFocused();
			await toggle();
			await expect(page.locator(before)).toBeFocused();
		};
		await keeps('#group-section\\:smoke-summary', '#group-tests\\:smoke-summary');
		await keeps('#group-section\\:smoke-look-for', '#group-tests\\:smoke-look-for');
		await keeps('[aria-label="Files in Smoke"]', '[aria-label="Files in Tests: Smoke"]');
		await keeps('[aria-label="All reviewed: Smoke"]', '[aria-label="All reviewed: Tests: Smoke"]');
		await keeps(
			'[aria-label="Reviewed: src/cart.test.ts"]',
			'[aria-label="Reviewed: src/cart.test.ts"]'
		);
		const box = page.locator('[aria-label^="Reviewed: src/rounding.rs"]');
		await box.focus();
		await toggle();
		await expect(box.first()).toBeFocused();
		await expect(said.filter({ hasText: 'Tests are shown apart' })).toHaveCount(1);
		await toggle();
		await expect(said.filter({ hasText: 'Tests are shown with their section.' })).toHaveCount(1);

		// The match the person is on is the same one, in the part that holds it now.
		await page.keyboard.press('/');
		await page.keyboard.type('round');
		await expect(page.locator('#search-status')).toContainText('Press Enter to go to the');
		for (let n = 0; n < 4; n += 1) {
			const before = await page.locator('#search-status').textContent();
			await page.keyboard.press('Enter');
			await expect(page.locator('#search-status')).not.toHaveText(before ?? '');
		}
		const mark = page.locator('mark.match.current');
		const row = await page.locator('tr', { has: mark }).textContent();
		await page.locator('#view-menu').focus();
		await toggle();
		await expect(mark).toHaveCount(1);
		expect(await page.locator('tr', { has: mark }).textContent()).toBe(row);
		await expect(page.locator('#search-status')).toContainText(/^[0-9]+ of /);
		await page.locator('#search-input').focus();
		await page.keyboard.press('Escape');

		// A section whose code is all reviewed and hidden: a question about it from its tests is seen.
		for (const name of ['src/cart.ts', 'src/rounding.rs in Totals']) {
			await page.getByRole('checkbox', { name: `Reviewed: ${name}`, exact: true }).click();
		}
		await page.keyboard.press('u');
		// Its summary is unread and its tests wait, so its head is there to read.
		const head = page.getByRole('region', { name: 'Agent summary: Totals' });
		await expect(head).toBeVisible();
		await page.getByRole('link', { name: 'Totals', exact: true }).first().focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('heading', { name: 'Totals', exact: true })).toBeFocused();
		await page.keyboard.press('n');
		await expect(head).toHaveCount(0);
		await apart
			.getByRole('button', { name: /line 2/ })
			.first()
			.focus();
		await page.keyboard.press('q');
		await page.getByRole('radio', { name: /The section/ }).check();
		await page.getByRole('button', { name: 'Explain this' }).click();
		const question = page.locator('[data-agent-request]');
		await expect(question).toBeFocused();
		await expect(page.getByRole('region', { name: 'Totals', exact: true })).toBeVisible();
	} finally {
		await world.close();
	}
});

test('putting tests back with the pointer, in among them, keeps the test the reader was on in view', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1) ?? '';
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'totals', title: 'Totals', summary: 'Adds up.' },
				{ id: 'smoke', title: 'Smoke', summary: 'Only a test.' }
			]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [
				{ file: 'src/cart.ts', section: 'totals' },
				{ file: 'src/discount.ts', section: 'totals' },
				{ file: 'src/rounding.rs', section: 'totals' },
				{ file: 'src/cart.test.ts', section: 'totals' },
				{ file: 'src/discount.test.ts', section: 'totals' },
				{ file: 'test/smoke.test.ts', section: 'smoke' }
			]
		});
		// Short enough that the tests alone fill the screen.
		await page.setViewportSize({ width: 1280, height: 420 });
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);
		const apart = page.getByRole('region', { name: 'Tests: Totals', exact: true });
		await page.keyboard.press('T');
		await expect(apart).toHaveCount(1);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);

		// The pointer's wheel takes the reader into the tests, the test file at the top, just under
		// the bar, the files above it off the screen.
		const test = page.getByRole('article', { name: 'src/discount.test.ts' });
		const topOf = async (): Promise<number> => {
			const box = await test.boundingBox();
			if (box === null) throw new Error('The test file is not drawn.');
			return box.y;
		};
		const underBar = async (): Promise<number> =>
			(await page.locator('header.delve').evaluate((bar) => bar.getBoundingClientRect().bottom)) +
			8;
		for (let n = 0; n < 20; n += 1) {
			const by = (await topOf()) - (await underBar());
			if (Math.abs(by) < 4) break;
			await page.mouse.move(600, 300);
			await page.mouse.wheel(0, by);
			// Wheel input is asynchronous. Let the browser apply it before measuring again.
			await page.evaluate(
				() =>
					new Promise<void>((resolve) =>
						requestAnimationFrame(() =>
							requestAnimationFrame(() => {
								resolve();
							})
						)
					)
			);
		}
		const before = await topOf();
		expect(Math.abs(before - (await underBar()))).toBeLessThan(4);

		await page.getByRole('button', { name: 'View', exact: true }).click();
		await page.getByRole('menuitemradio', { name: 'Tests with their section' }).click();
		await expect(apart).toHaveCount(0);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);
		// Where it was on the screen, not only somewhere in view.
		await expect.poll(topOf).toBeCloseTo(before, 0);
	} finally {
		await world.close();
	}
});
