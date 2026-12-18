import { CHECKOUT_CHANGED, expect, test } from '../support/journey.ts';

/** The checkout edited once more, two lines above the change already reviewed. */
const CHECKOUT_EDITED_AGAIN = CHECKOUT_CHANGED.map((line, i) =>
	i === 17 ? "\tconst items = count === 1 ? 'one item' : `${count} items`;" : line
);

// J8 The diff changes mid-review: the reviewer ticks two files, edits one of
// them close to what they ticked, and updates. The new lines are marked new,
// the tick near them was taken off and the page says why, the tick far away
// was kept, and "Unreviewed only" shows what is left. A tick
// sent from a page that is behind changes nothing and says so. When the
// changes are committed, the page keeps the diff and offers the commit; a
// closed diff can be reopened.
test.describe('J8 The diff changes mid-review', () => {
	test('ticks carry over an update unless something close to them changed', async ({ journey }) => {
		const shop = await journey.repository('shop');
		const first = await journey.command([], shop);
		await journey.open(first.address);
		const status = journey.within(journey.byRole('banner')).byRole('status');
		await journey.expectText(status, 'No changes in the repository since you opened it.');
		const review = journey.byRole('complementary', { name: 'Outline' });

		const cartTick = journey.byRole('checkbox', { name: 'Reviewed: src/cart.ts' });
		const checkoutTick = journey.byRole('checkbox', { name: 'Reviewed: src/checkout.ts' });
		await journey.activate(cartTick, 'Space');
		await journey.expectState(cartTick, { checked: true });
		await journey.activate(checkoutTick, 'Space');
		await journey.expectState(checkoutTick, { checked: true });
		await journey.expectText(review, '9 of 14 reviewed');

		// Running the command again opens the same diff in another tab, where the
		// discount is ticked: all changed lines are reviewed, but the declarations still wait.
		const discountTick = journey.byRole('checkbox', { name: 'Reviewed: src/discount.ts' });
		await journey.expectState(discountTick, { checked: false });
		const again = await journey.command([], shop);
		await journey.inAnotherTab(again.address, async (tab) => {
			const tabReview = tab.byRole('complementary', { name: 'Outline' });
			await tab.expectText(tabReview, '9 of 14 reviewed');
			const tabTick = tab.byRole('checkbox', { name: 'Reviewed: src/discount.ts' });
			await tab.activate(tabTick, 'Space');
			await tab.expectState(tabTick, { checked: true });
			await tab.expectVisible(tab.byRole('heading', { name: 'All changes reviewed' }));
			const declarations = tab.byRole('button', { name: 'Review declarations' });
			await tab.expectVisible(declarations);
			await tab.expectVisible(tab.within(tabReview).byRole('button', { name: 'Finish review' }));
			await tab.step('Everything reviewed in another tab');
			await tab.activate(declarations);
			await tab.expectFocused(
				tab.byRole('region', { name: 'Declarations changed in Not sorted yet' })
			);
		});
		// A tick here keeps the other tab's tick, whether it arrived already or comes with the refresh.
		await journey.tabTo(checkoutTick);
		await journey.press('Space');
		await journey.expectState(checkoutTick, { checked: false });
		await journey.expectState(discountTick, { checked: true });
		await journey.expectText(review, '11 of 14 reviewed');
		// Unticked in yet another tab, the discount is shown unticked here as soon as the
		// reviewer comes back, with nothing moved: focus is still on the checkout's box.
		await journey.inAnotherTab((await journey.command([], shop)).address, async (tab) => {
			const tabTick = tab.byRole('checkbox', { name: 'Reviewed: src/discount.ts' });
			await tab.activate(tabTick, 'Space');
			await tab.expectState(tabTick, { checked: false });
			await tab.step('Unticked in another tab');
		});
		await journey.returnToPage();
		await journey.expectState(discountTick, { checked: false });
		await journey.expectText(review, '6 of 14 reviewed');
		await journey.expectFocused(checkoutTick);
		await journey.press('Space');
		await journey.expectState(checkoutTick, { checked: true });
		await journey.expectText(review, '9 of 14 reviewed');

		// The reviewer edits the checkout close to the change they ticked, and comes back.
		await journey.editFile(shop, 'src/checkout.ts', `${CHECKOUT_EDITED_AGAIN.join('\n')}\n`);
		await journey.returnToPage();
		// The bar says so, short, with the one thing to do; its words say the rest.
		const changedWords = journey.byRole('button', { name: '1 file changed' });
		await journey.expectVisible(changedWords);
		await journey.step('The files have changed');
		await journey.activate(changedWords);
		const changed = journey.byRole('region', { name: 'Your files have changed' });
		await journey.expectText(changed, '1 file changed.');
		await journey.step('What changed, in full');
		await journey.press('Escape');
		await journey.expectHidden(changed);
		await journey.expectFocused(changedWords);

		await journey.activate(journey.byRole('button', { name: 'Update', exact: true }));
		const updated = journey.byRole('region', { name: 'Updated to version 2 just now' });
		await journey.expectFocused(
			journey.byRole('heading', { name: 'Updated to version 2 just now' })
		);
		await journey.expectText(status, 'No changes in the repository since this version was taken.');
		await journey.expectText(updated, '1 file changed: 2 changes new to review.');
		// Far from the edit, the cart keeps its tick; the checkout's was taken off, and it says why.
		await journey.expectState(cartTick, { checked: true });
		await journey.expectState(checkoutTick, { checked: false });
		const checkout = journey.byRole('article', { name: 'src/checkout.ts' });
		await journey.expectText(checkout, '2 changes marked unread because nearby code changed.');
		await journey.expectText(checkout, '2 new');
		await journey.expectVisible(
			journey
				.within(checkout)
				.byText("\tconst items = count === 1 ? 'one item' : `${count} items`;")
		);
		await journey.expectVisible(
			journey
				.within(journey.byRole('article', { name: 'src/discount.ts' }))
				.byText('export function discount(sum: number, code: string): number {')
		);
		await journey.expectText(review, '7 of 16 reviewed');
		await journey.tabTo(
			journey.within(checkout).byRole('button', { name: 'src/checkout.ts', exact: true })
		);
		await journey.step('Updated: new lines marked and a tick taken off');

		// Only what is left: the cart, reviewed, is put out of the way.
		await journey.press('u');
		await journey.expectVisible(
			journey.byRole('button', {
				name: 'View: filtered, showing only what you have not reviewed'
			})
		);
		await journey.expectHidden(journey.byRole('article', { name: 'src/cart.ts' }));
		await journey.expectVisible(checkout);
		await journey.expectVisible(journey.byRole('article', { name: 'src/discount.ts' }));
		await journey.step('Only what is left to review');
		// Ticking a file with r takes it from the page and goes on to the next thing
		// waiting, round to the top when it was the last, and moving on goes from there.
		const discountArticle = journey.byRole('article', { name: 'src/discount.ts' });
		const checkoutName = journey.within(checkout).byRole('button', {
			name: 'src/checkout.ts',
			exact: true
		});
		await journey.press('j');
		await journey.expectFocused(
			journey.within(discountArticle).byRole('button', { name: 'src/discount.ts', exact: true })
		);
		await journey.press('r');
		await journey.expectHidden(discountArticle);
		// Round at the top, its panel of Declarations changed is still to read; n reads it.
		await journey.expectFocused(
			journey.byRole('region', { name: 'Declarations changed in Not sorted yet' })
		);
		await journey.press('n');
		await journey.expectFocused(checkoutName);
		await journey.press('j');
		await journey.expectFocused(checkoutName);
		// Everything shown again: the discount is back where it was, and its box takes its tick off.
		await journey.press('u');
		await journey.press('j');
		await journey.expectFocused(
			journey.within(discountArticle).byRole('button', { name: 'src/discount.ts', exact: true })
		);
		await journey.activate(discountTick, 'Space');
		await journey.expectState(discountTick, { checked: false });
		await journey.expectText(review, '7 of 16 reviewed');

		// The command updates the diff while the page is left on version 2: a tick
		// sent from it changes nothing, and the page says so and offers the new version.
		await journey.editFile(
			shop,
			'src/discount.ts',
			'export const discount = (code?: string) => (code === undefined ? 0 : 10);\n'
		);
		const later = await journey.command([], shop);
		expect(later.output).toContain(
			'Uncommitted changes in shop, updated to your files as they are now (version 3).'
		);
		// Back on the page, it says so; marking the file there anyway with r changes
		// nothing. Pressed again while the first press waits for its answer, r is
		// refused once, not once a press.
		await journey.returnToPage();
		await journey.expectVisible(journey.byRole('button', { name: 'Version 3 is newer' }));
		await journey.expectHidden(journey.byRole('group', { name: 'Diff range' }));
		const marking = await journey.holdTick();
		await journey.press('r');
		await marking.requested;
		await journey.press('r');
		marking.release();
		const discount = journey.byRole('article', { name: 'src/discount.ts' });
		await journey.expectText(
			journey.within(discount).byRole('alert'),
			'Nothing was marked. This Delve was updated to version 3 after you last looked at it'
		);
		await journey.expectState(discountTick, { checked: false });
		// The page is refused, as it should be, and says so in place.
		const refusedTick = { route: '/api/diffs/[id]/reviewed', status: 409 };
		await journey.step('A tick from a page that is behind', {
			refusals: [{ ...refusedTick, times: 1 }]
		});
		// A tick of the whole group says so too, under the group's heading, and its box
		// shows again that some of it is reviewed.
		const notSorted = journey.byRole('region', { name: 'Not sorted yet' });
		const groupTick = journey.byRole('checkbox', { name: 'All reviewed: Not sorted yet' });
		await journey.expectState(groupTick, { checked: 'mixed' });
		await journey.activate(groupTick, 'Space');
		await journey.expectText(
			journey.nth(journey.within(notSorted).byRole('alert'), 1),
			'Nothing was marked. This Delve was updated to version 3 after you last looked at it'
		);
		await journey.expectState(groupTick, { checked: 'mixed' });
		await journey.expectFocused(groupTick);
		await journey.step('A group tick from a page that is behind', { refusals: [refusedTick] });

		// Where the tick was refused, the way to the new version is at hand.
		await journey.activate(
			journey.within(notSorted).byRole('button', { name: 'Show latest version' })
		);
		await journey.expectFocused(
			journey.byRole('heading', { name: 'Updated to version 3 just now' })
		);

		// The reviewer leaves a comment, not yet finished as a review.
		await journey.activate(
			journey
				.within(journey.byRole('article', { name: 'src/checkout.ts' }))
				.byRole('button', { name: 'Comment on, flag or ask about line 15, before', exact: true })
		);
		// The menu under the line: Comment, or Flag.
		await journey.activate(
			journey.byRole('button', { name: 'Comment on Before, line 15', exact: true })
		);
		const box = journey.within(
			journey.byRole('form', { name: 'New comment on Before, line 15', exact: true })
		);
		await journey.expectFocused(box.byRole('textbox', { name: 'Comment', exact: true }));
		await journey.type('Is this still needed?');
		await journey.activate(box.byRole('button', { name: 'Save comment', exact: true }));
		const bar = journey.within(journey.byRole('region', { name: 'Your review' }));
		await journey.expectVisible(bar.byText('1 comment', { exact: true }));

		// The changes are committed: the page keeps the diff and offers the commit.
		await journey.commitAll(shop, 'Round prices and add discounts');
		await journey.returnToPage();
		const nothingWords = journey.byRole('button', { name: 'Nothing left to review' });
		await journey.activate(nothingWords);
		const nothing = journey.byRole('region', { name: 'Nothing is left to review here' });
		await journey.expectText(nothing, 'have most likely been committed');
		await journey.expectVisible(
			journey
				.within(nothing)
				.byRole('button', { name: /^Review commit [0-9a-f]{7}, “Round prices and add discounts”$/ })
		);
		await journey.step('Nothing is left to review');

		await journey.activate(journey.within(nothing).byRole('button', { name: 'Close this Delve' }));
		// The button went with its notice: focus is on the notice that took its place.
		const closed = journey.byRole('button', { name: 'This Delve is closed' });
		await journey.expectFocused(closed);
		await journey.press('Enter');
		await journey.expectText(
			journey.byRole('region', { name: 'This Delve is closed' }),
			'You closed this Delve. Read-only.'
		);
		await journey.press('Escape');

		// Nor can its overall review be written, nor its draft finished: `v` opens the
		// draft to say so, with no box and no way to finish.
		await journey.press('v');
		await journey.expectState(bar.byRole('button', { name: 'Your review', exact: true }), {
			expanded: true
		});
		const finish = journey.within(journey.byRole('region', { name: 'Finish review' }));
		await journey.expectVisible(
			finish.byText('Reopen this Delve to finish review 1 with 1 comment.')
		);
		await journey.expectHidden(finish.byRole('button', { name: 'Preview clipboard text' }));
		await journey.expectHidden(finish.byRole('button', { name: 'Finish and copy' }));
		await journey.expectVisible(bar.byText('Reopen this Delve to edit or finish the review.'));
		await journey.expectHidden(bar.byRole('textbox'));
		await journey.expectHidden(bar.byRole('button', { name: 'Finish review' }));
		await journey.expectFocused(closed);
		// Closing can leave the page at the top or at the saved comment. Start
		// at Home so End always moves the reading line and updates the outline.
		await journey.scroll('Home');
		await journey.scroll('End');
		await journey.expectInView(journey.byRole('heading', { level: 2, name: 'Ignored' }));
		await journey.expectInView(
			journey.within(review).byRole('link', { name: /src\/checkout\.ts/ })
		);
		await journey.step('The overall review of a closed diff');

		await journey.activate(journey.byRole('button', { name: 'Reopen', exact: true }));
		await journey.expectHidden(closed);
		await journey.expectFocused(nothingWords);

		// Closed again in another tab while the reviewer writes their overall review
		// here: what they type is not saved, and kept. This page learns it was closed
		// only when the reviewer comes back to it, not by a look of its own meanwhile.
		const looks = await journey.holdLooks();
		await journey.inAnotherTab(await journey.address(), async (tab) => {
			await tab.activate(tab.byRole('button', { name: 'Nothing left to review' }));
			await tab.activate(
				tab
					.within(tab.byRole('region', { name: 'Nothing is left to review here' }))
					.byRole('button', { name: 'Close this Delve' })
			);
			await tab.expectFocused(tab.byRole('button', { name: 'This Delve is closed' }));
			await tab.step('Closed in another tab');
		});
		await journey.press('v');
		const words = bar.byRole('textbox', { name: /^Your overall review/ });
		await journey.expectFocused(words);
		await journey.type('Ready to merge once the rounding is checked.');
		await journey.expectVisible(
			bar.byText(
				'This Delve is closed, so it can be read but not changed. Reopen it to carry on with it.'
			)
		);
		// Back on the page, it learns it was closed: the words are kept, as text, and
		// it says why they cannot be saved until it is reopened. The box had the
		// keyboard: it goes to the notice that says why the box went.
		await looks.release();
		await journey.returnToPage();
		await journey.expectVisible(closed);
		await journey.expectHidden(words);
		await journey.expectFocused(closed);
		await journey.expectVisible(bar.byText('Unsaved draft. Reopen the Delve to save changes.'));
		await journey.expectVisible(bar.byText('Ready to merge once the rounding is checked.'));
		await journey.expectVisible(bar.byText('Not saved', { exact: true }));
		await journey.step('Words typed as the diff was closed elsewhere', {
			refusals: [{ route: '/api/diffs/[id]/overall', status: 409 }]
		});

		// Reopened, the words are in the box again, and saved without another word.
		await journey.activate(closed);
		await journey.activate(journey.byRole('button', { name: 'Reopen', exact: true }));
		await journey.expectHidden(closed);
		await journey.expectFocused(nothingWords);
		await journey.expectState(words, { value: 'Ready to merge once the rounding is checked.' });
		await journey.expectVisible(bar.byText('Draft saved', { exact: true }));
		await journey.expectHidden(bar.byRole('alert'));
		await journey.step('Reopened, the words are saved');
	});
});
