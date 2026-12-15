import { test } from '../support/journey.ts';

// J4 One file, several sections: the agent splits the shop's cart.ts between
// two sections, its use of discount() with the discounts and its new total()
// on its own, and has the checkout section refer to the line of total() that
// takes a code. The reviewer reads cart.ts in the first section with the other
// section's lines folded into a row that says where they are shown, opens them
// in place, muted, and follows them there, where the first section's lines are
// folded in turn but for the one beside the section's own, drawn muted with
// its section's name at its end. Under the checkout's
// summary, "See also" names the line, its file and the section it lives in,
// and following it puts the keyboard on that line in its home section.
// Keyboard only.
test.describe('J4 One file, several sections', () => {
	test('the reviewer reads a file split between sections and follows a cross-reference to its line', async ({
		journey
	}) => {
		const shop = await journey.repository('shop');
		const opened = await journey.command([], shop);
		const report = new URL(opened.address).pathname.split('/').at(-1) ?? '';
		const discounts = 'Discount codes take a rate off';
		const totals = 'A cart total takes a code';
		const checkout = 'The summary names the code';
		await journey.agentCalls([
			{
				tool: 'upsert_sections',
				args: {
					report,
					version: 1,
					sections: [
						{
							id: 'discounts',
							title: discounts,
							summary: '`discount()` takes a code’s rate off a sum, and `total()` calls it.'
						},
						{
							id: 'totals',
							title: totals,
							summary: '`total()` takes an optional code and sums the prices first.'
						},
						{
							id: 'checkout',
							title: checkout,
							summary: '`summary()` adds the code to the order’s line when one was used.',
							references: [{ file: 'src/cart.ts', lines: '+4' }]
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
						{ file: 'src/discount.ts', section: 'discounts' },
						{ file: 'src/cart.ts', lines: '+1,+6', section: 'discounts' },
						{ file: 'src/cart.ts', lines: '-3..-4,+4..+5', section: 'totals' },
						{ file: 'src/checkout.ts', section: 'checkout' }
					]
				}
			}
		]);
		await journey.open(opened.address);

		const region = (name: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('region', { name, exact: true });
		const toggleIn = (group: string, name: string): ReturnType<typeof journey.byRole> =>
			journey.within(region(group)).byRole('button', { name, exact: true });

		// Wait for the declarations to join the reading order before stepping through it.
		const declarations = region(`Declarations changed in ${discounts}`);
		await journey.expectVisible(declarations);
		// The discounts' summary and declarations, then cart.ts there: its own lines, with the
		// total's lines folded and a link to the section they are read in.
		await journey.press('n');
		await journey.expectFocused(region(`Agent summary: ${discounts}`));
		await journey.press('n');
		await journey.expectFocused(declarations);
		await journey.press('n');
		const first = toggleIn(discounts, 'src/cart.ts, part 1 of 2');
		await journey.expectFocused(first);
		const shownInTotals = journey
			.within(region(discounts))
			.byRole('link', { name: `Go to src/cart.ts in ${totals}`, exact: true });
		await journey.expectVisible(shownInTotals);
		await journey.expectText(
			journey.within(region(discounts)).byText('4 changed lines here are shown in'),
			`4 changed lines here are shown in ${totals}`
		);
		await journey.step('A file’s lines in one section, the others folded');

		// Shown here, the total's lines are drawn in place, muted, and can be folded again.
		const showThem = journey
			.within(region(discounts))
			.byRole('button', { name: 'Show them here', exact: true });
		await journey.activate(showThem);
		await journey.expectFocused(
			journey.within(region(discounts)).byRole('button', { name: 'Hide them here', exact: true })
		);
		await journey.step('The other section’s lines shown in place');

		// Followed, the same file in the other section, its other lines folded in
		// turn but for the one beside its own, which names its section at its end.
		await journey.activate(shownInTotals);
		await journey.expectFocused(toggleIn(totals, 'src/cart.ts, part 2 of 2'));
		const inDiscounts = journey
			.within(region(totals))
			.byRole('link', { name: `Go to src/cart.ts in ${discounts}`, exact: true });
		await journey.expectText(
			journey.within(region(totals)).byText('1 changed line here is shown in'),
			`1 changed line here is shown in ${discounts}`
		);
		await journey.expectVisible(journey.nth(inDiscounts, 1));
		await journey.step('The same file in the other section');

		// Under the checkout's summary, a cross-reference to the line of total()
		// that takes a code, in the section it lives in.
		const seeAlso = journey.within(region(checkout)).byRole('list', {
			name: 'See also',
			exact: true
		});
		const reference = journey
			.within(seeAlso)
			.byRole('link', { name: `Go to src/cart.ts, line 4, in ${totals}`, exact: true });
		await journey.expectText(reference, `src/cart.ts, line 4, in ${totals}`);
		await journey.tabTo(reference);
		await journey.step('A cross-reference under the summary');

		// Followed, the keyboard is on that line in its home section.
		await journey.activate(reference);
		await journey.expectFocused(
			journey.within(region(totals)).byRole('button', {
				name: 'Comment on, flag or ask about line 4, after',
				exact: true
			})
		);
		await journey.step('The line in its home section');
	});
});
