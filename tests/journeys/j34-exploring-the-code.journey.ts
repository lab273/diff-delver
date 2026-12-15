import { expect, test, useMostIndexedFiles } from '../support/journey.ts';
import type { Finder, Journey } from '../support/journey.ts';

// J34 Exploring the code, with the keyboard: a one-time hint says how. `g` on
// a line shows the names it uses; choosing one peeks at its definition over
// the review, answered from the Delve's own files while the repository's
// index is read, which the peek says. The definition opens in the file
// reader, whose names can be chosen too, along a trail that can be walked
// back, and Back to the review returns in one press. From a definition, its
// references are listed, the diff's changed lines first, and one opens in the
// reader as a step of the trail. A definition the Delve
// changes goes to its change; a name on a removed line is looked up before
// the changes, and the other side is one press away; a name with several
// definitions lists them, one with none says what it can, and a repository
// with more files than diff delver indexes says so. Lines of a file the diff
// does not change take a comment in the reader, as the diff's do; the draft
// review's list goes back to it there, and the review's text says where it is.

useMostIndexedFiles(10);

const CHECKOUT = 'src/main/kotlin/shop/checkout/Checkout.kt';
const CART = 'src/main/kotlin/shop/Cart.kt';

/** A line's number in a file of the diff, the control the keyboard is on. */
function lineIn(file: Finder, number: number, side: 'before' | 'after') {
	return file.byRole('button', {
		name: `Comment on, flag or ask about line ${String(number)}, ${side}`,
		exact: false
	});
}

/** `g` on the line the keyboard is on, and a name chosen from its names. */
async function peekAt(journey: Journey, name: string): Promise<void> {
	await journey.press('g');
	const names = journey.byRole('group', { name: 'Names on', exact: false });
	await journey.activate(journey.within(names).byRole('button', { name, exact: true }));
	await journey.expectVisible(journey.byRole('dialog', { name: `Definition of ${name}` }));
}

test.describe('J34 Exploring the code', () => {
	test('the reviewer goes from names to their definitions and back to the review', async ({
		journey
	}) => {
		const held = journey.holdIndex(2);
		const shop = await journey.repository('kotlin-explore');
		await journey.open((await journey.command([], shop)).address);
		await journey.expectVisible(
			journey.byText('To see where a name in the code is defined', { exact: false })
		);
		await journey.step('The one-time hint');

		// `g` on a line of the new checkout: the names it uses.
		const checkout = journey.within(journey.byRole('article', { name: CHECKOUT }));
		await journey.tabTo(lineIn(checkout, 1, 'after'));
		for (let line = 1; line < 8; line += 1) await journey.press('ArrowDown');
		await journey.expectFocused(lineIn(checkout, 8, 'after'));
		await journey.press('g');
		const names = journey.within(
			journey.byRole('group', { name: 'Names on After, line 8', exact: false })
		);
		await journey.expectFocused(names.byRole('button', { name: 'cart', exact: true }));
		await journey.step('Names on a line');

		// The cart's total(), from the Delve's own files while the index is read.
		await journey.activate(names.byRole('button', { name: 'total', exact: true }));
		const total = journey.within(journey.byRole('dialog', { name: 'Definition of total' }));
		await journey.expectText(
			journey.byRole('dialog', { name: 'Definition of total' }),
			/2 of 5 files so far/
		);
		await journey.expectVisible(total.byText('Changed in this Delve'));
		await journey.step('A peek while the index is read');

		// Once it is read, the peek says nothing more of it.
		held.release();
		await journey.expectHidden(total.byText('files so far', { exact: false }));
		await journey.activate(total.byRole('button', { name: /^Open .+ at line [0-9]+$/ }));
		const reader = journey.byRole('dialog', { name: CART });
		await journey.expectVisible(reader);
		const inReader = journey.within(reader);
		await journey.expectFocused(
			inReader.byRole('button', { name: 'Comment on or flag line 4, changed in this Delve' })
		);
		await journey.step('The definition in the file reader');

		// From name to name in the reader: subtotal(), then Money.
		await journey.press('ArrowDown');
		await peekAt(journey, 'subtotal');
		await journey.activate(
			journey
				.within(journey.byRole('dialog', { name: 'Definition of subtotal' }))
				.byRole('button', { name: /^Open .+ at line [0-9]+$/ })
		);
		await journey.expectFocused(
			inReader.byRole('button', { name: 'Comment on or flag line 9, changed in this Delve' })
		);
		await peekAt(journey, 'Money');
		await journey.activate(
			journey
				.within(journey.byRole('dialog', { name: 'Definition of Money' }))
				.byRole('button', { name: /^Open .+ at line [0-9]+$/ })
		);
		const money = journey.within(
			journey.byRole('dialog', { name: 'src/main/kotlin/shop/Money.kt' })
		);
		const trail = journey.within(money.byRole('navigation', { name: 'Trail' }));
		await journey.expectVisible(trail.byRole('link', { name: 'Cart.kt:4' }));
		await journey.expectVisible(trail.byRole('link', { name: 'Cart.kt:9' }));
		await journey.step('From name to name, along a trail');

		// Money.kt is not in the diff: its lines take a comment in the reader, as the diff's do.
		await journey.expectFocused(
			money.byRole('button', { name: 'Comment on or flag line 3', exact: true })
		);
		await journey.press('Shift+ArrowDown');
		await journey.press('c');
		const box = journey.within(
			money.byRole('form', { name: 'New comment on After, lines 3–4', exact: true })
		);
		await journey.expectFocused(box.byRole('textbox', { name: 'Comment', exact: true }));
		await journey.type('Say why cents are a Long.');
		await journey.press('Control+Enter');
		await journey.expectVisible(
			money.byRole('article', { name: 'Your comment on After, lines 3–4' })
		);
		await journey.step('A comment on a file the diff does not change');

		// Money's references, from the reader: the keyboard on the nearest, in the lines the Delve changes.
		await journey.activate(money.byRole('button', { name: /^Find references to / }));
		const usesDialog = journey.byRole('dialog', { name: 'References to Money' });
		const uses = journey.within(usesDialog);
		await journey.expectText(usesDialog, /Used on 9 lines in 4 files/);
		await journey.expectText(usesDialog, /Found by name/);
		await journey.expectFocused(uses.byRole('button', { name: /^Line 4 fun total\(discount/ }));
		await journey.step('A definition’s references');

		// A use outside the changes opens in the reader, a step of the trail.
		for (let line = 0; line < 4; line += 1) await journey.press('ArrowDown');
		await journey.expectFocused(uses.byRole('button', { name: /^Line 4 fun applyTo/ }));
		await journey.press('Enter');
		await journey.expectHidden(usesDialog);
		const discount = journey.within(
			journey.byRole('dialog', { name: 'src/main/kotlin/shop/Discount.kt' })
		);
		const longer = journey.within(discount.byRole('navigation', { name: 'Trail' }));
		await journey.expectVisible(longer.byRole('link', { name: 'Money.kt:3' }));
		await journey.step('A use in the file reader');

		// Back along the trail to its first step.
		await journey.activate(longer.byRole('link', { name: 'Cart.kt:4' }));
		await journey.expectVisible(inReader.byRole('button', { name: 'Back to the review' }));
		await journey.step('Back along the trail');

		// Back to the review, in one press, to the line it started from.
		await journey.activate(inReader.byRole('button', { name: 'Back to the review' }));
		await journey.expectHidden(reader);
		await journey.expectFocused(lineIn(checkout, 8, 'after'));
		await journey.step('Back to the review');

		// The draft review's list goes to that comment in the reader, a step Back returns from.
		await journey.press('v');
		const bar = journey.within(journey.byRole('region', { name: 'Your review' }));
		const list = journey.within(bar.byRole('region', { name: 'Draft comments (1)' }));
		await journey.expectVisible(
			list.byText('On a file the diff does not change: its lines open in the file reader.')
		);
		await journey.activate(
			list.byRole('button', {
				name: 'Go to its lines: src/main/kotlin/shop/Money.kt, After, lines 3–4',
				exact: true
			})
		);
		await journey.expectFocused(
			money.byRole('article', { name: 'Your comment on After, lines 3–4' })
		);
		await journey.step('Gone to it from the draft review');

		// Finished, the review's text says the file is not in the diff.
		await journey.activate(money.byRole('button', { name: 'Back to the review' }));
		const finish = journey.within(bar.byRole('region', { name: 'Finish review' }));
		await journey.activate(finish.byRole('button', { name: 'Finish and copy' }));
		await journey.expectVisible(
			finish.byText('Review 1 is finished and copied.', { exact: false })
		);
		await journey.step('In the finished review’s text');
		const copied = await journey.readClipboard();
		expect(copied).toContain(
			[
				'### src/main/kotlin/shop/Money.kt:3-4 (new, file not in the diff)',
				'```kotlin',
				'@JvmInline',
				'value class Money(val cents: Long) {',
				'```',
				'> Say why cents are a Long.'
			].join('\n')
		);

		// Finished, it is a thread of review 1, drawn under its lines in the reader, where the dock goes to it.
		await journey.activate(
			bar.byRole('button', {
				name: 'Go to the lines of the comment from review 1 on src/main/kotlin/shop/Money.kt, After, lines 3–4',
				exact: true
			})
		);
		await journey.expectFocused(
			money.byRole('article', {
				name: 'Comment from review 1, Open, on After, lines 3–4',
				exact: true
			})
		);
		await journey.step('An earlier comment, in the file reader');
		await journey.activate(money.byRole('button', { name: 'Back to the review' }));
		await journey.expectHidden(journey.byRole('dialog', { name: 'src/main/kotlin/shop/Money.kt' }));
		await journey.press('v');
		await journey.tabTo(lineIn(checkout, 8, 'after'));

		// The definition the Delve changes: to its change.
		await peekAt(journey, 'total');
		await journey.activate(
			journey
				.within(journey.byRole('dialog', { name: 'Definition of total' }))
				.byRole('button', { name: 'See the change', exact: false })
		);
		const cart = journey.within(journey.byRole('article', { name: CART }));
		await journey.expectFocused(cart.byRole('row', { name: /fun total\(discount/ }));
		await journey.step('The change the Delve makes to it');

		// A name on a removed line is looked up before the changes; the other side is a press away.
		// From the line, `g` goes to the lines first, as `c` does.
		await journey.press('g');
		await journey.expectFocused(lineIn(cart, 6, 'before'));
		await journey.press('ArrowUp');
		await journey.expectFocused(lineIn(cart, 5, 'before'));
		await peekAt(journey, 'ZERO');
		const zero = journey.byRole('dialog', { name: 'Definition of ZERO' });
		await journey.expectText(zero, /Looked up before the changes/);
		await journey.activate(
			journey.within(zero).byRole('button', { name: 'Show after the changes' })
		);
		await journey.expectVisible(
			journey.within(zero).byRole('button', { name: 'Show before the changes' })
		);
		await journey.step('A name before the changes, and the other side');

		// Escape closes the peek, the keyboard back on the line.
		await journey.press('Escape');
		await journey.expectHidden(zero);
		await journey.expectFocused(lineIn(cart, 5, 'before'));

		// applyTo is defined three times: the peek lists them, nearest first.
		for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowUp']) await journey.press(key);
		await journey.expectFocused(lineIn(cart, 6, 'after'));
		await peekAt(journey, 'applyTo');
		const applyTo = journey.byRole('dialog', { name: 'Definition of applyTo' });
		await journey.expectText(applyTo, /3 definitions of applyTo/);
		await journey.step('Several definitions');
		await journey.activate(journey.within(applyTo).byRole('button', { name: /function, line 12/ }));
		await journey.expectVisible(
			journey.within(applyTo).byRole('button', { name: 'All 3 definitions' })
		);
		await journey.press('Escape');

		// max comes from a library: the peek says so.
		await journey.tabTo(lineIn(checkout, 8, 'after'));
		await journey.press('ArrowDown');
		await journey.press('ArrowDown');
		await peekAt(journey, 'max');
		await journey.expectText(
			journey.byRole('dialog', { name: 'Definition of max' }),
			/imported from a library: kotlin\.math\.max/
		);
		await journey.step('A name with no definition');
		await journey.press('Escape');

		// A repository with more files than diff delver indexes says so.
		const many = await journey.repository('kotlin-many');
		await journey.open((await journey.command([], many)).address);
		const product = journey.within(
			journey.byRole('article', { name: 'src/main/kotlin/shop/Product12.kt' })
		);
		await journey.tabTo(lineIn(product, 1, 'before'));
		await journey.press('ArrowRight');
		for (let line = 1; line < 4; line += 1) await journey.press('ArrowDown');
		await journey.expectFocused(lineIn(product, 4, 'after'));
		await peekAt(journey, 'Product1');
		await journey.expectText(
			journey.byRole('dialog', { name: 'Definition of Product1' }),
			/more files than diff delver indexes/
		);
		await journey.step('A repository past the limit');
	});
});
