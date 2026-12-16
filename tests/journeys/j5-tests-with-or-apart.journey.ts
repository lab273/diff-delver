import { expect, test } from '../support/journey.ts';

// J5 Tests with or apart: before an agent has sorted a diff, tests put apart
// come last under "Not sorted yet". The agent then puts the tests with the
// sections they cover, one section holding nothing else. Tests are put apart
// from the View menu and by `T`, and back, with the ticks, the reader's place
// and the keyboard's kept; read on with `n` and `r` into the tests, each
// section's summary read once, where it is shown; and the choice is remembered.
// Keyboard only.
test.describe('J5 Tests with or apart', () => {
	test('switches tests between their sections and a group of their own, keeping ticks', async ({
		journey
	}) => {
		const repo = await journey.repository('tested');
		const opened = await journey.command([], repo);
		const report = new URL(opened.address).pathname.split('/').at(-1) ?? '';
		await journey.open(opened.address);

		const groups = journey.byRole('navigation', { name: 'Sections' });
		const region = (name: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('region', { name, exact: true });
		const toggleIn = (group: string, name: string): ReturnType<typeof journey.byRole> =>
			journey.within(region(group)).byRole('button', { name, exact: true });
		const tick = (name: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('checkbox', { name, exact: true });
		const view = journey.byRole('button', { name: 'View', exact: true });
		const choice = (name: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('menuitemradio', { name, exact: true });

		// Nothing is sorted: tests put apart come last, after the code and the file
		// with both. The keyboard stays on the file it was on.
		const unsorted = 'Not sorted yet';
		const articles = journey.within(region(unsorted)).byRole('article');
		await journey.expectText(journey.nth(articles, 1), /cart\.test\.ts\.snap/);
		await journey.press('j');
		await journey.press('j');
		const cartTest = toggleIn(unsorted, 'src/cart.test.ts');
		await journey.expectFocused(cartTest);
		await journey.press('T');
		await journey.expectText(journey.nth(articles, 1), /src\/cart\.ts/);
		await journey.expectText(journey.nth(articles, 7), /test\/smoke\.test\.ts/);
		await journey.expectFocused(cartTest);
		await journey.step('Tests last in what is not sorted');
		await journey.press('T');
		await journey.expectText(journey.nth(articles, 1), /cart\.test\.ts\.snap/);

		await journey.agentCalls([
			{
				tool: 'upsert_sections',
				args: {
					report,
					version: 1,
					sections: [
						{
							id: 'totals',
							title: 'A cart adds up its items',
							summary: '`total()` sums the items, and `round()` rounds up to five cents.',
							look_for:
								'`round()` adds 4 before it divides, so the sum can overflow near the top of `u32`.'
						},
						{
							id: 'discounts',
							title: 'Discounts take a tenth off',
							summary: '`discount()` takes a tenth off a sum.'
						},
						{
							id: 'smoke',
							title: 'A smoke test starts the shop',
							summary: 'A new test starts the shop and stops it.'
						}
					]
				}
			},
			{
				tool: 'assign',
				args: {
					report,
					version: 1,
					items: [
						{ file: 'src/cart.ts', section: 'totals' },
						{ file: 'src/rounding.rs', section: 'totals' },
						{ file: 'src/rounding.rs', lines: '-9,+9', role: 'test', section: 'totals' },
						{ file: 'src/cart.test.ts', section: 'totals' },
						{ file: 'src/__snapshots__/cart.test.ts.snap', section: 'totals' },
						{ file: 'src/discount.ts', section: 'discounts' },
						{ file: 'src/discount.test.ts', section: 'discounts' },
						{ file: 'test/smoke.test.ts', section: 'smoke' }
					]
				}
			}
		]);
		await journey.returnToPage();
		const totals = 'A cart adds up its items';
		const discounts = 'Discounts take a tenth off';
		const smoke = 'A smoke test starts the shop';
		await journey.expectVisible(region(totals));

		// With their section, each test says it is one; a snapshot too, and ticked.
		await journey.expectVisible(
			journey.byText('Left to read: 20 changes, 3 summaries, 2 lists of declarations', {
				exact: true
			})
		);
		await journey.activate(tick('Reviewed: src/__snapshots__/cart.test.ts.snap'), 'Space');
		await journey.expectState(tick('Reviewed: src/__snapshots__/cart.test.ts.snap'), {
			checked: true
		});
		await journey.activate(tick('Reviewed: src/cart.ts'), 'Space');
		await journey.expectState(tick('Reviewed: src/cart.ts'), { checked: true });
		await journey.activate(toggleIn(totals, 'src/rounding.rs'));
		await journey.expectState(toggleIn(totals, 'src/rounding.rs'), { expanded: false });
		await journey.activate(toggleIn(totals, 'src/rounding.rs'));
		// Jump from the outline to frame the tests from the first one. Tabbing
		// through collapsing files alone can leave the bar full or compact.
		const snapshot = 'src/__snapshots__/cart.test.ts.snap';
		await journey.tabBackTo(
			journey.within(groups).byRole('link', { name: `${snapshot}, reviewed`, exact: true })
		);
		await journey.press('Enter');
		await journey.expectFocused(toggleIn(totals, snapshot));
		await journey.expectInView(toggleIn(totals, 'src/cart.test.ts'));
		await journey.step('Tests with their section');

		// Apart, from the menu: ticks kept, and the tests of each section after the
		// sections, under one heading in the outline. The section with nothing but a
		// test is there alone, with its summary. The menu is reached back up the page, so the
		// reader stays where they were.
		await journey.tabBackTo(view);
		await journey.pickInMenu(view, choice('Tests apart'));
		await journey.press('Escape');
		const totalsTests = `Tests: ${totals}`;
		const smokeTests = `Tests: ${smoke}`;
		await journey.expectVisible(region(totalsTests));
		await journey.expectHidden(region(smoke));
		await journey.expectFocused(view);
		await journey.expectState(tick('Reviewed: src/__snapshots__/cart.test.ts.snap'), {
			checked: true
		});
		await journey.expectState(tick('Reviewed: src/cart.ts'), { checked: true });
		const testsList = journey.within(groups).byRole('list', { name: 'Tests', exact: true });
		await journey.expectVisible(
			journey.within(testsList).byRole('link', { name: smokeTests, exact: true })
		);
		await journey.expectHidden(journey.within(groups).byRole('link', { name: smoke, exact: true }));
		await journey.expectVisible(region(`Agent summary: ${smokeTests}`));
		await journey.expectHidden(region(`Agent summary: ${totalsTests}`));
		await journey.expectVisible(
			journey.byText('Left to read: 16 changes, 3 summaries, 3 lists of declarations', {
				exact: true
			})
		);
		// The keyboard has gone back up out of the diff, so the outline marks what is on the
		// screen, the code of A cart adds up its items, not where its tests went.
		await journey.expectState(
			journey.within(groups).byRole('button', { name: `Files in ${totals}`, exact: true }),
			{ expanded: true }
		);
		await journey.expectState(
			journey.within(groups).byRole('button', { name: `Files in ${totalsTests}`, exact: true }),
			{ expanded: false }
		);
		await journey.step('Tests apart');

		// Lines of the file with both say where its others are, and lead there.
		await journey.activate(
			journey
				.within(region(totals))
				.byRole('link', { name: `Go to src/rounding.rs in ${totalsTests}`, exact: true })
		);
		await journey.expectFocused(toggleIn(totalsTests, 'src/rounding.rs, part 2 of 2'));
		await journey.expectVisible(
			journey
				.within(region(totalsTests))
				.byRole('link', { name: `Go to src/rounding.rs in ${totals}`, exact: true })
		);
		await journey.step('Test lines lead back to the code');

		// Its section is a press away.
		const goToCode = journey.byRole('link', { name: `Go to its code: ${totals}`, exact: true });
		await journey.tabBackTo(goToCode);
		await journey.press('Enter');
		await journey.expectFocused(journey.byRole('heading', { name: totals, exact: true }));

		// Read on: the section, its declarations, then the next, then the tests, with a
		// summary read where it is shown and never where it is not.
		await journey.press('n');
		await journey.expectFocused(region(`Declarations changed in ${totals}`));
		await journey.press('n');
		const code = toggleIn(totals, 'src/rounding.rs, part 1 of 2');
		await journey.expectFocused(code);
		await journey.expectVisible(
			journey.byText('Left to read: 16 changes, 2 summaries, 2 lists of declarations', {
				exact: true
			})
		);
		await journey.press('r');
		await journey.expectFocused(region(`Agent summary: ${discounts}`));
		await journey.press('r');
		await journey.expectFocused(region(`Declarations changed in ${discounts}`));
		await journey.press('r');
		await journey.expectFocused(toggleIn(discounts, 'src/discount.ts'));
		await journey.press('r');
		await journey.expectFocused(region(`Declarations changed in ${totalsTests}`));
		await journey.press('r');
		await journey.expectFocused(toggleIn(totalsTests, 'src/cart.test.ts'));
		await journey.expectVisible(
			journey.byText('Left to read: 11 changes, 1 summary', { exact: true })
		);

		// Back with their section, on the file the reader was on, with T once.
		await journey.press('T');
		await journey.expectVisible(region(smoke));
		await journey.expectFocused(toggleIn(totals, 'src/cart.test.ts'));
		await journey.expectInView(toggleIn(totals, 'src/cart.test.ts'));
		await journey.expectState(tick('Reviewed: src/discount.ts'), { checked: true });
		await journey.expectState(tick('Reviewed: src/cart.ts'), { checked: true });

		// And apart again, remembered for the next time.
		await journey.press('T');
		await journey.expectFocused(toggleIn(totalsTests, 'src/cart.test.ts'));
		// With only what is left shown, its code is hidden: the way to it shows everything.
		await journey.press('u');
		await journey.expectHidden(region(totals));
		await journey.tabBackTo(goToCode);
		await journey.press('Enter');
		await journey.expectFocused(journey.byRole('heading', { name: totals, exact: true }));
		await journey.expectVisible(journey.byText('Showing everything.', { exact: true }));
		await journey.activate(toggleIn(totalsTests, 'src/cart.test.ts'));
		await journey.activate(toggleIn(totalsTests, 'src/cart.test.ts'));
		await journey.press('r');
		await journey.expectFocused(toggleIn(totalsTests, 'src/rounding.rs, part 2 of 2'));
		await journey.press('r');
		await journey.expectFocused(toggleIn(`Tests: ${discounts}`, 'src/discount.test.ts'));
		await journey.press('r');
		await journey.expectFocused(region(`Agent summary: ${smokeTests}`));
		await journey.step('The summary of a section that is all tests');
		await journey.open(await journey.address());
		await journey.expectVisible(region(smokeTests));
		await journey.expectHidden(region(smoke));
		await journey.expectState(tick('Reviewed: src/discount.test.ts'), { checked: true });
		expect(await journey.textOf(journey.byRole('heading', { name: smokeTests }))).toBe(smokeTests);

		// By file, switching changes only where each file says its changes are.
		await journey.pickInMenu(view, choice('By file'));
		await journey.expectVisible(
			journey.byRole('link', { name: `Go to src/cart.test.ts in ${totalsTests}`, exact: true })
		);
		await journey.press('T');
		await journey.expectVisible(
			journey.byRole('link', { name: `Go to src/cart.test.ts in ${totals}`, exact: true })
		);
		await journey.step('By file, with their section');
	});
});
