import { test } from '../support/journey.ts';
import type { Journey } from '../support/journey.ts';

// J33 Declarations changed: a Kotlin change sorted into three sections. Above
// each section's first file, under its summary, a block lists the
// declarations its lines change, drawn as a diff's lines, each with what
// became of it in words: a signature change is its old header removed over
// its new one added, lined up, a container not itself changed is a muted line
// for context, and a long list shows its first rows and "and 6 more". A row's
// line number, and its name, go to its lines; `g` on its number lists the
// names its header uses, and a type among them peeks at its definition, as
// does one in the muted line of what holds it. The
// numbers are one stop for Tab, which comes back to the one last used. A
// section of one file starts with its block closed. `total()`, whose header
// is in one section and its body in another, is listed in both, each naming
// the other. Side by side, a signature change's old header is on the left of
// its new one, on one row.

/** Sorts the shop: the discounts with total()'s new header, the cart's rest, the receipt. */
async function sortTheShop(journey: Journey, address: string): Promise<void> {
	const report = new URL(address).pathname.split('/').at(-1) ?? '';
	await journey.agentCalls([
		{
			tool: 'upsert_sections',
			args: {
				report,
				version: 1,
				sections: [
					{
						id: 'discounts',
						title: 'A cart takes a discount',
						summary: 'Discount.kt adds the discounts; total() takes one.'
					},
					{
						id: 'cart',
						title: 'The cart’s other changes',
						summary: 'total() applies the discount; count(), emptied() and add() change.'
					},
					{
						id: 'receipt',
						title: 'A receipt formats its own lines',
						summary: 'formatLine() moves into Receipt.'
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
					{ file: 'src/main/kotlin/shop/Discount.kt', section: 'discounts' },
					{ file: 'src/main/kotlin/shop/Cart.kt', lines: '+4,-4', section: 'discounts' },
					{
						file: 'src/main/kotlin/shop/Cart.kt',
						lines: '+6,+9,+11,+13,-6,-9,-11,-13',
						section: 'cart'
					},
					{ file: 'src/main/kotlin/shop/Receipt.kt', section: 'receipt' }
				]
			}
		}
	]);
}

test.describe('J33 Declarations changed', () => {
	test('the reviewer sees what a section changes, before its lines', async ({ journey }) => {
		const shop = await journey.repository('kotlin');
		const opened = await journey.command([], shop);
		await sortTheShop(journey, opened.address);
		await journey.open(opened.address);

		// total()'s signature change: its old header removed over its new one added.
		const inDiscounts = journey.byRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		const discounts = journey.within(inDiscounts);
		const wasTotal = discounts.byRole('button', {
			name: 'Signature changed: total, line 4 before',
			exact: false
		});
		const total = discounts.byRole('button', {
			name: 'Signature changed: total, line 4 after',
			exact: false
		});
		await journey.expectVisible(wasTotal);
		await journey.expectVisible(total);
		await journey.step('Declarations changed in a section');

		// A long list shows its first rows; the rest come with "and 6 more".
		await journey.activate(discounts.byRole('button', { name: 'and 6 more' }));
		await journey.expectFocused(
			discounts.byRole('button', { name: 'Added: WELCOME,', exact: false })
		);
		await journey.expectVisible(
			discounts.byRole('button', { name: 'Added: CODES,', exact: false })
		);
		await journey.step('The whole list');

		// The arrow keys move between the numbers; `g` on total()'s lists the names its new header uses.
		for (let row = 0; row < 8; row += 1) await journey.press('ArrowUp');
		await journey.expectFocused(total);
		await journey.press('g');
		const names = journey.within(
			discounts.byRole('group', { name: 'Names on line 4 after', exact: false })
		);
		await journey.expectFocused(names.byRole('button', { name: 'Discount', exact: true }));
		await journey.step('The names in a header');

		// A type named in it peeks at its definition, and Escape comes back to the number.
		await journey.press('Enter');
		const peek = journey.byRole('dialog', { name: 'Definition of Discount' });
		await journey.expectVisible(
			journey.within(peek).byText('sealed interface Discount', { exact: true })
		);
		// Its first lines come after it: the step waits for them.
		await journey.expectText(journey.within(peek).byLabel('Its first lines'), /interface Discount/);
		await journey.expectHidden(journey.within(peek).byText('files so far', { exact: false }));
		await journey.step('A type named in a header');
		await journey.press('Escape');
		await journey.expectFocused(total);

		// So does a name in what holds it, Cart, a muted line above it.
		const cartClass = discounts.byRole('button', {
			name: 'class Cart, line 3 after',
			exact: false
		});
		await journey.press('ArrowUp');
		await journey.press('ArrowUp');
		await journey.expectFocused(cartClass);
		await journey.press('g');
		const holderNames = journey.within(
			discounts.byRole('group', { name: 'Names on line 3 after', exact: false })
		);
		await journey.activate(holderNames.byRole('button', { name: 'Item', exact: true }));
		const itemPeek = journey.byRole('dialog', { name: 'Definition of Item' });
		await journey.expectText(
			journey.within(itemPeek).byLabel('Its first lines'),
			/data class Item/
		);
		await journey.expectHidden(journey.within(itemPeek).byText('files so far', { exact: false }));
		await journey.step('A name in what holds a declaration');
		await journey.press('Escape');
		await journey.expectFocused(cartClass);
		await journey.press('ArrowDown');
		await journey.press('ArrowDown');
		await journey.expectFocused(total);

		// The number goes to its lines, with the keyboard on its first line's number.
		await journey.press('Enter');
		const cartLines = journey.nth(
			journey.byRole('table', { name: 'Lines of src/main/kotlin/shop/Cart.kt' }),
			1
		);
		await journey.expectFocused(
			journey.within(cartLines).byRole('button', {
				name: 'Comment on, flag or ask about line 4, after',
				exact: false
			})
		);
		await journey.step('A row’s lines');

		// Shift+Tab comes back to the block's numbers at the one last used, and another goes to its lines.
		await journey.tabBackTo(total);
		await journey.press('ArrowDown');
		await journey.press('ArrowDown');
		const percent = discounts.byRole('button', { name: 'Added: Percent,', exact: false });
		await journey.activate(percent);
		await journey.expectFocused(
			journey
				.within(journey.byRole('table', { name: 'Lines of src/main/kotlin/shop/Discount.kt' }))
				.byRole('button', { name: 'Comment on, flag or ask about line 8, after', exact: false })
		);
		await journey.step('Another row’s lines');

		// The next section is one file, Cart.kt: its block starts closed.
		const inCart = journey.byRole('region', {
			name: 'Declarations changed in The cart’s other changes'
		});
		const cart = journey.within(inCart);
		const closed = cart.byRole('button', { name: 'Declarations changed', exact: false });
		await journey.expectState(closed, { expanded: false });
		await journey.tabTo(closed);
		await journey.step('The block of a section of one file, closed');

		// total()'s body is in it: it lists it too, and names the first section.
		await journey.press('Enter');
		await journey.expectState(closed, { expanded: true });
		await journey.expectVisible(cart.byRole('link', { name: 'also in A cart takes a discount' }));
		await journey.expectVisible(
			cart.byRole('button', { name: 'Renamed from clear: clear,', exact: false })
		);
		await journey.expectVisible(cart.byRole('button', { name: 'Removed', exact: false }));
		await journey.step('A declaration split between two sections');

		// The receipt's formatLine() moved into Receipt.
		const receipt = journey.within(
			journey.byRole('region', { name: 'Declarations changed in A receipt formats its own lines' })
		);
		const receiptBlock = receipt.byRole('button', { name: 'Declarations changed', exact: false });
		await journey.activate(receiptBlock);
		await journey.expectVisible(
			receipt.byRole('button', { name: 'Moved from the top level', exact: false })
		);
		await journey.step('A declaration moved into an object');

		// Side by side, total()'s old header is on the left of its new one, on one row.
		await journey.press('s');
		// Drawn again, the block keeps the number last used, Percent's, and the arrow keys
		// go up its side, the new, to total()'s.
		await journey.tabBackTo(percent);
		await journey.press('ArrowUp');
		await journey.press('ArrowUp');
		await journey.expectFocused(total);
		await journey.expectVisible(wasTotal);
		await journey.step('A signature change side by side');
	});
});
