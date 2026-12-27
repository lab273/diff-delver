/** A local review becomes a pull request review without leaving the Delve. */
import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('linking checks the files and enables PR comments and posting in place', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('on-github');
		const opened = await world.command(['open', 'main...origin/discount'], shop);
		await page.goto(opened.address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const more = page.getByRole('button', { name: 'More', exact: true });
		const link = page.getByRole('menuitem', { name: 'Link pull request' });
		await more.click();
		await link.click();
		const dialog = page.getByRole('dialog', { name: 'Link a GitHub pull request' });
		const address = dialog.getByRole('textbox', { name: 'Pull request address' });
		await expect(address).toBeFocused();
		await address.fill('https://example.com/acme/shop/pull/7');
		await address.press('Enter');
		await expect(dialog.getByRole('alert')).toContainText('Paste a GitHub pull request address');
		await page.setViewportSize({ width: 375, height: 740 });
		const submit = dialog.getByRole('button', { name: 'Link pull request' });
		const actions = dialog.locator('footer').getByRole('button');
		await expect(actions).toHaveText(['Cancel', 'Link pull request']);
		await expect(actions.first()).toBeInViewport({ ratio: 1 });
		await expect(submit).toBeInViewport({ ratio: 1 });
		const release = Promise.withResolvers<undefined>();
		await page.route(
			'**/link-pull-request',
			async (route) => {
				const response = await route.fetch();
				await release.promise;
				await route.fulfill({ response });
			},
			{ times: 1 }
		);
		await address.fill('https://github.com/acme/shop/pull/8');
		await submit.click();
		await dialog.getByRole('button', { name: 'Close', exact: true }).click();
		release.resolve(undefined);
		await expect(page.getByRole('alert')).toContainText('differ from this version');
		await more.click();
		await link.click();
		await expect(dialog.getByRole('alert')).toContainText('differ from this version');
		await expect(submit).toBeInViewport();
		expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
			true
		);
		await address.fill('https://github.com/acme/shop/pull/7/files');
		const rechecked = page.waitForRequest(/\/changes\?seen=/);
		await submit.click();
		await expect(dialog).toHaveCount(0);
		await expect(page.getByRole('button', { name: /PR comments/ })).toBeVisible();
		await rechecked;
		const file = page.getByRole('article', { name: 'src/discount.ts' });
		const inline = file.locator('details').filter({ hasText: 'GitHub · Codex' });
		await inline.locator('summary').click();
		await expect(inline.locator('strong').filter({ hasText: 'Check the range' })).toBeVisible();
		await expect(inline.locator('code')).toHaveText('1');
		await expect(inline.getByRole('link', { name: 'On GitHub' })).toHaveAttribute(
			'href',
			/pull\/7#discussion_r\d+$/
		);
		await page.getByRole('button', { name: /PR comments/ }).click();
		const discussion = page.getByRole('dialog', { name: 'GitHub comments' });
		await expect(discussion.locator('li li')).toHaveText(['No discount', 'A full discount']);
		await expect(discussion.locator('code')).toHaveText('1');
		await discussion.getByRole('button', { name: 'Close' }).click();
		await more.click();
		await expect(link).toHaveCount(0);
		await page.keyboard.press('Escape');
		await page.setViewportSize({ width: 1280, height: 800 });
		await expect(page.getByRole('link', { name: 'Pull request #7 on GitHub' })).toHaveAttribute(
			'href',
			'https://github.com/acme/shop/pull/7'
		);
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		await expect(page.getByRole('button', { name: 'Finish and approve on GitHub' })).toBeVisible();
	} finally {
		await world.close();
	}
});
