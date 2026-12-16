import { JustFinishedSchema } from '../../src/lib/api/schemas.ts';
import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('a dropped tick warns before reload until the retry is acknowledged', async ({ page }) => {
	const world = await makeJourneyWorld();
	const retry = Promise.withResolvers<number>();
	const release = Promise.withResolvers<undefined>();
	try {
		const repo = await world.repository('reading');
		// Hold automatic retries until the reviewer explicitly retries.
		await page.clock.install({ time: 0 });
		await page.clock.pauseAt(60_000);
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const lexer = page.getByRole('article', { name: 'src/lexer.ts' });
		const tick = lexer.getByRole('checkbox', { name: /^Reviewed: / });
		await page.route('**/reviewed', (route) => route.abort('failed'), { times: 1 });
		await tick.click();
		const bar = page.locator('[data-review-sync]');
		await expect(bar).toContainText('1 action still syncing');
		await expect(bar).toContainText('Retrying in 30 seconds');
		await expect(lexer.locator('[data-sync-spinner]')).toBeVisible();
		const toggle = lexer.getByRole('button', { name: 'src/lexer.ts', exact: true });
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await expect(lexer.locator('.body')).toBeHidden();
		await toggle.click();
		const dialog = page.waitForEvent('dialog');
		const reloading = page.evaluate(() => {
			location.reload();
		});
		const prompt = await dialog;
		expect(prompt.type()).toBe('beforeunload');
		await prompt.dismiss();
		await reloading;

		await page.route('**/reviewed', async (route) => {
			const response = await route.fetch();
			retry.resolve(response.status());
			await release.promise;
			await route.fulfill({ response });
		});
		await bar.getByRole('button', { name: 'Retry now' }).click();
		expect(await retry.promise).toBe(200);
		// The server has saved the tick, but the browser hasn't received the reply.
		await expect(tick).toHaveAttribute('aria-busy', 'true');
		const mayLeave = () =>
			page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
		expect(await mayLeave()).toBe(false);
		// The global confirmation also depends on unrelated reads. Its exact
		// timing is covered with a controlled queue in review-sync.test.ts.
		release.resolve(undefined);
		await expect(tick).not.toHaveAttribute('aria-busy', 'true');
		await expect(lexer.locator('[data-sync-spinner]')).toBeHidden();
		await expect(tick).toBeChecked();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		expect(await mayLeave()).toBe(true);
		await page.reload();
		await expect(tick).toBeChecked();
	} finally {
		release.resolve(undefined);
		await world.close();
	}
});

test('a refused tick restores the folded code and leaves the checkbox clear', async ({ page }) => {
	const world = await makeJourneyWorld();
	const release = Promise.withResolvers<undefined>();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		const tick = file.getByRole('checkbox', { name: /^Reviewed: / });
		await page.route('**/reviewed', async (route) => {
			await release.promise;
			await route.fulfill({ status: 400, json: {} });
		});
		await expect(file.locator('.body')).toBeVisible();
		await tick.click();
		await expect(file.locator('.body')).toBeHidden();
		release.resolve(undefined);
		await expect(file.getByText(/Nothing was marked/)).toBeVisible();
		await expect(file.locator('.body')).toBeVisible();
		await expect(tick).not.toBeChecked();
	} finally {
		release.resolve(undefined);
		await world.close();
	}
});

test('losing the Finish response retrieves the same review on a phone', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		await page.setViewportSize({ width: 390, height: 844 });
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		await page.getByRole('textbox', { name: /^Your overall review/ }).fill('One review.');
		const finish = page.getByRole('button', { name: 'Finish and copy', exact: true });
		await expect(finish).toBeEnabled();
		const numbers: number[] = [];
		await page.route('**/reviews', async (route) => {
			if (route.request().method() !== 'POST') return route.continue();
			const response = await route.fetch();
			expect(response.status()).toBe(201);
			const review = JustFinishedSchema.parse(await response.json());
			numbers.push(review.number);
			if (numbers.length === 1) await route.abort('failed');
			else await route.fulfill({ response });
		});
		await finish.click();
		const bar = page.locator('[data-review-sync]');
		const retry = bar.getByRole('button', { name: 'Retry now' });
		await expect(retry).toBeInViewport();
		await retry.click();
		await expect.poll(() => numbers).toEqual([1, 1]);
		await expect(page.getByRole('textbox', { name: /^Your overall review/ })).toHaveValue('');
	} finally {
		await world.close();
	}
});

test('two changes made offline sync together when the connection returns', async ({
	page,
	context
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);
		const tick = (name: string) =>
			page
				.getByRole('article', { name, exact: true })
				.getByRole('checkbox', { name: /^Reviewed: / });
		const first = tick('src/lexer.ts');
		const second = tick('app/models.py');
		await context.setOffline(true);
		await first.click();
		await second.click();
		const bar = page.locator('[data-review-sync]');
		// Reads that started after disconnect also count.
		await expect(bar).toContainText(/(?:[2-9]|\d{2,})\s+actions\s+still\s+syncing/);
		await expect(first).toHaveAttribute('aria-busy', 'true');
		await expect(second).toHaveAttribute('aria-busy', 'true');
		await context.setOffline(false);
		// The retry test covers the temporary confirmation. Here both writes
		// must be acknowledged and survive a reload.
		await expect(first).not.toHaveAttribute('aria-busy', 'true');
		await expect(second).not.toHaveAttribute('aria-busy', 'true');
		await page.reload();
		await expect(first).toBeChecked();
		await expect(second).toBeChecked();
	} finally {
		await context.setOffline(false);
		await world.close();
	}
});
