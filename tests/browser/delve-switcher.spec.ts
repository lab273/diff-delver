import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('opening a Delve shows progress only after following its link and until it loads', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const { address } = await world.command([], await world.repository('lexer'));
		const { origin, pathname } = new URL(address);
		await page.setViewportSize({ width: 375, height: 740 });
		for (const source of [origin, `${address}/history`]) {
			const release = Promise.withResolvers<undefined>();
			const frame = `${origin}/api${pathname}`;
			await page.goto(source);
			await expect(page.locator('html[data-ready]')).toBeAttached();
			await page.route(
				frame,
				async (route) => {
					await release.promise;
					await route.continue();
				},
				{ times: 1 }
			);
			const link = page.locator(`a[href="${pathname}"]`).first();
			const loading = page.getByRole('status').filter({ hasText: 'Loading Delve…' });
			try {
				// Hover preloads the data. Only following the link should show progress.
				const requested = page.waitForRequest(frame);
				await link.hover();
				await requested;
				await expect(loading).toHaveCount(0);
				await link.click();
				await expect(loading).toBeInViewport();
				if (source === origin) await expect(link).toHaveAttribute('aria-busy', 'true');
			} finally {
				release.resolve(undefined);
			}
			await expect(page).toHaveURL(address);
			await expect(loading).toHaveCount(0);
		}
	} finally {
		await world.close();
	}
});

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
		const reading = await world.repository('lexer');
		const closed = await world.command([], shop);
		const damaged = await world.command(['open', 'HEAD'], shop);
		await world.command([], assorted);
		const writing = await world.command([], reading);

		// Close the first Delve through the same endpoint as its page.
		const closedResponse = await page.request.post(
			`${world.daemon.origin}/api/diffs/${idOf(closed.address)}/close`,
			{
				headers: {
					authorization: `Bearer ${world.daemon.token}`,
					'content-type': 'application/json'
				}
			}
		);
		expect(closedResponse.status()).toBe(200);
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
		await expect(others.getByRole('listitem')).toHaveCount(1);
		await panel.getByRole('checkbox', { name: 'Show closed (1)' }).check();
		await expect(others.getByRole('listitem')).toHaveCount(2);
		const closedEntry = others.getByRole('listitem').filter({ hasText: 'shop' });
		await expect(closedEntry).toContainText('Delve closed');
		await expect(panel).not.toContainText('cannot be read');

		// On the closed Delve, the panel marks the one with words not saved.
		await closedEntry.getByRole('link', { name: 'Uncommitted changes' }).click();
		await expect(page).toHaveURL(new RegExp(`/diffs/${idOf(closed.address)}`));
		await expect(panel).toBeHidden();
		await ready(page);
		await page.getByRole('button', { name: 'Uncommitted changes', exact: true }).click();
		await expect(others.getByRole('listitem')).toHaveCount(2);
		await expect(others.getByRole('listitem').filter({ hasText: 'reading' })).toContainText(
			'Unsaved draft.'
		);
		await expect(
			panel.getByRole('link', { name: 'Choose commits or a branch in shop' })
		).toBeVisible();

		// The list says the folder is gone, in place of a link to it, and shows the damaged one.
		await panel.getByRole('link', { name: 'All Delves' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Your Delves' })).toBeVisible();
		await expect(page.getByText('Unreadable Delve')).toBeVisible();
		await expect(page.getByText('Delve closed')).toHaveCount(0);
		await page.getByRole('checkbox', { name: 'Show closed (1)' }).check();
		await expect(page.getByText('Delve closed')).toBeVisible();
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

test('Home and the switcher show the same PR stack, status, link and inactivity warning', async ({
	page
}) => {
	const world = await makeJourneyWorld({ stackedPulls: true });
	try {
		const pull = 'https://github.com/acme/shop/pull/7';
		const shop = await world.repository('on-github');
		await world.command(['open', pull], shop);
		const db = new DatabaseSync(join(world.dataDirectory, 'diff-delver.sqlite'));
		try {
			db.exec(
				'UPDATE reports SET last_activity_at = last_activity_at - 345600000, created_at = created_at - 345600000'
			);
		} finally {
			db.close();
		}
		const child = await world.command(['open', 'https://github.com/acme/shop/pull/8'], shop);
		const reading = await world.command([], await world.repository('lexer'));
		await page.setViewportSize({ width: 375, height: 740 });
		await page.goto(reading.address);
		await expect(page.locator('html[data-ready]')).toBeAttached();
		await page.keyboard.press('d');
		for (const name of ['Your other Delves', 'Your Delves']) {
			const list = page.getByRole('list', { name, exact: true });
			const items = list.getByRole('listitem');
			const entry = items.filter({ hasText: 'Possibly stale' });
			await expect(entry).toContainText('PR stack · 2 pull requests');
			await expect(items.filter({ hasText: /Pull request #/ })).toContainText([
				'1 PR stack · 2 pull requests Pull request #7',
				'2 Based on #7 Pull request #8'
			]);
			await expect(entry).toContainText('Last active 4 days ago');
			await expect(entry.getByText('Open', { exact: true })).toBeVisible();
			await expect(entry.getByRole('link', { name: 'Pull request #7 on GitHub' })).toHaveAttribute(
				'href',
				pull
			);
			expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
			if (name === 'Your other Delves')
				await page.getByRole('link', { name: 'All Delves' }).click();
		}
		await page.setViewportSize({ width: 1100, height: 800 });
		await page.goto(child.address);
		await expect(page.locator('html[data-ready]')).toBeAttached();
		await page.keyboard.press('d');
		const others = page.getByRole('list', { name: 'Your other Delves' });
		await expect(others.getByText(/PR stack/)).toBeVisible();
		await expect(others.getByText('Based on #7')).toHaveCount(0);
	} finally {
		await world.close();
	}
});
