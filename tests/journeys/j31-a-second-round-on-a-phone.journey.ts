import { CHECKOUT_CHANGED, test, usePhoneViewport } from '../support/journey.ts';

usePhoneViewport();

/** The discount as the author leaves it after review 1: a code nobody knows changes nothing. */
const DISCOUNT_ANSWERED = [
	'const CODES: Record<string, number> = { SPRING: 0.1, LOYAL: 0.15 };',
	'',
	'export function discount(sum: number, code: string): number {',
	'\treturn code in CODES ? sum * (1 - (CODES[code] ?? 0)) : sum;',
	'}'
];

/**
 * The checkout as the author leaves it after review 1: the summary no longer
 * names the code, as it was before these changes, with a line that says why.
 */
const CHECKOUT_PUT_BACK = CHECKOUT_CHANGED.flatMap((line, i) =>
	i === 19
		? ['\t// The receipt says which code was used once it has room for it.']
		: i === 20
			? ['\treturn `${items}, ${sum.toFixed(2)}`;']
			: [line]
);

// J31 A second round on a phone: at 390 px, the reviewer finishes review 1
// with a comment, the author answers it and puts a line of the checkout back
// as it was, and the reviewer comes back on the phone. The lines new since
// version 1 are marked on their markers, which take the place of the numbers
// a phone hides, with the earlier comment under its line; the changes since
// review 1 mark the line put back on its marker; and the reviewer replies to
// the earlier comment. Keyboard only.
test.describe('J31 A second round on a phone', () => {
	test('the reviewer sees new and put-back lines marked on their markers and replies to an earlier comment', async ({
		journey
	}) => {
		const shop = await journey.repository('shop');
		const opened = await journey.command([], shop);
		await journey.open(opened.address);
		const discount = journey.within(journey.byRole('article', { name: 'src/discount.ts' }));
		const checkout = journey.within(journey.byRole('article', { name: 'src/checkout.ts' }));
		const dock = journey.within(journey.byRole('region', { name: 'Your review' }));
		const finish = journey.within(journey.byRole('region', { name: 'Finish review' }));

		// Review 1: a comment on the line that applies a code.
		const lineButton = (line: number) =>
			discount.byRole('button', {
				name: `Comment on, flag or ask about line ${String(line)}, after`,
				exact: true
			});
		await journey.tabTo(lineButton(1));
		for (let at = 1; at < 4; at += 1) await journey.press('ArrowDown');
		await journey.expectFocused(lineButton(4));
		await journey.press('Enter');
		await journey.activate(
			journey.byRole('button', { name: 'Comment on After, line 4', exact: true })
		);
		await journey.type('What happens with a code nobody knows?');
		await journey.press('Control+Enter');
		await journey.expectVisible(
			discount.byText('What happens with a code nobody knows?', { exact: true })
		);
		// On a phone the dock's line offers the next step; finishing is in it, opened.
		const toggle = dock.byRole('button', { name: 'Your review', exact: true });
		await journey.activate(toggle);
		await journey.expectState(toggle, { expanded: true });
		await journey.activate(finish.byRole('button', { name: 'Finish and copy', exact: true }));
		await journey.expectVisible(
			finish.byText('Review 1 is finished and copied.', { exact: false })
		);
		await journey.activate(toggle);
		await journey.expectHidden(finish.byRole('button', { name: 'Finish and copy', exact: true }));

		// The author answers the comment, and the checkout's summary no longer names the
		// code, as before these changes; the reviewer updates.
		await journey.editFile(shop, 'src/discount.ts', `${DISCOUNT_ANSWERED.join('\n')}\n`);
		await journey.editFile(shop, 'src/checkout.ts', `${CHECKOUT_PUT_BACK.join('\n')}\n`);
		await journey.returnToPage();
		await journey.activate(journey.byRole('button', { name: 'Update', exact: true }));
		await journey.expectFocused(
			journey.byRole('heading', { name: 'Updated to version 2 just now' })
		);

		// `p` goes to the earlier comment, under the line the author rewrote,
		// whose marker says it is new since version 1.
		await journey.press('p');
		const earlier = journey.byRole('article', {
			name: 'Comment from review 1, Code changed since, on After, line 4'
		});
		await journey.expectFocused(earlier);
		await journey.expectVisible(
			discount.byRole('button', {
				name: 'Comment on, flag or ask about line 4, after, new since version 1',
				exact: true
			})
		);
		await journey.step('Lines new since version 1, marked on their markers');

		// The changes since review 1: the summary's line is put back as it was,
		// marked on its marker, beside the line new since then.
		await journey.press('C');
		await journey.expectVisible(journey.byRole('region', { name: 'Changes since review 1' }));
		await journey.press('k');
		const checkoutToggle = journey.byRole('button', { name: 'src/checkout.ts', exact: true });
		await journey.expectFocused(checkoutToggle);
		// Read down to the next file before coming back, so the phone's bar
		// has drawn in before the screenshot of the checkout file.
		await journey.press('j');
		await journey.expectFocused(
			discount.byRole('button', { name: 'src/discount.ts', exact: true })
		);
		await journey.press('k');
		await journey.expectFocused(checkoutToggle);
		await journey.expectVisible(
			checkout.byRole('button', {
				name: 'Comment on, flag or ask about line 21, now, as before: put back as it was before these changes',
				exact: true
			})
		);
		await journey.expectVisible(
			checkout.byText(
				'The line marked “=” is put back as it was before these changes, so there is nothing to tick.',
				{ exact: true }
			)
		);
		await journey.step('A line put back as before, in the changes since review 1');

		// `p` goes back to the earlier comment, which the reviewer replies to.
		await journey.press('p');
		await journey.expectFocused(earlier);
		await journey.activate(
			journey.within(earlier).byRole('button', {
				name: 'Reply to the comment from review 1 on After, line 4',
				exact: true
			})
		);
		await journey.expectFocused(
			journey.within(earlier).byRole('textbox', { name: 'Your reply', exact: true })
		);
		await journey.type('Thanks, that answers it.');
		await journey.step('Replying to an earlier comment on a phone');
		await journey.press('Control+Enter');
		await journey.expectVisible(
			journey
				.within(earlier)
				.byRole('article', { name: 'Your reply on After, line 4', exact: true })
		);
		await journey.expectFocused(earlier);
		await journey.step('The reply saved');
	});
});
