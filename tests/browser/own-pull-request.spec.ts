/**
 * One's own pull request in the review panel (DESIGN 8.6): GitHub does not let
 * its author approve it, or request changes on it, so where the person signed
 * in to GitHub opened it, the panel offers neither and says why once. Signing
 * in as someone else is seen when the person comes back to the page; signed
 * out, it cannot be known, and approving is offered again.
 */
import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';
import { STAND_IN_USER } from '../support/github-stand-in.ts';
import { DISCOUNT_PULL } from '../support/pull-request-fixture.ts';

const OWN = 'GitHub does not let you approve your own pull request.';

/** The person comes back to the page, as from a terminal where they signed in to GitHub. */
async function comeBack(page: Page): Promise<void> {
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('no approval is offered on the pull request the person signed in to GitHub opened', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('on-github');
		const opened = await world.command(['open', 'https://github.com/acme/shop/pull/7'], shop);
		await page.goto(opened.address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const dock = page.getByRole('region', { name: 'Your review' });
		await dock.getByRole('button', { name: 'Your review', exact: true }).click();
		const finish = page.getByRole('region', { name: 'Finish review' });
		const approve = finish.getByRole('button', { name: 'Finish and approve on GitHub' });

		// Someone else's pull request: an empty draft can approve it.
		await expect(approve).toBeVisible();
		await expect(finish).not.toContainText(OWN);

		// Signed in as its author, as after `gh auth switch`, and back at the page.
		world.signInToGitHub(DISCOUNT_PULL.author ?? undefined);
		await comeBack(page);
		await expect(approve).toHaveCount(0);
		await expect(finish).toContainText(
			`Your draft is empty. Finish review 1 with no comments to mark where you got to. ${OWN}`
		);
		await expect(finish.getByRole('button', { name: 'Finish review', exact: true })).toBeVisible();

		// With something written, it is posted as a comment, with no kind to choose.
		await dock
			.getByRole('textbox', { name: /^Your overall review/ })
			.fill('Ready once the coupons are read from settings.');
		await page.keyboard.press('Control+Enter');
		await expect(dock.getByText('Not saved', { exact: true })).toHaveCount(0);
		const post = finish.getByRole('button', { name: 'Finish and post to GitHub', exact: true });
		await expect(post).toBeVisible();
		await expect(finish.getByRole('radio')).toHaveCount(0);
		await expect(finish).toContainText(
			'It is posted as a comment: GitHub does not let you approve your own pull request, or request changes on it.'
		);
		await finish.getByRole('checkbox', { name: 'Post as a draft on GitHub' }).check();
		await expect(finish).toContainText(
			'As a draft, only you can see the review on GitHub until you submit it there, as a comment:'
		);
		await finish.getByRole('checkbox', { name: 'Post as a draft on GitHub' }).uncheck();
		await post.click();
		await expect(finish.getByRole('status').first()).toContainText(
			/^Review 1 is finished and posted to GitHub as a comment/
		);

		// Back as the reviewer, and signed out, where it cannot be known: approving is offered.
		world.signInToGitHub(STAND_IN_USER);
		await comeBack(page);
		await expect(approve).toBeVisible();
		world.signInToGitHub(DISCOUNT_PULL.author ?? undefined);
		await comeBack(page);
		await expect(approve).toHaveCount(0);
		await expect(finish).toContainText(
			`Your draft is empty. Review 1 marks where you got to on this version. ${OWN}`
		);
		world.signInToGitHub(undefined);
		await comeBack(page);
		await expect(approve).toBeVisible();
	} finally {
		await world.close();
	}
});
