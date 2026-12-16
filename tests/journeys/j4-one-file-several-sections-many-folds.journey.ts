import { test } from '../support/journey.ts';

// J4 One file, several sections, with many folds: the agent sorts one long
// file, src/orders.ts, into five sections. Its checks own lines in two places,
// validateOrder() and validateLine(); the other four own lines and whole hunks
// above, between and below them, some in the same hunks as the checks' own.
// Reading the checks, the reviewer sees each stretch that is not theirs as one
// row, which says how many lines it holds, how many are changed and where
// those are shown. One row opens to what it holds, unchanged lines and folds
// each as on its own, and a fold in it opens to the other section's lines,
// muted. A search whose match is on a folded line opens the row and the fold
// around it. Followed to another section, the same file is folded from there.
// Keyboard only.
test.describe('J4 One file, several sections', () => {
	test('the reviewer reads a section whose file holds many other sections’ lines, each stretch of them one row', async ({
		journey
	}) => {
		const orders = await journey.repository('orders');
		const opened = await journey.command([], orders);
		const report = new URL(opened.address).pathname.split('/').at(-1) ?? '';
		const checks = 'An order is checked before it is placed';
		const cents = 'Prices are kept in whole cents';
		const names = 'Order states have plainer names';
		const shipping = 'Shipping is free over 50.00';
		const logging = 'Placing and sending are logged';
		await journey.agentCalls([
			{
				tool: 'upsert_sections',
				args: {
					report,
					version: 1,
					sections: [
						{
							id: 'checks',
							title: checks,
							summary:
								'`validateOrder()` refuses an order with no address, and `validateLine()` a quantity under one or a price that is not whole cents.'
						},
						{
							id: 'cents',
							title: cents,
							summary: 'A line’s price is `cents` now, and the shipping charge is in cents too.'
						},
						{
							id: 'names',
							title: names,
							summary: 'An order’s states are `open`, `paid`, `shipped` and `cancelled`.'
						},
						{
							id: 'shipping',
							title: shipping,
							summary: '`shipping()` charges nothing on an order of `FREE_OVER` or more.'
						},
						{
							id: 'logging',
							title: logging,
							summary: '`place()` logs each order placed or refused, and `closeDay()` each sent.'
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
						{ file: 'src/orders.ts', lines: '+46,-99,+105,-102,+108', section: 'checks' },
						{
							file: 'src/orders.ts',
							lines: '-4,+4,-8,+8,-25,+25,-47,+51,-51,+55,-58,+62',
							section: 'cents'
						},
						{
							file: 'src/orders.ts',
							lines: '-19,+19,-85,+91,-88,+94,-90,+96,-93,+99',
							section: 'names'
						},
						{ file: 'src/orders.ts', lines: '+26..+28,-113,+119', section: 'shipping' },
						{ file: 'src/orders.ts', lines: '+78,+82,-151,+157..+160', section: 'logging' }
					]
				}
			}
		]);
		await journey.open(opened.address);

		const region = (name: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('region', { name, exact: true });
		const inChecks = journey.within(region(checks));
		const button = (name: string): ReturnType<typeof journey.byRole> =>
			inChecks.byRole('button', { name, exact: true });

		// The checks' summary, declarations and src/orders.ts: their own lines in two
		// places, and above, between and below them one row each of what is not theirs.
		await journey.press('n');
		await journey.expectFocused(region(`Agent summary: ${checks}`));
		const declarations = region(`Declarations changed in ${checks}`);
		await journey.expectVisible(declarations);
		await journey.press('n');
		await journey.expectFocused(declarations);
		await journey.press('n');
		await journey.expectFocused(button('src/orders.ts, part 1 of 5'));
		const above = button('Show them here: 46 lines above');
		const between = button('Show them here: 59 lines between');
		const below = button('Show them here: 53 lines below');
		await journey.expectText(
			inChecks.byText('46 lines here', { exact: false }),
			`46 lines here, 11 of them changed, shown in ${cents}, ${names}, ${shipping}`
		);
		const betweenRow = inChecks.byRole('row', { name: '59 lines here', exact: false });
		await journey.expectText(
			betweenRow,
			`59 lines here, 16 of them changed, shown in ${cents}, ${logging}, ${names}`
		);
		await journey.expectText(
			inChecks.byText('53 lines here', { exact: false }),
			`53 lines here, 7 of them changed, shown in ${shipping}, ${logging}`
		);
		await journey.expectVisible(between);
		await journey.expectVisible(below);
		await journey.expectHidden(button('Show them here'));
		await journey.step('One row above, between and below a section’s own lines');

		// Opened, the row between shows what it holds, each fold and each stretch
		// of unchanged lines as on its own.
		await journey.activate(between);
		const betweenOpen = button('Hide them here: 59 lines between');
		await journey.expectFocused(betweenOpen);
		await journey.expectState(betweenOpen, { expanded: true });
		await journey.expectState(above, { expanded: false });
		const inner = button('Show them here');
		await journey.expectVisible(journey.nth(inner, 3));
		await journey.expectText(
			journey.nth(inChecks.byText('changed lines here are shown in', { exact: false }), 2),
			`2 changed lines here are shown in ${logging}`
		);
		await journey.step('A row opened to the folds it holds');

		// The fold of the logging's hunk, opened: its lines, muted, in place.
		await journey.activate(journey.nth(inner, 2));
		await journey.expectFocused(button('Hide them here'));
		await journey.expectVisible(
			inChecks.byText('log.info(`Order ${order.id} placed`);', { exact: true })
		);
		await journey.step('A fold in the row opened, the other section’s lines muted');

		// Folded again, the row holds all it did. A search whose match is on a
		// folded line opens the row and the fold around it.
		await journey.tabBackTo(betweenOpen);
		await journey.press('Enter');
		await journey.expectFocused(between);
		await journey.expectHidden(button('Hide them here'));
		await journey.press('/');
		const searchBox = journey.byRole('searchbox', { name: 'Search the diff' });
		await journey.expectFocused(searchBox);
		await journey.type('is not paid');
		const search = journey.byRole('search', { name: 'Search the diff' });
		const found = journey.within(search).byRole('status');
		await journey.expectText(found, '2 matches in 1 file. Press Enter to go to the first.');
		await journey.press('Enter');
		await journey.expectText(found, '1 of 2 matches in 1 file');
		await journey.expectFocused(searchBox);
		await journey.expectState(betweenOpen, { expanded: true });
		await journey.expectVisible(button('Hide them here'));
		await journey.expectInView(inChecks.byText('is not paid', { exact: false }));
		await journey.step('A search match on a folded line, its row and fold opened');

		// The search closed, its row folds again. Followed from the row, the same
		// file in the cents' section, the checks' lines folded there in turn.
		await journey.press('Escape');
		await journey.expectHidden(search);
		await journey.expectState(between, { expanded: false });
		await journey.tabBackTo(
			journey
				.within(betweenRow)
				.byRole('link', { name: `Go to src/orders.ts in ${cents}`, exact: true })
		);
		await journey.press('Enter');
		const inCents = journey.within(region(cents));
		await journey.expectFocused(
			inCents.byRole('button', { name: 'src/orders.ts, part 2 of 5', exact: true })
		);
		await journey.expectText(
			inCents.byText('22 lines here', { exact: false }),
			`22 lines here, 4 of them changed, shown in ${shipping}, ${checks}`
		);
		await journey.step('The same file in another section, folded from there');
	});
});
