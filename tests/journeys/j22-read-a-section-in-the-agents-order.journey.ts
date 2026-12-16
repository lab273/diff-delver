import { test } from '../support/journey.ts';

// J22 Read a section in the agent's order: the agent sorts the shop and gives
// its discounts section a reading order, discount() before the cart total that
// calls it, with cart.ts split over two steps and a note on the steps that need
// one. The reviewer reads the steps in that order, each a part of its own with
// the agent's note above its lines and the file's other lines in the section
// folded with a link to their step, ticks each step and moves on with `r`,
// and finds the lines no step names after the steps. The agent's summaries
// are read too: `n` goes to a section's summary before its first step, and
// ticking a section's last part with `r` goes to the next section's summary
// before its files. Following a section's link in the outline and pressing n
// goes on from its summary; a summary the agent rewrites is unread again.
// One section says what to look for, set apart from its summary and read with
// it, and unread again when the agent changes it; the other says nothing. One
// with no summary is read by what to look for alone, and its heading takes the
// keyboard when the agent removes that.
// Keyboard only.
test.describe("J22 Read a section in the agent's order", () => {
	test('the reviewer reads and ticks a section step by step, in the order the agent gave', async ({
		journey
	}) => {
		const shop = await journey.repository('shop');
		const opened = await journey.command([], shop);
		const report = new URL(opened.address).pathname.split('/').at(-1) ?? '';
		await journey.agentCalls([
			{
				tool: 'upsert_sections',
				args: {
					report,
					version: 1,
					sections: [
						{
							id: 'discounts',
							title: 'A cart total can take a discount',
							summary: 'discount() applies a code’s rate, and total() takes a code.',
							look_for:
								'`total()` sums before it discounts, so the rate applies once to the whole cart (`src/cart.ts +6`).'
						},
						{
							id: 'checkout',
							title: 'Checkout asks for a code',
							summary: 'checkout() asks for a discount code and passes it on.'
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
						{ file: 'src/cart.ts', section: 'discounts' },
						{ file: 'src/checkout.ts', section: 'checkout' }
					]
				}
			},
			{
				tool: 'set_reading_order',
				args: {
					report,
					version: 1,
					section: 'discounts',
					steps: [
						{
							file: 'src/discount.ts',
							lines: '+3..+5',
							note: '`discount()` applies a code’s rate. `total()` below calls it.'
						},
						{
							file: 'src/cart.ts',
							lines: '-3..-4,+4..+6',
							note: 'total() takes a code now and passes the sum through discount().'
						},
						{ file: 'src/cart.ts' }
					]
				}
			}
		]);
		await journey.open(opened.address);

		const toggle = (name: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('button', { name, exact: true });
		const tick = (name: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('checkbox', { name, exact: true });
		const first = toggle('src/discount.ts, part 1 of 2, step 1 of 3');
		const second = toggle('src/cart.ts, part 1 of 2, step 2 of 3');
		const third = toggle('src/cart.ts, part 2 of 2, step 3 of 3');
		const after = toggle('src/discount.ts, part 2 of 2, after the steps');

		// The section opens on its first step, with the agent's note above its lines.
		await journey.expectVisible(
			journey.byText('discount() applies a code’s rate. total() below calls it.', { exact: true })
		);
		// The section's summary is the first thing to read, then its first step.
		await journey.expectVisible(
			journey.byText('Left to read: 14 changes, 2 summaries, 2 lists of declarations', {
				exact: true
			})
		);

		// Following a section's link in the outline puts the reader on its summary:
		// Even with a single file, n visits declarations before the file itself.
		const groups = journey.byRole('navigation', { name: 'Sections' });
		await journey.activate(
			journey.within(groups).byRole('link', { name: 'Checkout asks for a code', exact: true })
		);
		await journey.press('n');
		const checkoutPanel = journey.byRole('region', {
			name: 'Declarations changed in Checkout asks for a code'
		});
		await journey.expectFocused(checkoutPanel);
		await journey.expectCollapse(
			journey.within(checkoutPanel).byRole('button', { name: /^Declarations changed,/ }),
			'reduce',
			() => journey.press('n')
		);
		await journey.expectFocused(toggle('src/checkout.ts'));
		await journey.expectVisible(
			journey.byText('Left to read: 14 changes, 1 summary, 1 list of declarations', { exact: true })
		);
		// A summary the agent rewrites is unread again.
		await journey.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{
					id: 'checkout',
					summary: 'checkout() asks for a discount code, trims it and passes it on.'
				}
			]
		});
		await journey.returnToPage();
		await journey.expectVisible(
			journey.byText('Left to read: 14 changes, 2 summaries, 1 list of declarations', {
				exact: true
			})
		);

		await journey.press('n');
		await journey.expectFocused(
			journey.byRole('region', { name: 'Agent summary: A cart total can take a discount' })
		);
		// Then the declarations it changes, in the order its steps read them, before its first step.
		await journey.press('n');
		await journey.expectFocused(
			journey.byRole('region', {
				name: 'Declarations changed in A cart total can take a discount'
			})
		);
		await journey.press('n');
		await journey.expectFocused(first);
		await journey.expectVisible(
			journey.byText('Left to read: 14 changes, 1 summary', { exact: true })
		);
		await journey.step("The first step, with the agent's note");

		// What to look for is apart from the summary, under it, on the one section
		// that has it. Changed by the agent, the section is unread again.
		const lookFor = journey.byRole('region', {
			name: 'Agent: what to look for in A cart total can take a discount',
			exact: true
		});
		await journey.expectVisible(
			journey.within(lookFor).byText('sums before it discounts', { exact: false })
		);
		await journey.expectVisible(
			journey.within(lookFor).byText('What to look for', { exact: true })
		);
		await journey.expectHidden(
			journey.byRole('region', {
				name: 'Agent: what to look for in Checkout asks for a code',
				exact: true
			})
		);
		await journey.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{
					id: 'discounts',
					look_for:
						'`total()` sums before it discounts, so the rate applies once to the whole cart (`src/cart.ts +6`). A rate per line would round each one.'
				}
			]
		});
		await journey.returnToPage();
		await journey.expectVisible(
			journey.within(lookFor).byText('A rate per line would round each one.', { exact: false })
		);
		await journey.expectVisible(
			journey.byText('Left to read: 14 changes, 2 summaries', { exact: true })
		);
		// Read again from the section's head, and on to its first step.
		await journey.activate(
			journey
				.within(groups)
				.byRole('link', { name: 'A cart total can take a discount', exact: true })
		);
		await journey.step('What to look for in a section, changed by the agent');
		await journey.press('n');
		await journey.expectFocused(first);
		await journey.expectVisible(
			journey.byText('Left to read: 14 changes, 1 summary', { exact: true })
		);

		// r ticks the step and goes on to the next, a part of cart.ts whose other
		// lines in the section are folded, with a link to their step.
		await journey.press('r');
		await journey.expectState(
			tick('Reviewed: src/discount.ts in A cart total can take a discount, step 1'),
			{ checked: true }
		);
		await journey.expectFocused(second);
		await journey.expectVisible(
			journey.byText('total() takes a code now and passes the sum through discount().', {
				exact: true
			})
		);
		await journey.expectVisible(
			journey.byRole('link', { name: 'Go to src/cart.ts in step 3 of this section' })
		);
		await journey.step('The second step, the rest of its file folded');

		// The same file's next step, then the lines no step names, after the steps.
		await journey.press('r');
		await journey.expectFocused(third);
		await journey.press('r');
		await journey.expectFocused(after);
		await journey.expectVisible(
			journey.byRole('link', { name: 'Go to src/discount.ts in step 1 of this section' })
		);
		await journey.step('What no step names comes last');

		// Ticking the section's last part goes to the next section's summary
		// before its file, and r on the summary only goes on from it.
		await journey.press('r');
		await journey.expectState(
			tick('Reviewed: src/discount.ts in A cart total can take a discount'),
			{ checked: true }
		);
		await journey.expectState(
			tick('Reviewed: src/cart.ts in A cart total can take a discount, step 3'),
			{ checked: true }
		);
		await journey.expectFocused(
			journey.byRole('region', { name: 'Agent summary: Checkout asks for a code' })
		);
		await journey.step("Every step ticked, and the next section's summary");

		await journey.press('r');
		await journey.expectFocused(toggle('src/checkout.ts'));
		await journey.expectState(tick('Reviewed: src/checkout.ts'), { checked: false });
		await journey.expectHidden(journey.byText('section summary', { exact: false }));
		await journey.step("The next section's file, its summary read");

		// A section that says only what to look for is read there; when the agent
		// takes it out, its heading has the keyboard.
		await journey.agentCalls([
			{
				tool: 'upsert_sections',
				args: {
					report,
					version: 1,
					sections: [
						{
							id: 'lockfile',
							title: 'The lockfile follows the dependencies',
							look_for: 'Each `resolved` address must be of the registry the shop uses.'
						}
					]
				}
			},
			{
				tool: 'assign',
				args: {
					report,
					version: 1,
					items: [{ file: 'pnpm-lock.yaml', lines: '+1..+50,-1..-50', section: 'lockfile' }]
				}
			}
		]);
		await journey.returnToPage();
		const alone = journey.byRole('region', {
			name: 'Agent: what to look for in The lockfile follows the dependencies',
			exact: true
		});
		await journey.expectVisible(alone);
		await journey.expectFocused(toggle('src/checkout.ts'));
		await journey.press('n');
		await journey.expectFocused(alone);
		await journey.step('What to look for, in a section with no summary');
		await journey.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [{ id: 'lockfile', look_for: '' }]
		});
		await journey.returnToPage();
		await journey.expectHidden(alone);
		await journey.expectFocused(
			journey.byRole('heading', { name: 'The lockfile follows the dependencies', exact: true })
		);
	});
});
