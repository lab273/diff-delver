import { expect, test } from '../support/journey.ts';

// J19 Move between Delves: with Delves of three repositories, more than a
// handful, the reviewer finds one by name in the panel that lists the others
// and goes to it, opens the choose page for the Delve's repository from the
// panel and opens a branch there, and gets to the list from the header, where
// each repository offers the same way to open something new. No terminal
// after the Delves exist, and the keyboard only.
test.describe('J19 Move between Delves', () => {
	test('the reviewer switches Delves and opens something new without leaving the browser', async ({
		journey
	}) => {
		const shop = await journey.repository('history');
		const reading = await journey.repository('reading');
		const assorted = await journey.repository('assorted');
		await journey.command(['open', 'HEAD~2'], shop);
		await journey.command(['open', 'main'], shop);
		await journey.command(['open', 'origin/main'], shop);
		await journey.command(['open', 'HEAD'], shop);
		await journey.command([], reading);
		await journey.command([], assorted);
		const opened = await journey.command(['open', 'HEAD~1'], shop);
		await journey.open(opened.address);
		// Each commit is named by its short id and subject, so Delves of one repository read apart.
		const first = /^Commit [0-9a-f]{7}: “Apply discounts at checkout”$/;
		await journey.expectVisible(journey.byRole('heading', { level: 1, name: first }));

		// One key opens the panel, from anywhere on the page: the other Delves, most recently
		// active first, and the way to open something new in this Delve's repository. With
		// more than a handful, the box to find one by name is there and has the focus.
		await journey.press('d');
		const panel = journey.byRole('dialog', { name: 'Open another Delve' });
		const others = journey.within(panel).byRole('list', { name: 'Your other Delves' });
		const find = journey.within(panel).byRole('searchbox', { name: 'Find a Delve by name' });
		await journey.expectFocused(find);
		await journey.expectText(others, /Commit [0-9a-f]{7}: “Add a discount rate”/);
		await journey.expectVisible(
			journey.within(panel).byRole('link', { name: 'Choose commits or a branch in shop' })
		);
		await journey.step('The other Delves, from a Delve');

		// Typing part of a name, or of a repository's, narrows the list.
		await journey.type('read');
		await journey.expectText(journey.within(panel).byRole('status'), '1 Delve found');
		await journey.expectVisible(
			journey.within(others).byRole('link', { name: 'Uncommitted changes' })
		);
		await journey.expectHidden(
			journey.within(others).byRole('link', { name: /“Add a discount rate”$/ })
		);
		await journey.step('A Delve found by name');

		// Escape puts it away; the Delve's title opens it again, with the box empty.
		await journey.press('Escape');
		await journey.expectHidden(panel);
		const another = journey.byRole('button', { name: first });
		await journey.activate(another);
		await journey.expectFocused(find);
		await journey.type('which code');
		const second = /^Commit [0-9a-f]{7}: “Say which code was used”$/;
		await journey.activate(journey.within(panel).byRole('link', { name: second }));
		await journey.expectVisible(journey.byRole('heading', { level: 1, name: second }));
		await journey.expectHidden(panel);
		await journey.step('Another Delve, opened from the panel');

		// Something new in this repository: the choose page, from the same panel.
		await journey.activate(journey.byRole('button', { name: second }));
		await journey.activate(
			journey.within(panel).byRole('link', { name: 'Choose commits or a branch in shop' })
		);
		await journey.expectVisible(
			journey.byRole('heading', { level: 1, name: 'Choose what to review in shop' })
		);
		await journey.activate(
			journey.byRole('button', {
				name: 'Review the whole branch: 3 commits, compared with origin/main'
			})
		);
		await journey.expectVisible(
			journey.byRole('heading', { level: 1, name: 'discounts compared with origin/main' })
		);
		await journey.step('A branch opened from the choose page');

		// The header leads to the list, which offers the same for each repository.
		await journey.activate(journey.byRole('link', { name: 'diff delver' }));
		await journey.expectVisible(journey.byRole('heading', { level: 1, name: 'Your Delves' }));
		const more = journey.byRole('region', { name: 'Open something else' });
		await journey.expectVisible(
			journey.within(more).byRole('link', { name: 'Choose commits or a branch in shop' })
		);
		const forReading = journey
			.within(more)
			.byRole('link', { name: 'Choose commits or a branch in reading' });
		expect(await journey.destinationOf(forReading)).toMatch(/^\/choose\?directory=/);
		await journey.step('The list, with a way to open something new in each repository');

		// Another repository whose folder is also called shop: each Delve of either then says
		// which folder it is in, since the name no longer does.
		const namesake = await journey.repository('shop');
		await journey.command([], namesake);
		await journey.inAnotherTab('/', async (tab) => {
			const delves = tab.byRole('list', { name: 'Your Delves' });
			await tab.expectText(delves, /Uncommitted changes\s+shop \(\/.*\/shop\)/);
			await tab.expectText(
				delves,
				/Commit [0-9a-f]{7}: “Apply discounts at checkout”\s+shop \(\/.*\/shop\)/
			);
			await tab.expectText(delves, /Uncommitted changes\s+reading\s+Last active/);
			await tab.step('Repositories with the same name told apart by folder');
		});
	});
});
