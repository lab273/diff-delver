import { expect, test, type Page } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// What a page says while diff delver is on for the tailnet but cannot serve
// there (DESIGN 9.2), and while it is starting there, which J24, always
// served, never shows: the header's and the bar's words, the list of Delves'
// sentence, the More menu's item and the dialog they open, with the reason and
// what to do, and the dialog's words for off. The stand-in Tailscale is signed
// out, as a person's can be, or slow to serve; its names are made up.

const SIGNED_OUT =
	process.platform === 'darwin'
		? 'This computer is not signed in to a tailnet. Open the Tailscale app and sign in.'
		: 'This computer is not signed in to a tailnet. Sign in with tailscale up.';

/** Says the person came back to the page, so its watch asks about the tailnet again. */
async function comeBack(page: Page): Promise<void> {
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
}

test('a page says plainly why diff delver is not on the tailnet, and opens the same words from each place', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('feature-branch');
		const on = await world.command(['--tailscale'], repo);
		expect(on.output).toContain('diff delver is on your tailnet too');
		// Signed out since: a minute later the daemon sees it, stops serving there and says why.
		await world.setTailscale({ backendState: 'NeedsLogin' });
		await world.tailnetLooksAgain();
		const again = await world.command(['tailscale'], undefined);
		expect(again.output).toContain(SIGNED_OUT);
		const opened = await world.command([], repo);

		await page.goto(opened.address);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'discounts compared with main'
		);
		// In a Delve's bar, the words are a button the keyboard reaches, with the reason a press away.
		const bar = page.getByRole('banner');
		const words = bar.getByRole('button', { name: 'Not on your tailnet', exact: true });
		await expect(words).toHaveAttribute('title', SIGNED_OUT);
		await words.focus();
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: 'Not on your tailnet' });
		await expect(dialog).toContainText(SIGNED_OUT);
		await expect(dialog).toContainText(
			'diff delver goes on serving on this computer, and tries again every minute. To stop it trying, run diff-delver tailscale off.'
		);
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(words).toBeFocused();

		// The More menu says it too, and opens the same dialog.
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Not on your tailnet' }).click();
		await expect(dialog).toContainText(SIGNED_OUT);

		// While it is open, what the page reads on coming back is what the dialog says.
		await page.route('**/api/tailnet', (route) => route.fulfill({ json: { kind: 'off' } }));
		await comeBack(page);
		await expect(dialog).toContainText(
			'diff delver is not served on your tailnet. To serve it there, run diff-delver --tailscale.'
		);
		// Off, the bar says nothing of the tailnet.
		await expect(words).toBeHidden();
		await dialog.getByRole('button', { name: 'Close' }).click();
		await expect(dialog).toBeHidden();
		await page.unroute('**/api/tailnet');

		// The list of Delves says why in words, and the header opens the same dialog.
		await page.goto(new URL('/', page.url()).href);
		await expect(page.getByRole('heading', { level: 1, name: 'Your Delves' })).toBeVisible();
		await expect(page.getByRole('main')).toContainText(
			`Not on your tailnet now. ${SIGNED_OUT} diff delver tries again every minute.`
		);
		await expect(page.getByRole('button', { name: 'Open on another device' })).toHaveCount(0);
		const header = page.getByRole('banner').getByRole('button', {
			name: 'Not on your tailnet',
			exact: true
		});
		await header.click();
		await expect(dialog).toContainText(SIGNED_OUT);
		await page.keyboard.press('Escape');

		// On a phone the header puts the build away and keeps what it says of the tailnet.
		await page.setViewportSize({ width: 390, height: 700 });
		await expect(header).toBeVisible();
		await expect(page.getByRole('banner').locator('.named')).toBeHidden();
		await header.click();
		await expect(dialog).toBeVisible();
	} finally {
		await world.close();
	}
});

test('a page says diff delver is starting on the tailnet, and gives the address once it serves, without the person coming back', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('feature-branch');
		await page.clock.install({ time: 0 });
		await page.clock.pauseAt(60_000);
		const opened = await world.command([], repo);
		await page.goto(opened.address);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'discounts compared with main'
		);
		const bar = page.getByRole('banner');
		await expect(bar.getByRole('button', { name: /tailnet/ })).toHaveCount(0);

		// Tailscale waits to serve: the command waits, and the daemon says it is starting.
		await world.setTailscale({ serveHeld: true });
		const turning = world.command(['--tailscale'], repo);
		await expect.poll(() => world.daemon.tailnet.state().kind).toBe('starting');
		await comeBack(page);
		const starting = bar.getByRole('button', { name: 'Starting on your tailnet…', exact: true });
		await expect(starting).toHaveAttribute(
			'title',
			'diff delver is starting to serve on your tailnet.'
		);
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Starting on your tailnet…' }).click();
		const dialog = page.getByRole('dialog', { name: 'Starting on your tailnet…' });
		await expect(dialog).toContainText(
			'diff delver is starting to serve on your tailnet. This page’s address there shows here once it serves.'
		);
		await expect(dialog.getByRole('button', { name: 'Copy the address' })).toHaveCount(0);
		await expect(dialog.getByRole('heading', { level: 2 })).toBeFocused();
		await world.setTailscale({ serveHeld: false });

		expect((await turning).output).toContain('diff delver is on your tailnet too');
		await page.clock.fastForward(2_000);
		// Once it serves, the page has asked again on its own: the dialog gives the address.
		const serving = page.getByRole('dialog', { name: 'Open on another device' });
		await expect(serving).toContainText('https://', { timeout: 15_000 });
		await expect(serving.getByRole('button', { name: 'Copy the address' })).toBeVisible();
		// The keyboard stays on the heading, whose words changed, and what is under it is read out.
		await expect(serving.getByRole('heading', { name: 'Open on another device' })).toBeFocused();
		await expect(serving.locator('[aria-live="polite"]')).toContainText('https://');
		await page.keyboard.press('Escape');
		await expect(bar.getByRole('button', { name: 'On your tailnet', exact: true })).toBeVisible();
	} finally {
		await world.close();
	}
});
