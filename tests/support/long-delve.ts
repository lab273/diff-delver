import { expect, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from './git-repo.ts';
import type { JourneyWorld } from './journey-world.ts';

/** A Delve of two commits with long subjects, and enough lines to scroll, opened. */
export async function openLongDelve(page: Page, world: JourneyWorld): Promise<void> {
	const directory = await world.repository('long-title');
	const repo = GitRepo.open(absolutePath(directory));
	const range = (await repo.git('rev-parse', 'HEAD~2', 'HEAD')).trim().split('\n').join('..');
	await page.goto((await world.command(['open', range], directory)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(
		page.getByRole('heading', { level: 1, name: /^2 commits: “Read every/ })
	).toBeVisible();
}
