import { test, usePhoneViewport } from '../support/journey.ts';
import type { Journey } from '../support/journey.ts';

usePhoneViewport();

// J33 on a phone: Declarations changed runs the page's full width, as a
// file's lines do, its heading drawn as a file's header is and saying to tap
// a state to comment, its rows gathered by file under its name, and each row
// is its header, its parameters shortened to (…), with its state at its
// right, but a signature change is shown whole, its old header over its new,
// wrapping as the diff's lines do; and a long list is folded to its first
// rows.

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

test('J33 Declarations changed on a phone: the state at the header’s right, a signature change whole', async ({
	journey
}) => {
	const shop = await journey.repository('kotlin');
	const opened = await journey.command([], shop);
	await sortTheShop(journey, opened.address);
	await journey.open(opened.address);
	const discounts = journey.within(
		journey.byRole('region', { name: 'Declarations changed in A cart takes a discount' })
	);
	await journey.expectVisible(discounts.byText('fun total(discount: Discount? = null): Money'));
	await journey.expectVisible(discounts.byText('fun total(): Money'));
	await journey.expectVisible(discounts.byText('data class Percent(…) : Discount'));
	await journey.expectVisible(discounts.byRole('button', { name: 'and 6 more' }));
	await journey.expectVisible(
		discounts.byRole('listitem', { name: 'src/main/kotlin/shop/Discount.kt', exact: true })
	);
	await journey.expectVisible(
		journey.byText('Tap a badge or the line margin to comment.', { exact: false })
	);
	await journey.expectVisible(
		discounts.byRole('button', { name: 'Signature changed: function total,', exact: false })
	);
	const reviewed = discounts.byRole('checkbox', {
		name: 'Reviewed: Declarations changed in A cart takes a discount'
	});
	await journey.expectState(reviewed, { checked: false });
	await journey.step('Declarations changed on a phone');

	const toggle = discounts.byRole('button', { name: /^Declarations changed,/ });
	await journey.expectCollapse(toggle, 'no-preference', () => journey.activate(reviewed, 'Space'));
	await journey.expectHidden(
		discounts.byRole('button', { name: 'Signature changed: function total,', exact: false })
	);
	await journey.expectState(reviewed, { checked: true });
	await journey.expectState(toggle, {
		expanded: false
	});
	await journey.step('Declarations reviewed with files still to read');
});
