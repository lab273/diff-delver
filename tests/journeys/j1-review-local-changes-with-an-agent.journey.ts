import { expect, test } from '../support/journey.ts';

// J1 Review local changes with an agent: an agent sorts the person's
// uncommitted changes, the person reads them section by section, ticks a file,
// comments on lines, reads what finishing will hand over, and finishes the
// review with one press, which copies it. The agent then reads the same review
// from diff delver with get_review. Keyboard only.
test.describe('J1 Review local changes with an agent', () => {
	test('the reviewer comments, finishes and copies the review, and the agent reads it back', async ({
		journey
	}) => {
		const shop = await journey.repository('shop');
		const opened = await journey.command([], shop);
		const report = new URL(opened.address).pathname.split('/').at(-1) ?? '';
		await journey.agentCalls([
			{
				tool: 'upsert_sections',
				args: {
					report,
					version: 1,
					sections: [
						// Keep the declaration header below the outline's reading line at Home.
						{
							id: 'discounts',
							title: 'A cart total can take a discount',
							summary: 'The cart applies a percentage discount for a valid code.'
						},
						{ id: 'checkout', title: 'Checkout asks for a code' }
					]
				}
			},
			{
				tool: 'assign',
				args: {
					report,
					version: 1,
					items: [
						{ file: 'src/discount.ts', section: 'discounts' },
						{ file: 'src/cart.ts', section: 'discounts' },
						{ file: 'src/checkout.ts', section: 'checkout' }
					]
				}
			}
		]);
		await journey.open(opened.address);
		const firstSection = journey.byRole('heading', {
			level: 2,
			name: 'A cart total can take a discount'
		});
		await journey.expectVisible(firstSection);

		// The person reads the first section, ticks a file and comments on a line of another.
		await journey.activate(journey.byRole('checkbox', { name: 'Reviewed: src/cart.ts' }), 'Space');
		const discount = journey.within(journey.byRole('article', { name: 'src/discount.ts' }));
		await journey.activate(
			discount.byRole('button', {
				name: 'Comment on, flag or ask about line 1, after',
				exact: true
			})
		);
		// The menu under the line: Comment, or Flag.
		await journey.activate(
			journey.byRole('button', { name: 'Comment on After, line 1', exact: true })
		);
		const box = journey.within(
			journey.byRole('form', { name: 'New comment on After, line 1', exact: true })
		);
		await journey.expectFocused(box.byRole('textbox', { name: 'Comment', exact: true }));
		await journey.type('Read the codes from settings, not from the code.');
		await journey.activate(box.byRole('button', { name: 'Save comment', exact: true }));
		const bar = journey.within(journey.byRole('region', { name: 'Your review' }));
		await journey.expectVisible(bar.byText('1 comment', { exact: true }));

		// Tabbing past checkout scrolls the diff. Return to the top before opening
		// the panel so removing the inline draft cannot shift the viewport.
		await journey.tabTo(bar.byRole('button', { name: 'Your review', exact: true }));
		await journey.scroll('Home');
		await journey.expectInView(firstSection);

		// What finishing will hand over can be read first, in the draft at the foot of the page.
		await journey.activate(bar.byRole('button', { name: 'Finish review', exact: true }));
		const finish = journey.within(journey.byRole('region', { name: 'Finish review' }));
		await journey.expectVisible(finish.byText('Review 1 includes 1 comment.', { exact: false }));
		await journey.activate(finish.byRole('button', { name: 'Preview clipboard text' }));
		const preview = finish.byRole('region', { name: 'What will be copied' });
		await journey.expectText(preview, '### src/discount.ts:1 (new)');
		await journey.expectText(preview, 'Read the codes from settings, not from the code.');
		await journey.step('What finishing will hand over');

		// One press finishes it and copies it.
		await journey.tabBackTo(finish.byRole('button', { name: 'Finish and copy' }));
		await journey.press('Enter');
		await journey.expectVisible(finish.byText('Review 1 finished and copied.', { exact: false }));
		await journey.expectFocused(finish.byRole('button', { name: 'Copy review 1' }));
		await journey.expectVisible(bar.byRole('heading', { name: 'Draft comments (0)' }));
		// Review 1 marks this version: finishing an empty draft here would add nothing.
		await journey.expectVisible(finish.byText('No pending comments.'));
		await journey.expectHidden(finish.byRole('button', { name: 'Finish review', exact: true }));
		const copied = await journey.readClipboard();
		expect(copied).toContain('# Review 1 of Uncommitted changes in shop\n');
		expect(copied).toContain(
			[
				'### src/discount.ts:1 (new)',
				'```typescript',
				'const CODES: Record<string, number> = { SPRING: 0.1, LOYAL: 0.15 };',
				'```',
				'> Read the codes from settings, not from the code.'
			].join('\n')
		);
		expect(copied).not.toContain('Not reviewed');
		await journey.step('The review finished and copied');

		// The agent reads exactly what was copied.
		const answer = await journey.agentCall('get_review', { report });
		expect(answer).toContain(
			`----- The review starts here -----\n${copied.replace(/\n$/, '')}\n----- The review ends here -----`
		);

		// It can be copied again, and read as it was handed over.
		await journey.activate(finish.byRole('button', { name: 'Show review 1' }));
		await journey.expectText(
			finish.byRole('region', { name: 'Review 1 as it was copied' }),
			'Read the codes from settings, not from the code.'
		);
		await journey.step('A finished review, read again');
	});
});
