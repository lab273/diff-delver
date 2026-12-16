import { test } from '../support/journey.ts';

/** The discount as the author leaves it after review 1: a code nobody knows changes nothing. */
const DISCOUNT_ANSWERED = [
	'const CODES: Record<string, number> = { SPRING: 0.1, LOYAL: 0.15 };',
	'',
	'export function discount(sum: number, code: string): number {',
	'\treturn code in CODES ? sum * (1 - (CODES[code] ?? 0)) : sum;',
	'}'
];

// J25 What changed since my review, from a review with nothing in it: the
// reviewer has nothing to say on a branch, but finishes review 1 anyway, as a
// mark of where they got to. The author commits again, and the reviewer comes
// back: the line under the bar offers the changes since review 1, and they
// show only the author's new change. Keyboard only.
test.describe('J25 What changed since my review, from a review with nothing in it', () => {
	test('the reviewer finishes an empty review, and after an update sees only the changes since it', async ({
		journey
	}) => {
		const shop = await journey.repository('discount-branch');
		const opened = await journey.command([], shop);
		await journey.open(opened.address);
		const finish = journey.within(journey.byRole('region', { name: 'Finish review' }));
		const declarations = journey.within(
			journey.byRole('region', { name: 'Declarations changed in Not sorted yet', exact: true })
		);
		const newLabel = declarations.byText('New', { exact: true });
		await journey.expectVisible(declarations.byRole('button', { name: /function discount,/ }));
		await journey.expectHidden(newLabel);

		// Nothing to say: the draft review offers to finish it all the same.
		await journey.activate(journey.byRole('button', { name: 'Your review', exact: true }));
		await journey.expectVisible(
			finish.byText(
				'Your draft is empty. Finish review 1 with no comments to mark where you got to.'
			)
		);
		await journey.step('An empty draft, which can still be finished');
		await journey.activate(finish.byRole('button', { name: 'Finish review', exact: true }));
		await journey.expectVisible(
			finish.byText('Review 1 is finished, with no comments: a mark of where you got to.', {
				exact: false
			})
		);
		await journey.expectVisible(finish.byText(/^Review 1: no comments, finished/));
		// Finishing an empty draft again on this version would add nothing, so it is not offered.
		await journey.expectVisible(
			finish.byText('Your draft is empty. Review 1 marks where you got to on this version.')
		);
		await journey.expectHidden(finish.byRole('button', { name: 'Finish review', exact: true }));
		await journey.step('Review 1 finished with nothing in it');
		await journey.activate(journey.byRole('button', { name: 'Your review', exact: true }));
		await journey.expectHidden(finish.byRole('button', { name: 'Finish review', exact: true }));

		// The author commits again; the reviewer updates to version 2.
		await journey.editFile(shop, 'src/discount.ts', `${DISCOUNT_ANSWERED.join('\n')}\n`);
		await journey.commitAll(shop, 'Leave a sum alone for a code nobody knows');
		await journey.returnToPage();
		await journey.activate(journey.byRole('button', { name: 'Update', exact: true }));
		const news = journey.within(
			journey.byRole('region', { name: 'Updated to version 2 just now' })
		);
		await journey.expectVisible(news.byText(/^Since your review 1: /));
		// Only discount's body changed. CODES shares its Added chip, but not its New label.
		await journey.expectVisible(newLabel);
		await journey.step('What changed since the empty review 1, in one line');

		// Show changes since review 1: only the author's new change.
		await journey.activate(
			news.byRole('button', { name: 'Show changes since review 1', exact: true })
		);
		await journey.expectVisible(journey.byRole('region', { name: 'Changes since review 1' }));
		await journey.expectVisible(journey.byRole('article', { name: 'src/discount.ts' }));
		await journey.expectHidden(journey.byRole('article', { name: 'src/cart.ts' }));
		await journey.step('The changes since the empty review 1');

		// Finishing the next review clears the label without reloading the Delve.
		await journey.activate(journey.byRole('button', { name: 'Show the whole diff', exact: true }));
		await journey.expectVisible(newLabel);
		await journey.press('v');
		await journey.activate(finish.byRole('button', { name: 'Finish review', exact: true }));
		await journey.expectVisible(finish.byText(/^Review 2: no comments, finished/));
		await journey.expectHidden(newLabel);
		await journey.expectVisible(declarations.byRole('button', { name: /function discount,/ }));
	});
});
