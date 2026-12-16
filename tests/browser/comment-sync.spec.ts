import { expect, test } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

test('a delayed save whose reply goes missing leaves one comment after a retry', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	const release = Promise.withResolvers<undefined>();
	try {
		await page.clock.install({ time: 0 });
		await page.clock.pauseAt(60_000);
		const repo = await world.repository('lexer');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 12, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 12', exact: true }).click();
		const box = page.getByRole('form', { name: 'New comment on After, line 12', exact: true });
		const text = 'Can we keep tabs here?';
		await box.getByRole('textbox').fill(text);
		let sent = 0;
		await page.route('**/comments', async (route) => {
			if (route.request().method() === 'POST' && ++sent === 1) {
				const response = await route.fetch();
				expect(response.status()).toBe(201);
				await release.promise;
				await route.abort('failed');
			} else await route.continue();
		});
		await box.getByRole('button', { name: 'Save comment' }).click();
		await page.clock.fastForward(600);
		await expect(box.locator('[data-sync-spinner]')).toBeVisible();
		await expect(box.getByRole('textbox')).toHaveValue(text);
		release.resolve(undefined);
		const bar = page.locator('[data-review-sync]');
		await bar.getByRole('button', { name: 'Retry now' }).click();
		await expect(box).toHaveCount(0);
		// The quiet period begins only after the last read or write finishes.
		await expect(bar).toHaveText('Finishing sync…');
		await page.clock.fastForward(1_000);
		await expect(bar).toHaveText('Sync successful');
		expect(sent).toBe(2);
		await page.reload();
		const saved = file.getByRole('article', { name: 'Your comment on After, line 12' });
		await expect(saved).toHaveCount(1);
		await expect(saved).toContainText(text);
	} finally {
		release.resolve(undefined);
		await world.close();
	}
});

test('an unfinished comment retries only the newest text and survives reload until submitted', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.clock.install({ time: 0 });
		await page.clock.pauseAt(60_000);
		const repo = await world.repository('lexer');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 12, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 12', exact: true }).click();
		const box = page.getByRole('form', { name: 'New comment on After, line 12', exact: true });
		const input = box.getByRole('textbox');
		const writes: string[] = [];
		await page.route('**/writing', async (route) => {
			writes.push(route.request().postData() ?? '');
			if (writes.length === 1) await route.abort('failed');
			else await route.continue();
		});
		await input.fill('First thought');
		await page.clock.fastForward(750);
		const bar = page.locator('[data-review-sync]');
		await expect(bar).toContainText('Retrying in');
		await input.fill('Second thought');
		await input.fill('Last thought');
		await bar.getByRole('button', { name: 'Retry now' }).click();
		await expect(box).toContainText('Autosaved privately');
		expect(writes).toHaveLength(2);
		expect(writes[1]).toContain('Last thought');
		await page.reload();
		await expect(input).toHaveValue('Last thought');
		await box.getByRole('button', { name: 'Save comment' }).click();
		await expect(box).toHaveCount(0);
		await page.reload();
		await expect(
			file.getByRole('article', { name: 'Your comment on After, line 12' })
		).toContainText('Last thought');
		await expect(box).toHaveCount(0);
	} finally {
		await world.close();
	}
});
