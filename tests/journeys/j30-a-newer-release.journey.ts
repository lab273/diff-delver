import { expect, test, useNewerRelease } from '../support/journey.ts';

// The journey's diff delver is release 0.2.0, and the stand-in GitHub names 0.3.0.
useNewerRelease('0.2.0', '0.3.0');

// J30 A newer release: beside the build, a release says quietly that a newer
// one is out; its words open the release, a link to what it brings and the
// one command that upgrades. The person turns checking for new releases off
// there, and turns it back on from the list of Delves.
test.describe('J30 A newer release', () => {
	test('the reviewer sees that a newer release is out, reads the command that upgrades, and turns checking off and on', async ({
		journey
	}) => {
		const feature = await journey.repository('feature-branch');
		const opened = await journey.command([], feature);
		expect(opened.output).toContain('diff delver 0.3.0 is out; this is 0.2.0.');
		await journey.open(opened.address);
		await journey.expectVisible(
			journey.byRole('heading', { level: 1, name: 'discounts compared with main' })
		);
		const words = journey.byRole('button', { name: 'diff delver 0.3.0 is out', exact: true });
		await journey.expectVisible(words);
		await journey.step('A newer release beside the build');

		// Its words open which release it is and the one command that upgrades.
		await journey.activate(words);
		const dialog = journey.within(journey.byRole('dialog', { name: 'diff delver 0.3.0 is out' }));
		await journey.expectVisible(
			dialog.byText('This is diff delver 0.2.0. To move to 0.3.0, run this in a terminal:')
		);
		await journey.expectText(
			dialog.byRole('code'),
			'npx https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz upgrade'
		);
		await journey.expectVisible(dialog.byRole('link', { name: 'What 0.3.0 brings, on GitHub' }));
		const checking = dialog.byRole('checkbox', { name: 'Check for new releases' });
		await journey.expectState(checking, { checked: true });
		await journey.step('The release and the command that upgrades');

		// Turned off, the words beside the build go, and the dialog says how to turn it on again.
		await journey.activate(checking, 'Space');
		await journey.expectState(checking, { checked: false });
		await journey.expectVisible(
			dialog.byText(
				'diff delver no longer asks GitHub about new releases. The page Your Delves offers to turn it on again.'
			)
		);
		await journey.expectHidden(words);
		await journey.step('Checking for new releases turned off');
		// The words that opened it are gone: closed, the keyboard is on the bar's More button.
		await journey.press('Escape');
		const more = journey.byRole('button', { name: 'More', exact: true });
		await journey.expectFocused(more);

		// The list of Delves offers to check again.
		await journey.pickInMenu(more, journey.byRole('menuitem', { name: 'Your Delves' }));
		await journey.expectVisible(journey.byRole('heading', { level: 1, name: 'Your Delves' }));
		const offer = journey.within(journey.byRole('main'));
		await journey.expectVisible(offer.byText('diff delver does not check for new releases.'));
		await journey.step('The offer to check again on Your Delves');

		// Turned on again, the words are back, and the keyboard is on them, since the offer has gone.
		await journey.activate(offer.byRole('button', { name: 'Check once a day' }));
		await journey.expectFocused(
			journey.byRole('button', { name: 'diff delver 0.3.0 is out', exact: true })
		);
		await journey.expectHidden(offer.byText('diff delver does not check for new releases.'));
		await journey.step('Checking for new releases again');
	});
});
