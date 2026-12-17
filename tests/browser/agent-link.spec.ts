import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';
import { mcpOverHttp } from '../support/mcp-client.ts';

const LINK_SITE = 'http://links.test/';

/** Follows `address` from a page of another site, as a link in an agent's chat is. */
async function followFromAnotherSite(page: Page, address: string): Promise<void> {
	await page.route(
		LINK_SITE,
		(route) =>
			route.fulfill({
				contentType: 'text/html',
				body: `<!doctype html><a href="${address}">Open the Delve</a>`
			}),
		{ times: 1 }
	);
	await page.goto(LINK_SITE);
	const request = page.waitForRequest(address);
	await page.getByRole('link', { name: 'Open the Delve' }).click();
	const first = await request;
	expect(await first.headerValue('sec-fetch-site')).toBe('cross-site');
	await expect(page).toHaveURL(address);
	await expect(page.getByRole('heading', { name: 'Uncommitted changes' })).toBeVisible();
}

test('a cross-site MCP link opens the Delve, where the browser may comment and delete', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('lexer');
		const { daemon } = world;
		const mcp = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo
		});
		try {
			async function link(): Promise<string> {
				const answer = await mcp.call('create_report', { source: 'working-tree' });
				const address = /Give the person this address to open it in their browser: (http:\S+)/.exec(
					answer.text
				)?.[1];
				if (address === undefined) throw new Error('MCP gave no link');
				return address;
			}

			const address = await link();
			await followFromAnotherSite(page, address);
			const drafts = page.getByRole('button', { name: 'Your review', exact: true });
			await expect(drafts).toBeVisible();
			await drafts.click();
			await expect(page.getByText('No comments yet. Click a line number')).toBeVisible();

			// The list of Delves offers to delete it.
			await page.getByRole('link', { name: 'diff delver' }).click();
			await expect(page.getByRole('button', { name: /^Delete / })).toHaveCount(1);
			await page.goBack();

			// The same link again opens the same page.
			expect(await link()).toBe(address);
			await followFromAnotherSite(page, address);
			await expect(drafts).toBeVisible();
		} finally {
			await mcp.close();
		}
	} finally {
		await world.close();
	}
});
