/**
 * A section's "See also" (DESIGN 4.3), in the journey browser: an entry for
 * the change to a file itself goes to the part that holds it, with the
 * keyboard on the part's toggle; in the changes since a version, an entry for an
 * added line unchanged since, in a part the view draws, goes to that line
 * with the keyboard on its number, and an entry for a part the view leaves
 * out says so, since what, and is no link.
 */
import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

async function ready(page: Page): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

test('goes from "See also" to the change to a file itself, and to an unchanged line in the changes since', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		// A file renamed and nothing else: a change to the file itself, with no lines.
		await repo.write('src/old.ts', 'export const old = 1;\n');
		await repo.git('add', 'src/old.ts');
		await repo.git('commit', '--quiet', '-m', 'An old file');
		await repo.git('mv', 'src/old.ts', 'src/renamed.ts');
		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1);
		const sort = async (version: number): Promise<void> => {
			await world.agentCall('upsert_sections', {
				report,
				version,
				sections: [
					{
						id: 'cart',
						title: 'Cart totals',
						summary: 'Adds up a cart.',
						references: [
							{ file: 'src/renamed.ts', lines: 'file' },
							{ file: 'src/discount.ts', lines: '+2' }
						]
					},
					{ id: 'rest', title: 'The rest' }
				]
			});
			await world.agentCall('assign', {
				report,
				version,
				items: [
					{ file: 'src/cart.ts', section: 'cart' },
					{ file: 'src/discount.ts', section: 'rest' },
					{ file: 'src/renamed.ts', section: 'rest' }
				]
			});
		};
		await sort(1);
		await page.goto(address);
		await ready(page);
		const couldNot = page.getByText(/^Those lines could not be shown/);

		// The change to the file itself: to its part, the keyboard on it.
		const renamed = page.getByRole('link', {
			name: 'Go to src/renamed.ts, renamed from src/old.ts, in The rest'
		});
		await renamed.focus();
		await page.keyboard.press('Enter');
		const renamedPart = page
			.getByRole('region', { name: 'The rest' })
			.getByRole('article', { name: 'src/renamed.ts' });
		await expect(renamedPart).toBeInViewport();
		const part = await renamedPart.getAttribute('id');
		await expect(page.locator(`#${part ?? ''}-toggle`)).toBeFocused();
		await expect(couldNot).toHaveCount(0);

		// Version 2 changes the cart and the first line of the discount, not its second.
		await repo.write(
			'src/cart.ts',
			'export function total(items: number[]): number {\n\treturn items.reduce((sum, item) => sum + item, 1);\n}\n'
		);
		await repo.write(
			'src/discount.ts',
			'export function discount(total: number): number {\n\treturn sum * 0.9;\n}\n'
		);
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await page.getByRole('button', { name: 'Update', exact: true }).click();
		await expect(page.getByRole('region', { name: /^Updated to version 2/ })).toBeVisible();
		await sort(2);
		await ready(page);
		await page.keyboard.press('C');
		await expect(page.getByRole('region', { name: 'Changes since version 1' })).toBeVisible();
		await ready(page);

		// The renamed file has not changed since: its entry says so, and is no link.
		await expect(renamed).toHaveCount(0);
		await expect(
			page.getByText(
				'src/renamed.ts, renamed from src/old.ts, in The rest: not among the changes since version 1'
			)
		).toBeVisible();

		// Line 2 of the discount has not changed since, but its part is drawn: to the line, the keyboard on it.
		const line = page.getByRole('link', {
			name: 'Go to src/discount.ts, line 2, in The rest'
		});
		await line.focus();
		await page.keyboard.press('Enter');
		const number = page
			.getByRole('region', { name: 'The rest' })
			.getByRole('article', { name: 'src/discount.ts' })
			.locator('button.pick-line[data-reading-line="new:2"]');
		await expect(number).toBeFocused();
		await expect(number).toBeInViewport();
		await expect(couldNot).toHaveCount(0);
	} finally {
		await world.close();
	}
});
