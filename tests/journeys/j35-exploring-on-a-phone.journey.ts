import { test, usePhoneViewport } from '../support/journey.ts';
import type { Finder, Journey } from '../support/journey.ts';

usePhoneViewport();

// J35 Exploring on a phone, at 390 px: the menu of a line's marker, which
// takes the place of the number a phone hides, has Names on
// this line, and choosing a name opens a sheet along the foot with its
// definition, in place of the draft review. The definition opens in the file
// reader, and two more after it; the reader's trail folds to its last step
// and a count. Back closes a sheet, and Back to the review, in the reader's
// bar, returns to the review in one press. A tap on a name, and on the space
// beside one, is checked in the browser specs (`tests/browser/names.spec.ts`).

const CHECKOUT = 'src/main/kotlin/shop/checkout/Checkout.kt';

function lineIn(file: Finder, number: number) {
	return file.byRole('button', {
		name: `Comment on, flag or ask about line ${String(number)}, after`,
		exact: false
	});
}

/** Opens a definition peeked at in the sheet in the file reader. */
async function openIt(journey: Journey, name: string): Promise<void> {
	await journey.activate(
		journey
			.within(journey.byRole('dialog', { name: `Definition of ${name}` }))
			.byRole('button', { name: /^Open .+ at line [0-9]+$/ })
	);
}

/** `g` on the reader's line the keyboard is on, and a name chosen from its names. */
async function peekAt(journey: Journey, name: string): Promise<void> {
	await journey.press('g');
	const names = journey.byRole('group', { name: 'Names on', exact: false });
	await journey.activate(journey.within(names).byRole('button', { name, exact: true }));
	await journey.expectVisible(journey.byRole('dialog', { name: `Definition of ${name}` }));
}

test.describe('J35 Exploring on a phone', () => {
	test('the reviewer follows names from a line’s menu and gets back to the review', async ({
		journey
	}) => {
		const shop = await journey.repository('kotlin-explore');
		await journey.open((await journey.command([], shop)).address);

		// The menu of the line's marker has Names on this line.
		const checkout = journey.within(journey.byRole('article', { name: CHECKOUT }));
		await journey.tabTo(lineIn(checkout, 1));
		for (let line = 1; line < 8; line += 1) await journey.press('ArrowDown');
		await journey.press('Enter');
		const menu = journey.within(
			journey.byRole('group', { name: 'After, line 8: comment, flag or ask' })
		);
		await journey.expectVisible(menu.byRole('button', { name: 'Names on this line' }));
		await journey.step('Names on this line in the line’s menu');

		// The names, each a full-size button; one opens a sheet along the foot.
		await journey.activate(menu.byRole('button', { name: 'Names on this line' }));
		const names = journey.within(
			journey.byRole('group', { name: 'Names on After, line 8', exact: false })
		);
		await journey.expectFocused(names.byRole('button', { name: 'cart', exact: true }));
		await journey.step('The line’s names');
		await journey.activate(names.byRole('button', { name: 'total', exact: true }));
		const sheet = journey.byRole('dialog', { name: 'Definition of total' });
		await journey.expectVisible(
			journey.within(sheet).byRole('button', { name: 'See change', exact: true })
		);
		await journey.expectText(sheet, 'After the changes · Found by name');
		await journey.expectHidden(
			journey.within(sheet).byText('Looked up after the changes', { exact: false })
		);
		// Once the repository's code is read, the sheet says nothing more of it.
		await journey.expectHidden(journey.within(sheet).byText('files so far', { exact: false }));
		await journey.expectVisible(
			journey.within(sheet).byRole('button', { name: 'Back to the review' })
		);
		await journey.step('A definition in a sheet');

		// Opened in the reader, then two more from it.
		await openIt(journey, 'total');
		const cart = journey.byRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
		await journey.expectFocused(
			journey
				.within(cart)
				.byRole('button', { name: 'Comment on or flag line 4, changed in this Delve' })
		);
		await journey.press('ArrowDown');
		await peekAt(journey, 'subtotal');
		await openIt(journey, 'subtotal');
		await journey.expectFocused(
			journey
				.within(cart)
				.byRole('button', { name: 'Comment on or flag line 9, changed in this Delve' })
		);
		await peekAt(journey, 'Money');
		await openIt(journey, 'Money');
		const money = journey.within(
			journey.byRole('dialog', { name: 'src/main/kotlin/shop/Money.kt' })
		);
		const trail = journey.within(money.byRole('navigation', { name: 'Trail' }));
		await journey.expectVisible(trail.byText('3 steps:'));
		await journey.expectHidden(trail.byRole('link', { name: 'Cart.kt:4' }));

		await journey.expectFocused(
			money.byRole('button', { name: 'Comment on or flag line 3', exact: true })
		);

		// Back closes a sheet, and leaves the reader where it was.
		await journey.press('ArrowDown');
		await journey.press('ArrowDown');
		await journey.expectFocused(
			money.byRole('button', { name: 'Comment on or flag line 5', exact: true })
		);
		await peekAt(journey, 'Money');
		await journey.back();
		await journey.expectHidden(journey.byRole('dialog', { name: 'Definition of Money' }));
		await journey.expectVisible(trail.byText('3 steps:'));
		await journey.step('A sheet closed with Back');

		// Back to the review, from the reader's bar, in one press.
		await journey.activate(money.byRole('button', { name: 'Back to the review' }));
		await journey.expectHidden(journey.byRole('dialog', { name: 'src/main/kotlin/shop/Money.kt' }));
		await journey.expectFocused(lineIn(checkout, 8));
		await journey.step('Back to the review');
	});
});
