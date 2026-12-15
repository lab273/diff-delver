import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// J19 moves between Delves that are all open, readable and in folders that are
// still there. Here the panel and the list meet the others: a closed Delve, a
// damaged one, a Delve with something written and not saved, and a repository
// whose folder is gone.
test('the panel lists a closed Delve and marks one with words not saved, leaves a damaged one out, and the list says a folder is gone', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	const release = Promise.withResolvers<undefined>();
	try {
		const idOf = (address: string) => new URL(address).pathname.split('/')[2] ?? '';
		const ready = (on: Page) => expect(on.locator('html[data-ready]')).toBeAttached();
		const shop = await world.repository('shop');
		const assorted = await world.repository('assorted');
		const reading = await world.repository('reading');
		const closed = await world.command([], shop);
		const damaged = await world.command(['open', 'HEAD'], shop);
		await world.command([], assorted);
		const writing = await world.command([], reading);

		// One Delve closed, as its page closes it.
		await page.goto(closed.address);
		await ready(page);
		const status = await page.evaluate(
			async (to) =>
				(
					await fetch(to, {
						method: 'POST',
						headers: { accept: 'application/json', 'content-type': 'application/json' }
					})
				).status,
			`/api/diffs/${idOf(closed.address)}/close`
		);
		expect(status).toBe(200);
		// One that cannot be read, and one whose repository's folder is gone.
		const database = new DatabaseSync(join(world.dataDirectory, 'diff-delver.sqlite'));
		try {
			database
				.prepare("UPDATE reports SET repository_name = '' WHERE id = ?")
				.run(idOf(damaged.address));
		} finally {
			database.close();
		}
		await rm(assorted, { recursive: true, force: true });

		// Keep the draft unsaved even when navigation outlasts the autosave debounce.
		await page.route('**/writing', async (route) => {
			await release.promise;
			await route.continue();
		});
		await page.goto(writing.address);
		await ready(page);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file.getByRole('button', { name: 'Show all 8 unchanged lines above' }).click();
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 2, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 2', exact: true }).click();
		await page
			.getByRole('form', { name: 'New comment on After, line 2', exact: true })
			.getByRole('textbox', { name: 'Comment' })
			.fill('Not saved yet.');

		// The panel lists the closed Delve as closed, and the damaged one not at all.
		await page.getByRole('button', { name: 'Uncommitted changes', exact: true }).click();
		const panel = page.getByRole('dialog', { name: 'Open another Delve' });
		const others = panel.getByRole('list', { name: 'Your other Delves' });
		await expect(others.getByRole('listitem')).toHaveCount(2);
		const closedEntry = others.getByRole('listitem').filter({ hasText: 'shop' });
		await expect(closedEntry).toContainText('Closed');
		await expect(panel).not.toContainText('cannot be read');

		// On the closed Delve, the panel marks the one with words not saved.
		await closedEntry.getByRole('link', { name: 'Uncommitted changes' }).click();
		await expect(page).toHaveURL(new RegExp(`/diffs/${idOf(closed.address)}`));
		await expect(panel).toBeHidden();
		await ready(page);
		await page.getByRole('button', { name: 'Uncommitted changes', exact: true }).click();
		await expect(others.getByRole('listitem')).toHaveCount(2);
		await expect(others.getByRole('listitem').filter({ hasText: 'reading' })).toContainText(
			'Something you were writing here is not saved yet.'
		);
		await expect(
			panel.getByRole('link', { name: 'Choose commits or a branch in shop' })
		).toBeVisible();

		// The list says the folder is gone, in place of a link to it, and shows the damaged one.
		await panel.getByRole('link', { name: 'See all your Delves' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Your Delves' })).toBeVisible();
		await expect(page.getByText('A Delve that cannot be read')).toBeVisible();
		const more = page.getByRole('region', { name: 'Open something else' });
		await expect(more).toContainText(
			`Nothing new can be opened in assorted: its folder, ${assorted}, is no longer there. If it was moved, run diff delver in it where it is now.`
		);
		await expect(more.getByRole('link', { name: /in assorted$/ })).toHaveCount(0);
		await expect(
			more.getByRole('link', { name: 'Choose commits or a branch in reading' })
		).toBeVisible();
	} finally {
		release.resolve(undefined);
		await world.close();
	}
});
