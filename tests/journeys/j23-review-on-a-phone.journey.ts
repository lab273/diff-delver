import { expect, test, usePhoneViewport } from '../support/journey.ts';

usePhoneViewport();

test('J23 Review on a phone: code comes first, with sections and review controls in reach', async ({
	journey
}) => {
	const shop = await journey.repository('shop');
	const opened = await journey.command([], shop);
	await journey.open(opened.address);

	const sections = journey.byRole('button', { name: 'Sections', exact: true });
	const panel = journey.byRole('dialog', { name: 'Sections', exact: true });
	const dock = journey.within(journey.byRole('region', { name: 'Your review' }));
	const start = dock.byRole('button', { name: 'Start reviewing' });
	const cart = journey.within(journey.byRole('article', { name: 'src/cart.ts' }));
	const firstRow = cart.byRole('row', { name: /import.*discount/ });
	await journey.expectVisible(firstRow);
	// The declarations the diff changes are listed above its files: measured once they are there.
	const declarations = journey.within(
		journey.byRole('region', { name: 'Declarations changed in Not sorted yet', exact: true })
	);
	await journey.expectState(declarations.byRole('button', { name: /^Declarations changed/ }), {
		expanded: true
	});
	// The hint that a name can be tapped stands above the diff, on one line, until it is put
	// away. With it, under the full bar, whose title has a line of its own, the Sections row and
	// the dock's line, what is read first starts in the top half: the budget this journey keeps
	// for code coming first on a phone. In an unsorted diff that is Declarations changed, under
	// the words on how to have an agent sort it, whose rows are the headers of the code it
	// changes, the files' lines under it. Without the hint,
	// it starts a line higher still.
	const hint = journey.byText('Tap a badge or the line margin to comment.', { exact: true });
	const notSorted = journey.byRole('heading', { name: 'Not sorted yet', level: 2 });
	const hintHeight =
		(await journey.verticalPosition(notSorted)) - (await journey.verticalPosition(hint));
	const firstRead = journey.nth(declarations.byRole('listitem'), 1);
	const rowTop = await journey.verticalPosition(firstRead);
	expect(rowTop).toBeLessThan(844 * 0.5);
	expect(rowTop - hintHeight).toBeLessThan(844 * 0.46);
	await journey.expectUncovered(firstRead);
	// And the first file is still on the first screen, under the panel: its header, and its
	// first line clear of the dock.
	await journey.expectInView(cart.byRole('button', { name: 'src/cart.ts', exact: true }));
	await journey.expectUncovered(firstRow);
	await journey.expectVisible(firstRow);
	await journey.expectInView(start);
	await journey.expectHidden(panel);
	await journey.step('The diff on a phone');

	// A phone hides line numbers, so the code has the width, and each line's marker takes the
	// number's place; View shows them again, and puts them back as they were.
	const view = journey.byRole('button', { name: /^View/ });
	const numbers = journey.within(journey.byRole('group', { name: 'Line numbers', exact: true }));
	const automatic = numbers.byRole('menuitemradio', { name: 'Automatic (hidden)', exact: true });
	const shown = numbers.byRole('menuitemradio', { name: 'Shown', exact: true });
	await journey.pickInMenu(view, shown);
	await journey.expectState(shown, { checked: true });
	await journey.expectState(automatic, { checked: false });
	await journey.step('Line numbers in the View menu');
	await journey.press('Escape');
	await journey.expectFocused(view);
	await journey.expectVisible(
		cart.byRole('button', { name: 'Comment on, flag or ask about line 1, after', exact: true })
	);
	await journey.step('Line numbers shown on a phone');
	await journey.pickInMenu(view, automatic);
	await journey.expectState(automatic, { checked: true });
	await journey.press('Escape');
	await journey.expectFocused(view);

	await journey.activate(sections);
	// Browsing dialogs announce their title first. Close is the first Tab stop.
	await journey.expectFocused(
		journey.within(panel).byRole('heading', { name: 'Sections', exact: true })
	);
	await journey.press('Tab');
	await journey.expectFocused(journey.within(panel).byRole('button', { name: 'Close' }));
	await journey.step('Sections over the diff');
	await journey.press('Escape');
	await journey.expectHidden(panel);
	await journey.expectFocused(sections);

	await journey.activate(sections);
	await journey.activate(
		journey.within(panel).byRole('link', { name: 'src/checkout.ts, not reviewed', exact: true })
	);
	await journey.expectHidden(panel);
	const checkout = journey.byRole('button', { name: 'src/checkout.ts', exact: true });
	await journey.expectFocused(checkout);
	await journey.expectInView(checkout);
	await journey.step('A file chosen from Sections');

	const toggle = dock.byRole('button', { name: 'Your review', exact: true });
	await journey.activate(toggle);
	await journey.expectState(toggle, { expanded: true });
	const next = dock.byRole('button', { name: 'Next unread' });
	await journey.expectInView(next);
	await journey.step('The next step with Your review open');
	await journey.activate(next);
	await journey.expectState(toggle, { expanded: false });

	// What an agent says of a section, and what to look for in it, fit the screen.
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
						summary: '`discount()` applies a code’s rate, and `total()` takes a code.',
						look_for:
							'`total()` sums before it discounts, so the rate applies once to the whole cart (`src/cart.ts +6`). A rate per line would round each one.'
					}
				]
			}
		},
		{
			tool: 'assign',
			args: { report, version: 1, items: [{ glob: 'src/**', section: 'discounts' }] }
		}
	]);
	await journey.returnToPage();
	const lookFor = journey.byRole('region', {
		name: 'Agent: what to look for in A cart total can take a discount',
		exact: true
	});
	await journey.expectVisible(lookFor);
	await journey.activate(sections);
	await journey.activate(
		journey.within(panel).byRole('link', { name: 'A cart total can take a discount', exact: true })
	);
	await journey.expectHidden(panel);
	await journey.expectInView(lookFor);
	await journey.step('What to look for in a section');

	// A long title is on two lines of its own in the full bar, and cut short there,
	// with the tools beside the name above it.
	await journey.commitAll(
		shop,
		'Let a cart take a discount code at checkout, with the rate looked up from the list of codes and the total said again with what was taken off it'
	);
	await journey.open((await journey.command(['choose'], shop)).address);
	await journey.activate(
		journey.byRole('checkbox', { name: /^Let a cart take a discount/ }),
		'Space'
	);
	await journey.activate(journey.byRole('button', { name: 'Review this commit' }));
	const title = journey.byRole('heading', {
		level: 1,
		name: /^Commit [0-9a-f]{7}: “Let a cart take a discount/
	});
	const showTools = journey.byRole('button', { name: 'Show Delve tools' });
	const tools = journey.byRole('group', { name: 'Tools' });
	await journey.expectVisible(title);
	const fullTop = await journey.verticalPosition(title);
	expect(fullTop).toBeGreaterThan(
		await journey.verticalPosition(journey.byRole('link', { name: 'diff delver' }))
	);
	await journey.expectUncovered(tools);

	// The code gains a whole row when reading. Sections and the way on stay put.
	await journey.scroll('PageDown');
	await journey.expectInView(showTools);
	await journey.expectInView(sections);
	await journey.expectInView(start);
	await expect.poll(() => journey.verticalPosition(sections)).toBe(0);
	await journey.step('The bar drawn in on a phone');
	await journey.scroll('PageUp');
	await journey.expectHidden(showTools);
	await journey.expectUncovered(tools);
	expect(await journey.verticalPosition(title)).toBe(fullTop);
	await journey.step('The bar full again on a phone');

	// Without numbers or signs, the code gets more room and the line can still be used.
	const signs = journey.byRole('menuitemcheckbox', { name: 'Show + and −', exact: true });
	await journey.pickInMenu(view, signs);
	await journey.expectState(signs, { checked: false });
	await journey.press('Escape');
	await journey.expectFocused(view);
	await journey.activate(sections);
	await journey.activate(
		journey.within(panel).byRole('link', { name: 'src/cart.ts, not reviewed', exact: true })
	);
	await journey.expectFocused(cart.byRole('button', { name: 'src/cart.ts', exact: true }));
	await journey.expectUncovered(firstRow);
	await journey.step('More room for code without line numbers or signs');
});
