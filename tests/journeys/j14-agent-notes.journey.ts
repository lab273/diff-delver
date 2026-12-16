import { expect, test } from '../support/journey.ts';

// J14 Agent notes: the agent points at lines with add_notes. Each note is drawn
// at its lines as an agent note, after the reviewer's own; `a` hides them all
// and shows them again; one is dismissed with a press and brought back; one is
// promoted into the review as a comment of the reviewer's own, and only that
// one is in the review finished. After an update the notes whose lines did not
// change are still there, as the reviewer left them. Keyboard only.
test.describe('J14 Agent notes', () => {
	test('the reviewer hides the notes, dismisses one and promotes one into the review', async ({
		journey
	}) => {
		const shop = await journey.repository('shop');
		const opened = await journey.command([], shop);
		const report = new URL(opened.address).pathname.split('/').at(-1);
		const notes = [
			{
				label: 'possible bug',
				file: 'src/discount.ts',
				lines: '+4',
				text: 'A code that is not in `CODES` gives no discount and says nothing: should it be refused?'
			},
			{
				label: 'info',
				file: 'src/discount.ts',
				lines: '+1',
				text: 'Codes are fixed here; nothing reads them from settings.'
			},
			{
				label: 'question',
				file: 'src/cart.ts',
				lines: '+6',
				text: 'Is the discount meant to apply before rounding?'
			}
		];
		await journey.agentCall('add_notes', { report, version: 1, notes });
		await journey.open(opened.address);

		const discount = journey.within(journey.byRole('article', { name: 'src/discount.ts' }));
		const cart = journey.within(journey.byRole('article', { name: 'src/cart.ts' }));
		const summary = journey.within(journey.byRole('region', { name: 'Agent notes' }));
		const bar = journey.within(journey.byRole('region', { name: 'Your review' }));
		const bug = discount.byRole('article', { name: 'Agent note on After, line 4: Possible bug' });
		const info = discount.byRole('article', { name: 'Agent note on After, line 1: Info' });
		const question = cart.byRole('article', { name: 'Agent note on After, line 6: Question' });

		await journey.expectVisible(bar.byText('3 agent notes waiting', { exact: true }));
		await journey.expectVisible(
			journey.within(bug).byText('should it be refused?', { exact: false })
		);
		await journey.expectVisible(question);
		await journey.step('Agent notes at their lines');

		// `a` hides every note at once; they are still counted. `a` again shows them.
		await journey.press('a');
		await journey.expectHidden(bug);
		await journey.expectHidden(question);
		await journey.expectVisible(
			journey.byRole('button', { name: 'View: filtered, agent notes hidden' })
		);
		await journey.expectVisible(bar.byText('3 agent notes waiting', { exact: true }));
		await journey.step('Agent notes hidden');
		await journey.press('a');
		await journey.expectVisible(bug);

		// One is dismissed with a press, and brought back from the dock.
		const dismissInfo = journey
			.within(info)
			.byRole('button', { name: 'Dismiss the agent note on After, line 1, info' });
		await journey.tabBackTo(dismissInfo);
		await journey.press('Enter');
		await journey.expectHidden(info);
		await journey.expectVisible(bar.byText('2 agent notes waiting', { exact: true }));
		await journey.step('A note dismissed');
		const toggle = bar.byRole('button', { name: 'Your review', exact: true });
		await journey.activate(toggle);
		await journey.expectVisible(summary.byText('2 notes waiting, 1 dismissed', { exact: false }));
		await journey.activate(summary.byRole('button', { name: 'Bring back dismissed notes' }));
		await journey.expectVisible(info);
		await journey.expectVisible(bar.byText('3 agent notes waiting', { exact: true }));
		await journey.expectFocused(summary.byRole('heading', { name: 'Agent notes' }));
		await journey.step('Dismissed notes brought back from the dock');
		await journey.press('Escape');
		await journey.expectState(toggle, { expanded: false });
		await journey.tabBackTo(dismissInfo);
		await journey.press('Enter');
		await journey.expectHidden(info);

		// Promoted, a note becomes a comment of the reviewer's own, quoting the agent.
		await journey.activate(
			journey.within(bug).byRole('button', {
				name: 'Promote the agent note on After, line 4, possible bug, to your review'
			})
		);
		const promoted = journey.within(
			discount.byRole('article', { name: 'Your comment on After, line 4' })
		);
		await journey.expectVisible(
			promoted.byText('From an agent note (possible bug):', { exact: false })
		);
		await journey.expectHidden(bug);
		await journey.expectVisible(bar.byText('1 comment', { exact: true }));
		await journey.expectVisible(bar.byText('1 agent note waiting', { exact: true }));
		await journey.step('A note promoted into the review');

		// Finished, the review holds the promoted note and none of the others.
		await journey.activate(bar.byRole('button', { name: 'Finish review', exact: true }));
		const finish = journey.within(journey.byRole('region', { name: 'Finish review' }));
		await journey.activate(finish.byRole('button', { name: 'Finish and copy', exact: true }));
		await journey.expectVisible(
			finish.byText('Review 1 is finished and copied.', { exact: false })
		);
		const copied = await journey.readClipboard();
		expect(copied).toContain('### src/discount.ts:4 (new)');
		expect(copied).toContain('> From an agent note (possible bug):');
		expect(copied).toContain('should it be refused?');
		expect(copied).not.toContain('apply before rounding');
		expect(copied).not.toContain('nothing reads them from settings');
		// The page reads the review again: the comment leaves the draft, becoming a thread of review 1,
		// and the page, keeping the reader's place, brings the file's lines back above the open review.
		await journey.expectHidden(
			discount.byRole('article', { name: 'Your comment on After, line 4' })
		);
		await journey.expectVisible(bar.byText('1 earlier comment open', { exact: true }));
		await journey.expectUncovered(discount.byRole('row', { name: /const CODES/ }));
		await journey.step('The review finished with the promoted note');

		// The author changes another file and the reviewer updates. The notes whose lines did
		// not change come to version 2 as the reviewer left them: the question still waits at
		// its lines, the dismissed note stays dismissed, the promoted one is not drawn again.
		await journey.editFile(shop, 'README.md', '# Shop\n\nA small shop, with discount codes.\n');
		await journey.returnToPage();
		await journey.activate(journey.byRole('button', { name: 'Update', exact: true }));
		await journey.expectFocused(
			journey.byRole('heading', { name: 'Updated to version 2 just now' })
		);
		await journey.expectVisible(question);
		await journey.expectHidden(info);
		await journey.expectHidden(bug);
		await journey.expectVisible(bar.byText('1 agent note waiting', { exact: true }));
		await journey.expectVisible(
			summary.byText('1 note waiting, 1 dismissed, 1 promoted.', { exact: false })
		);
		// With the dock put away, the keyboard goes back to the question at its lines.
		await journey.tabBackTo(toggle);
		await journey.press('Enter');
		await journey.expectState(toggle, { expanded: false });
		await journey.tabBackTo(
			journey
				.within(question)
				.byRole('button', { name: 'Dismiss the agent note on After, line 6, question' })
		);
		await journey.step('The notes carried to version 2');

		// The agent writing the same notes again on version 2 brings none of them back.
		const resent = await journey.agentCall('add_notes', { report, version: 2, notes });
		expect(resent).toContain('Added no notes. 3 notes were on version 2 already');
	});
});
