import { test } from '../support/journey.ts';
import type { Journey } from '../support/journey.ts';

// J33 Declarations changed: a Kotlin change sorted into three sections. At
// the head of each section, under its summary, a panel drawn as a file is,
// its heading like a file's header with its count at the right, lists the
// declarations it changes in the order they are read, gathered by file under
// its name, each with its header as code first and its state, on a chip, at
// the right: total()'s signature change is its old header removed over its
// new one added, lined up, under the muted class Cart that holds it; then
// Discount.kt's, all added, one run tagged once, a long list showing its
// first rows and "and 6 more". Start reviewing reads the
// first section's summary and then its panel, a step listed in the outline and
// counted in what is left to read until it is gone on from. `g` on a row's
// chip lists the names its header uses, and a type among them peeks at its
// definition, as does one in what holds it. The chip is the row's control:
// Space opens the menu under the row, whose Comment writes a comment on the
// lines its header is on, drawn under the row and, in the diff, under those
// lines, where Enter on the chip goes. The chips are one stop for Tab, which
// comes back to the one last used. A section of one file starts with its
// panel folded. total(), whose header is in one section and its body in
// another, is listed in both, naming neither. Hidden by View, the
// panels are gone.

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

		// Start reviewing reads the section's summary, then its panel: a step of its own, listed in
		// the outline under the section, before its files, and counted in what is left to read.
		const outline = journey.byRole('complementary', { name: 'Outline' });
		await journey.activate(journey.byRole('button', { name: /^Start reviewing/ }));
		await journey.expectFocused(
			journey.byRole('region', { name: 'Agent summary: A cart takes a discount' })
		);
		const inDiscounts = journey.byRole('region', {
			name: 'Declarations changed in A cart takes a discount'
		});
		// The list joins the reading order only once the declarations have arrived.
		await journey.expectVisible(inDiscounts);
		await journey.press('n');
		const discounts = journey.within(inDiscounts);
		await journey.expectFocused(inDiscounts);
		await journey.expectVisible(
			journey
				.within(outline)
				.byText('Left to read: 41 changes, 2 summaries, 1 list of declarations', { exact: true })
		);
		await journey.expectVisible(
			journey.within(outline).byRole('link', { name: 'Declarations changed, not read' })
		);

		// total()'s signature change, first as the section reads Cart.kt first, under the class that holds it.
		const total = discounts.byRole('button', {
			name: 'Signature changed: function total, in src/main/kotlin/shop/Cart.kt. Comment on, flag or ask about it'
		});
		await journey.expectVisible(total);
		await journey.expectVisible(discounts.byText('fun total(): Money', { exact: true }));
		await journey.expectVisible(
			discounts.byText('fun total(discount: Discount? = null): Money', { exact: true })
		);
		await journey.expectVisible(
			discounts.byText('in the order you will read them; press a state to comment')
		);
		// Each file named once, over its rows.
		await journey.expectVisible(
			discounts.byRole('listitem', { name: 'src/main/kotlin/shop/Cart.kt', exact: true })
		);
		await journey.expectVisible(
			discounts.byRole('listitem', { name: 'src/main/kotlin/shop/Discount.kt', exact: true })
		);
		await journey.step('Declarations changed in a section');

		// A long list shows its first rows; the rest come with "and 6 more".
		await journey.activate(discounts.byRole('button', { name: 'and 6 more' }));
		await journey.expectFocused(
			discounts.byRole('button', { name: 'Added: property WELCOME,', exact: false })
		);
		await journey.expectVisible(
			discounts.byRole('button', { name: 'Added: property CODES,', exact: false })
		);
		await journey.step('The whole list');

		// The arrow keys move between the chips; `g` on total()'s lists the names its headers use.
		await journey.press('Home');
		await journey.press('ArrowDown');
		await journey.expectFocused(total);
		await journey.press('g');
		const names = journey.within(
			discounts.byRole('group', { name: 'Names in the header of total', exact: false })
		);
		await journey.expectFocused(names.byRole('button', { name: 'Discount', exact: true }));
		await journey.step('The names in a header');

		// A type named in it peeks at its definition, and Escape comes back to the chip.
		await journey.press('Enter');
		const peek = journey.byRole('dialog', { name: 'Definition of Discount' });
		await journey.expectVisible(
			journey.within(peek).byText('sealed interface Discount', { exact: true })
		);
		// Its first lines come after it: the step waits for them.
		await journey.expectText(
			journey.within(peek).byLabel('Definition and surrounding code'),
			/interface Discount/
		);
		await journey.expectHidden(journey.within(peek).byText('files so far', { exact: false }));
		await journey.step('A type named in a header');
		await journey.press('Escape');
		await journey.expectFocused(total);

		// So does a name in what holds it, Cart, the muted row above it.
		const cartClass = discounts.byRole('link', {
			name: 'class Cart, which holds what follows, in src/main/kotlin/shop/Cart.kt. Go to its lines'
		});
		await journey.press('ArrowUp');
		await journey.expectFocused(cartClass);
		await journey.press('g');
		const holderNames = journey.within(
			discounts.byRole('group', { name: 'Names in the header of Cart', exact: false })
		);
		await journey.activate(holderNames.byRole('button', { name: 'Item', exact: true }));
		const itemPeek = journey.byRole('dialog', { name: 'Definition of Item' });
		await journey.expectText(
			journey.within(itemPeek).byLabel('Definition and surrounding code'),
			/data class Item/
		);
		await journey.expectHidden(journey.within(itemPeek).byText('files so far', { exact: false }));
		await journey.step('A name in what holds a declaration');
		await journey.press('Escape');
		await journey.expectFocused(cartClass);
		await journey.press('ArrowDown');
		await journey.expectFocused(total);

		// The chip is the row's control: Enter, as on a line's number, opens the menu under the row.
		await journey.press('Enter');
		const menu = journey.within(
			discounts.byRole('group', { name: 'function total: comment, flag or ask' })
		);
		await journey.expectFocused(menu.byRole('button', { name: 'Comment on function total' }));
		await journey.expectVisible(
			menu.byRole('button', { name: 'Show the change to function total' })
		);
		await journey.step('A declaration’s menu');

		// Comment writes on the lines its header is on, in a box under the row.
		await journey.press('Enter');
		const box = journey.within(
			discounts.byRole('form', {
				name: 'New comment on After, line 4, on the lines of fun total(…): Money',
				exact: true
			})
		);
		await journey.expectFocused(box.byRole('textbox', { name: 'Comment' }));
		await journey.expectVisible(box.byText('fun total(…): Money', { exact: true }));
		await journey.type('Does every caller want no discount by default?');
		await journey.step('A comment on a declaration');
		await journey.press('Control+Enter');
		const comment = { name: 'Your comment on After, line 4', exact: true } as const;
		await journey.expectVisible(discounts.byRole('article', comment));
		await journey.expectFocused(total);
		await journey.step('A declaration’s comment');

		// Show the change, in its menu, goes to its lines, with the keyboard on its first changed
		// line's number, the comment under them.
		await journey.press('Enter');
		await journey.activate(menu.byRole('button', { name: 'Show the change to function total' }));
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
		await journey.expectVisible(journey.within(cartLines).byRole('article', comment));
		// Gone on from, the panel counts as read.
		await journey.expectVisible(
			journey.within(outline).byRole('link', { name: 'Declarations changed, read' })
		);
		await journey.expectVisible(
			journey.within(outline).byText('Left to read: 41 changes, 2 summaries', { exact: true })
		);
		await journey.step('A row’s lines');

		// Shift+Tab comes back to the panel's chips at the one last used, and another's menu goes to its lines.
		await journey.tabBackTo(total);
		await journey.press('ArrowDown');
		await journey.press('ArrowDown');
		const percent = discounts.byRole('button', { name: 'Added: class Percent,', exact: false });
		await journey.expectFocused(percent);
		await journey.press('Space');
		await journey.activate(
			journey
				.within(discounts.byRole('group', { name: 'class Percent: comment, flag or ask' }))
				.byRole('button', { name: 'Show the change to class Percent' })
		);
		await journey.expectFocused(
			journey
				.within(journey.byRole('table', { name: 'Lines of src/main/kotlin/shop/Discount.kt' }))
				.byRole('button', { name: 'Comment on, flag or ask about line 8, after', exact: false })
		);
		await journey.step('Another row’s lines');

		// The next section is one file, Cart.kt: its panel starts folded, still counting its rows.
		const inCart = journey.byRole('region', {
			name: 'Declarations changed in The cart’s other changes'
		});
		const cart = journey.within(inCart);
		const folded = cart.byRole('button', { name: 'Declarations changed', exact: false });
		await journey.expectState(folded, { expanded: false });
		await journey.tabTo(folded);
		await journey.step('The panel of a section of one file, folded');

		// total()'s body is in it: it lists it too, as the first section does, naming neither.
		await journey.press('Enter');
		await journey.expectState(folded, { expanded: true });
		await journey.press('Tab');
		await journey.expectFocused(cart.byRole('link', { name: 'class Cart,', exact: false }));
		await journey.press('ArrowDown');
		await journey.expectFocused(
			cart.byRole('button', { name: 'Signature changed: function total,', exact: false })
		);
		await journey.expectHidden(cart.byRole('link', { name: 'also in', exact: false }));
		await journey.expectVisible(
			cart.byRole('button', { name: 'Renamed from clear: function emptied,', exact: false })
		);
		await journey.expectVisible(cart.byRole('button', { name: 'Removed:', exact: false }));
		await journey.step('A declaration split between two sections');

		// The receipt's formatLine() moved into Receipt.
		const receipt = journey.within(
			journey.byRole('region', { name: 'Declarations changed in A receipt formats its own lines' })
		);
		const receiptPanel = receipt.byRole('button', { name: 'Declarations changed', exact: false });
		await journey.activate(receiptPanel);
		await journey.expectVisible(
			receipt.byRole('button', { name: 'Moved from the top level', exact: false })
		);
		await journey.step('A declaration moved into an object');

		// Hidden by View, every panel is gone.
		const view = journey.byRole('button', { name: /^View/ });
		const shown = journey.byRole('menuitemcheckbox', { name: 'Show Declarations changed' });
		await journey.pickInMenu(view, shown);
		await journey.expectState(shown, { checked: false });
		await journey.press('Escape');
		await journey.expectHidden(inDiscounts);
		await journey.expectHidden(inCart);
		await journey.step('Declarations changed hidden');
	});
});
