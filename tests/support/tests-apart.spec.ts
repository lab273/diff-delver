import { expect, test } from '@playwright/test';
import { absolutePath, GitRepo } from './git-repo.ts';
import { makeJourneyWorld } from './journey-world.ts';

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
		await expect(search).toContainText('matches in 2 files');
		const counted = await search.getByRole('status').textContent();
		await view.focus();
		await page.keyboard.press('T');
		await expect(files.first()).toHaveAccessibleName(/snap$/);
		await expect(search.getByRole('status')).toHaveText(counted ?? '');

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
