import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// With white-space changes hidden, a part counts only its own: a hunk whose hidden
// white-space changes all belong to another section, folded here, says nothing of
// hiding them, while the section they belong to does, and counts them.
test('a hunk whose hidden white-space changes all belong to another section is drawn, and counts none', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		// tools/total.ts: lines 2 to 5 re-indented and line 20 given a CRLF ending, all
		// white space alone, in Indenting; line 6 really changed, in Rounding.
		const directory = await world.repository('reading');
		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1) ?? '';
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'rounding', title: 'Rounding', summary: 'Rounds the total.' },
				{ id: 'indenting', title: 'Indenting', summary: 'Indents with tabs.' }
			]
		});
		await world.agentCall('assign', {
			report,
			version: 1,
			items: [
				{ file: 'tools/total.ts', section: 'indenting' },
				{ file: 'tools/total.ts', lines: '-6,+6', section: 'rounding' }
			]
		});
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const partIn = (section: string) =>
			page
				.getByRole('region', { name: section, exact: true })
				.getByRole('article', { name: 'tools/total.ts' });
		const rounding = partIn('Rounding');
		const indenting = partIn('Indenting');
		const rowsOf = (part: typeof rounding, text: string) =>
			part.getByRole('row').filter({ hasText: text });
		// In Rounding, Indenting's re-indented lines are folded, and shown on request: its
		// removed lines before Rounding's own removed line, its added lines after it.
		await expect(rounding).toContainText('4 changed lines here are shown in Indenting');
		await expect(rowsOf(rounding, 'let sum = 0;')).toHaveCount(0);
		const showThem = rounding.getByRole('button', { name: 'Show them here', exact: true });
		await showThem.first().click();
		await expect(rounding.getByRole('button', { name: 'Hide them here' })).toHaveCount(1);
		await showThem.first().click();
		// Shown, each re-indented line is a removed and an added line, in both parts.
		await expect(rowsOf(rounding, 'let sum = 0;')).toHaveCount(2);
		await expect(rowsOf(indenting, 'let sum = 0;')).toHaveCount(2);

		await page.keyboard.press('w');
		await expect(
			page.getByRole('button', { name: 'View: filtered, white-space changes hidden' })
		).toBeVisible();

		// In Rounding, the hunk is drawn: its own change as it is, and nothing said of
		// hiding any. The other section's re-indented lines, shown, are drawn as they are,
		// each pair split between two folds by Rounding's own removed line.
		await expect(rowsOf(rounding, 'let sum = 0;')).toHaveCount(2);
		await expect(rowsOf(rounding, 'return Math.round(sum);')).toHaveCount(1);
		await expect(rowsOf(rounding, 'return sum;')).toHaveCount(1);
		await expect(rounding).not.toContainText('Only white space changed here');
		await expect(rounding).not.toContainText('here only change white space');
		await expect(rounding).not.toContainText('here only changes white space');

		// In Indenting, the same hunk is drawn too, with Rounding's change beside its own,
		// and the part counts its own ten; its other hunk, white space alone, is folded away.
		await expect(rowsOf(indenting, 'let sum = 0;')).toHaveCount(1);
		await expect(rowsOf(indenting, 'return Math.round(sum);')).toHaveCount(1);
		await expect(indenting).toContainText(
			'10 changes here only change white space, so they are drawn as unchanged lines.'
		);
		await expect(indenting).toContainText('Only white space changed here: 2 changes hidden');
	} finally {
		await world.close();
	}
});
