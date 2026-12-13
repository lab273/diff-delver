import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// Declarations changed on a narrow window, edge to edge as a file's lines
// are (DESIGN 8.7): its heading, drawn as a file's header is, runs from the
// same edge as the file headers below it, and its heading and its rows start
// at one small margin, where
// the file headers below it start their words, keep the same margin at the
// right, and nothing scrolls sideways, with line numbers shown and hidden, on
// a phone and on a window a little narrower than the one where the panel
// takes back the page's margin.

const CART = 'src/main/kotlin/shop/Cart.kt';

/** Where the panel's heading and rows start and end, beside where a file header's words start. */
interface Insets {
	readonly heading: number;
	readonly fileChevron: number;
	readonly headEdge: number;
	readonly fileEdge: number;
	readonly rowStart: number;
	readonly fileInset: number;
	readonly left: number;
	readonly right: number;
	readonly sideways: number;
}

async function insets(page: Page): Promise<Insets> {
	const panel = page.getByRole('region', { name: 'Declarations changed in Not sorted yet' });
	const header = page.getByRole('article', { name: CART }).locator('header').first();
	return {
		...(await panel.evaluate((section) => {
			const ground = section.querySelector('.panel')?.getBoundingClientRect();
			const rows = [...section.querySelectorAll('li.row')].map((row) =>
				row.getBoundingClientRect()
			);
			const chevron = section.querySelector('.file-head .chevron')?.getBoundingClientRect();
			const first = rows[0];
			return {
				heading: chevron?.left ?? Number.NaN,
				headEdge: section.querySelector('.file-head')?.getBoundingClientRect().left ?? Number.NaN,
				rowStart: first?.left ?? Number.NaN,
				left: (first?.left ?? Number.NaN) - (ground?.left ?? Number.NaN),
				right: Math.min(...rows.map((row) => (ground?.right ?? Number.NaN) - row.right))
			};
		})),
		...(await header.evaluate((element) => {
			const box = element.getBoundingClientRect();
			const chevron = element.querySelector('.chevron')?.getBoundingClientRect();
			return {
				fileChevron: chevron?.left ?? Number.NaN,
				fileEdge: box.left,
				fileInset: box.left + Number.parseFloat(getComputedStyle(element).paddingLeft)
			};
		})),
		sideways: await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		)
	};
}

async function showNumbers(page: Page, shown: 'Shown' | 'Hidden'): Promise<void> {
	await page.getByRole('button', { name: 'View', exact: true }).click();
	await page
		.getByRole('group', { name: 'Line numbers', exact: true })
		.getByRole('menuitemradio', { name: shown, exact: true })
		.click();
	await page.keyboard.press('Escape');
	await expect(page.locator(`html[data-line-numbers="${shown.toLowerCase()}"]`)).toHaveCount(1);
}

/** The panel's heading and rows start at the file header's inset, the same margin at the right. */
async function expectLinedUp(page: Page): Promise<void> {
	// The panel takes the layout a moment after the lines: each comparison waits for it.
	await expect
		.poll(async () => {
			const at = await insets(page);
			return [
				Math.round(Math.abs(at.headEdge - at.fileEdge)),
				Math.round(Math.abs(at.heading - at.fileChevron)),
				Math.round(Math.abs(at.rowStart - at.fileInset)),
				Math.round(Math.abs(at.right - at.left)),
				at.sideways
			];
		})
		.toEqual([0, 0, 0, 0, 0]);
}

for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 880, height: 900 }
]) {
	test.describe(`${String(viewport.width)} pixels wide`, () => {
		test.use({ viewport });

		test('the panel’s heading and rows start where a file header’s words do, the same margin at the right, with numbers shown and hidden', async ({
			page
		}) => {
			const world = await makeJourneyWorld();
			try {
				const shop = await world.repository('kotlin');
				await page.goto((await world.command([], shop)).address);
				await expect(page.locator('html[data-ready]')).toHaveCount(1);
				await showNumbers(page, 'Shown');
				await expectLinedUp(page);
				await showNumbers(page, 'Hidden');
				await expectLinedUp(page);
			} finally {
				await world.close();
			}
		});
	});
}
