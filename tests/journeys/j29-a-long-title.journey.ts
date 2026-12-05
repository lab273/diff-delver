import { expect, test } from '../support/journey.ts';

// J29 A long title: a Delve whose title is long, cut short in the full bar,
// which keeps its tools; the bar draws in to one line as the reader scrolls
// down or moves to the next file, and opens out as they scroll up or open the
// panel of other Delves.
test.describe('J29 A long title', () => {
	test('the reviewer reads a Delve with a long title as the bar draws in and opens out', async ({
		journey
	}) => {
		const reading = await journey.repository('reading');
		// A Delve with a long title: in the full bar the title has a line of its own and
		// is cut short after two, and the tools keep their place.
		await journey.commitAll(
			reading,
			'Read every price list in one pass, keep the words of each line as they were written, and say which of them changed since the shop last looked at its prices'
		);
		await journey.open((await journey.command(['choose'], reading)).address);
		await journey.activate(journey.byRole('checkbox', { name: /^Read every price list/ }), 'Space');
		await journey.activate(journey.byRole('button', { name: 'Review this commit' }));
		const title = journey.byRole('heading', {
			level: 1,
			name: /^Commit [0-9a-f]{7}: “Read every price list/
		});
		// Full, the title has a line of its own under the name; drawn in, it is on the bar's one line.
		const drawnIn = async (): Promise<void> => {
			await expect.poll(() => journey.verticalPosition(title)).toBeLessThan(fullTop);
		};
		const full = async (): Promise<void> => {
			await expect.poll(() => journey.verticalPosition(title)).toBe(fullTop);
		};
		const tools = journey.byRole('group', { name: 'Tools' });
		await journey.expectVisible(title);
		const fullTop = await journey.verticalPosition(title);
		expect(fullTop).toBeGreaterThan(
			await journey.verticalPosition(journey.byRole('link', { name: 'diff delver' }))
		);
		await journey.expectUncovered(tools);
		await journey.step('A long title in the full bar');

		// Scrolling down draws the bar in to one line, which leaves the code more room.
		await journey.scroll('PageDown');
		await journey.scroll('PageDown');
		await drawnIn();
		await journey.expectUncovered(tools);
		await journey.step('The bar drawn in while reading');

		// The panel of other Delves opens it out again, without moving the code, and once
		// the panel is put away it stays full until the reader scrolls down.
		const row = journey.nth(journey.byRole('row'), 12);
		const before = await journey.verticalPosition(row);
		await journey.press('d');
		await full();
		expect(await journey.verticalPosition(row)).toBe(before);
		await journey.step('The bar full while the panel is open');
		await journey.press('Escape');
		await journey.expectHidden(journey.byRole('dialog', { name: 'Open another Delve' }));
		await full();
		expect(await journey.verticalPosition(row)).toBe(before);

		// Scrolling up opens it out; moving on to the next file, down the page, draws it in.
		await journey.scroll('PageDown');
		await drawnIn();
		await journey.scroll('PageUp');
		await full();
		await journey.step('The bar full again after scrolling up');
		await journey.press('j');
		await journey.press('j');
		await drawnIn();
		await journey.step('The bar drawn in by moving to the next file');
	});
});
