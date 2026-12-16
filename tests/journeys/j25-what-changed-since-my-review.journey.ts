import { test } from '../support/journey.ts';

/** The discount as the author leaves it after review 1: a code nobody knows changes nothing. */
const DISCOUNT_ANSWERED = [
	'const CODES: Record<string, number> = { SPRING: 0.1, LOYAL: 0.15 };',
	'',
	'export function discount(sum: number, code: string): number {',
	'\treturn code in CODES ? sum * (1 - (CODES[code] ?? 0)) : sum;',
	'}'
];

/** The labels as main has them once it moved on: the first, far from the one the branch adds, changed. */
const LABELS_ON_NEWER_MAIN = [
	"export const SHOP = 'The shop';",
	"export const CART = 'Cart';",
	"export const CHECKOUT = 'Checkout';",
	"export const PAID = 'Paid';",
	"export const REFUNDED = 'Refunded';",
	"export const THANKS = 'Thank you';",
	"export const CLOSED = 'Closed';"
];

// J25 What changed since my review: the reviewer finishes review 1 on a
// branch with a comment, the author answers it with a commit and then rebases
// the branch onto a main that moved on, and the reviewer comes back. A line
// under the bar says what happened since review 1; the changes since it show
// the comment beside the change made in answer to it first, with the rebase's
// own change folded away; the reviewer ticks that change, compares with
// version 2 instead, goes back to the whole diff, which has the tick, and
// opens the comparison again from the History page, opens the file only the
// rebase changed, and searches it. Keyboard only.
test.describe('J25 What changed since my review', () => {
	test('the reviewer sees what changed since review 1, ticks it, compares with another version and goes back', async ({
		journey
	}) => {
		const shop = await journey.repository('discount-branch');
		const opened = await journey.command([], shop);
		await journey.open(opened.address);
		const discount = journey.within(journey.byRole('article', { name: 'src/discount.ts' }));
		const bar = journey.within(journey.byRole('region', { name: 'Your review' }));
		const finish = journey.within(journey.byRole('region', { name: 'Finish review' }));

		// Review 1: a comment on the line that applies a code.
		const lineButton = (line: number) =>
			discount.byRole('button', {
				name: `Comment on, flag or ask about line ${String(line)}, after`,
				exact: true
			});
		await journey.tabTo(lineButton(1));
		for (let at = 1; at < 4; at += 1) await journey.press('ArrowDown');
		await journey.press('Enter');
		await journey.activate(
			journey.byRole('button', { name: 'Comment on After, line 4', exact: true })
		);
		await journey.type('What happens with a code nobody knows?');
		await journey.press('Control+Enter');
		await journey.expectVisible(
			discount.byText('What happens with a code nobody knows?', { exact: true })
		);
		await journey.activate(bar.byRole('button', { name: 'Finish review', exact: true }));
		await journey.activate(finish.byRole('button', { name: 'Finish and copy', exact: true }));
		await journey.expectVisible(
			finish.byText('Review 1 is finished and copied.', { exact: false })
		);
		// The dock is put away again, as after any finish the reviewer is done with.
		await journey.activate(journey.byRole('button', { name: 'Your review', exact: true }));
		await journey.expectHidden(finish.byRole('button', { name: 'Finish and copy', exact: true }));

		// The author answers with a commit; the reviewer updates to version 2.
		await journey.editFile(shop, 'src/discount.ts', `${DISCOUNT_ANSWERED.join('\n')}\n`);
		await journey.commitAll(shop, 'Leave a sum alone for a code nobody knows');
		await journey.returnToPage();
		await journey.activate(journey.byRole('button', { name: 'Update', exact: true }));
		await journey.expectFocused(
			journey.byRole('heading', { name: 'Updated to version 2 just now' })
		);

		// Then main moves on, renaming the shop's label, and the branch is rebased onto it.
		await journey.rebaseOntoNewerMain(
			shop,
			'src/labels.ts',
			`${LABELS_ON_NEWER_MAIN.join('\n')}\n`,
			'Call the shop the shop'
		);
		await journey.returnToPage();
		await journey.activate(journey.byRole('button', { name: 'Update', exact: true }));
		const news = journey.within(
			journey.byRole('region', { name: 'Updated to version 3 just now' })
		);
		await journey.expectVisible(
			news.byText(
				'Since your review 1: rebased onto main, then changed. 1 file changed; the code of 1 of your comments changed. In this update: nothing new to review.',
				{ exact: true }
			)
		);
		// Version 3 changed only the base. The author's edit in version 2 is still new to review 1.
		const declarations = journey.within(
			journey.byRole('region', { name: 'Declarations changed in Not sorted yet', exact: true })
		);
		await journey.expectVisible(declarations.byText('New', { exact: true }));
		await journey.step('What changed since review 1, in one line');

		// Show changes since review 1: the comment whose code changed comes first.
		await journey.activate(
			news.byRole('button', { name: 'Show changes since review 1', exact: true })
		);
		const head = journey.within(journey.byRole('region', { name: 'Changes since review 1' }));
		await journey.expectVisible(
			head.byRole('button', { name: 'Go to the first comment whose code changed', exact: true })
		);
		await journey.expectVisible(
			journey.byRole('button', { name: /^Changed only by the rebase onto main \(1 file\)/ })
		);
		await journey.expectHidden(journey.byRole('article', { name: 'src/cart.ts' }));
		await journey.press('p');
		const answered = journey.byRole('article', {
			name: 'Comment from review 1, Code changed since, on After, line 4'
		});
		await journey.expectFocused(answered);
		// The earlier side is the code as review 1 had it, and is named so.
		await journey.expectVisible(
			discount.byRole('columnheader', { name: 'Line in review 1', exact: true })
		);
		await journey.expectVisible(discount.byRole('columnheader', { name: 'Line now', exact: true }));
		await journey.step('The changes since review 1, the comment beside its answer');

		// Ticking the change since: the whole diff will have it.
		const tick = discount.byRole('checkbox', { name: /^Reviewed: src\/discount\.ts/ });
		await journey.tabBackTo(tick);
		await journey.press('Space');
		await journey.expectState(tick, { checked: true });

		// Compare with version 2 instead: only main moved since.
		await journey.pickInMenu(
			head.byRole('button', { name: 'Compare with', exact: true }),
			journey.byRole('menuitemradio', { name: /^Version 2, from / })
		);
		const sinceTwo = journey.within(journey.byRole('region', { name: 'Changes since version 2' }));
		await journey.expectVisible(
			sinceTwo.byText('Since version 2 only main changed: nothing of the author’s to review.', {
				exact: true
			})
		);
		await journey.step('Compared with version 2');

		// Show the whole diff: the change ticked in the comparison is ticked here too.
		await journey.activate(sinceTwo.byRole('button', { name: 'Show the whole diff', exact: true }));
		await journey.expectHidden(journey.byRole('region', { name: 'Changes since version 2' }));
		await journey.expectVisible(journey.byRole('article', { name: 'src/cart.ts' }));
		await journey.expectVisible(discount.byText('1 of 5 changes reviewed', { exact: false }));
		await journey.expectVisible(
			discount.byRole('columnheader', { name: 'Line before', exact: true })
		);
		await journey.step('The whole diff again, with the tick');

		// The History page compares any earlier version or review with now.
		await journey.pickInMenu(
			journey.byRole('button', { name: 'More', exact: true }),
			journey.byRole('menuitem', { name: 'History of this Delve' })
		);
		await journey.expectVisible(journey.byRole('heading', { name: /^History of / }));
		await journey.step('History, with Compare with now');
		await journey.activate(
			journey.byRole('link', { name: 'Compare with now: the changes since review 1' })
		);
		await journey.expectVisible(journey.byRole('region', { name: 'Changes since review 1' }));

		// The file only the rebase changed opens below the sections, read only and
		// coloured as a part's code is.
		const rebaseOnly = journey.byRole('button', {
			name: /^Changed only by the rebase onto main \(1 file\)/
		});
		await journey.tabTo(rebaseOnly);
		await journey.press('Enter');
		await journey.expectState(rebaseOnly, { expanded: true });
		await journey.tabTo(journey.byRole('button', { name: 'src/labels.ts, changed', exact: true }));
		await journey.press('Enter');
		await journey.expectVisible(
			journey.byRole('table', { name: 'Lines of src/labels.ts, as it was and is now' })
		);
		await journey.step('The file only the rebase changed, coloured');

		// Searching finds what the view shows: the code as it was then, and not
		// the label added before the review, which only the whole diff shows.
		await journey.press('/');
		await journey.expectFocused(journey.byRole('searchbox', { name: 'Search the diff' }));
		await journey.type('return sum');
		await journey.expectVisible(
			journey.byText('1 match in 1 file. Press Enter to go to the first.', { exact: true })
		);
		await journey.press('Control+a');
		await journey.type('DISCOUNT =');
		// The files shown apart, only the base changed, are not searched, and it says so.
		await journey.expectVisible(
			journey.byText('No matches. The files shown apart below are not searched.', {
				exact: true
			})
		);
	});
});
