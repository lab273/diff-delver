/**
 * What is on lines of a Markdown file drawn rendered (DESIGN 8.4), in the
 * journey browser: its lines are not drawn, so a thread of an earlier review,
 * a flag and a question for the agent on them are each listed once, in the
 * dock, and `p` and `F` draw the file's source and land on theirs, after which
 * the dock lists nothing as not drawn. A file too large to draw rendered is
 * drawn as its source, so a note on it is drawn among its lines and not listed,
 * and going to a note on one whose sides were never read, behind "Show this
 * large change", leaves the other files drawn rendered. A read of a file's
 * sides that failed is tried again from its part.
 */
import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';
import { README_AFTER, README_BEFORE } from '../support/markdown-fixtures.ts';

async function opened(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

/** Presses a key of the page's with the keyboard on nothing in particular. */
async function pressOnPage(page: Page, key: string): Promise<void> {
	await page.evaluate(() => {
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
	});
	await page.keyboard.press(key);
}

test('a thread, a flag and a question on a README drawn rendered are listed once, and gone to in its source', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('readme');
		const { address } = await world.command([], directory);
		await opened(page, address);
		const readme = page.getByRole('article', { name: 'README.md' });
		const line = (n: number) =>
			readme.getByRole('button', {
				name: `Comment on, flag or ask about line ${String(n)}, after`,
				exact: true
			});

		// Review 1 comments on line 15: a thread. Then a flag on line 3 and a question on line 5.
		await line(15).focus();
		await page.keyboard.press('c');
		await page.keyboard.type('Say what paying online needs.');
		await page.keyboard.press('Control+Enter');
		await expect(readme.getByText('Say what paying online needs.')).toBeVisible();
		await page.getByRole('button', { name: 'Finish review' }).first().click();
		await page.getByRole('button', { name: 'Finish and copy' }).click();
		await expect(page.getByText(/Review 1/).first()).toBeVisible();
		await expect(readme.locator('[data-thread]')).toHaveCount(1);
		await line(3).focus();
		await page.keyboard.press('f');
		await expect(readme.locator('[data-comment]')).toHaveCount(1);
		await line(5).focus();
		await page.keyboard.press('q');
		await page.getByRole('button', { name: 'Explain this' }).click();
		await expect(readme.locator('[data-agent-request]')).toBeFocused();

		// Rendered: none of them is drawn among the lines; each is listed once, in the dock.
		await pressOnPage(page, 'm');
		await expect(page.getByRole('region', { name: 'README.md, rendered' })).toBeVisible();
		const dock = page.getByRole('region', { name: 'Your review' });
		await expect(
			dock.getByRole('heading', { name: 'Not drawn while Markdown is rendered' })
		).toBeVisible();
		await expect(page.locator('[data-thread]')).toHaveCount(0);
		await expect(page.locator('[data-listed-thread]')).toHaveCount(1);
		await expect(page.locator('[data-comment]')).toHaveCount(0);
		await expect(page.locator('[data-agent-request]')).toHaveCount(1);
		await expect(dock.locator('[data-agent-request]')).toHaveCount(1);
		await expect(
			dock.getByRole('button', { name: 'Go to its lines: README.md, After, line 3' })
		).toBeVisible();

		// `p` draws the source and goes to the thread at its lines; nothing is listed as not drawn.
		await pressOnPage(page, 'p');
		await expect(readme.getByRole('button', { name: 'Source', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(readme.locator('[data-thread]')).toBeFocused();
		await expect(page.locator('[data-listed-thread]')).toHaveCount(0);
		await expect(
			dock.getByRole('heading', { name: 'Not drawn while Markdown is rendered' })
		).toHaveCount(0);
		await expect(page.locator('[data-agent-request]')).toHaveCount(1);
		await expect(readme.locator('[data-agent-request]')).toHaveCount(1);

		// Rendered again, `F` draws the source and goes to the flag.
		await pressOnPage(page, 'm');
		await expect(page.getByRole('region', { name: 'README.md, rendered' })).toBeVisible();
		await expect(page.locator('[data-comment]')).toHaveCount(0);
		await pressOnPage(page, 'F');
		await expect(readme.getByRole('button', { name: 'Source', exact: true })).toHaveAttribute(
			'aria-pressed',
			'true'
		);
		await expect(readme.locator('[data-comment]')).toBeFocused();
		await expect(readme.locator('[data-comment]')).toHaveAttribute('aria-label', /^Your flag/);
		await expect(
			dock.getByRole('heading', { name: 'Not drawn while Markdown is rendered' })
		).toHaveCount(0);
		await expect(page.locator('[data-thread]')).toHaveCount(1);
		await expect(page.locator('[data-listed-thread]')).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('a note on a Markdown file too large to draw rendered is drawn among its lines, not listed', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('readme');
		const repo = GitRepo.open(absolutePath(directory));
		// Over 1 MiB, with one line near its top changed.
		const entries = Array.from(
			{ length: 12_000 },
			(_, n) =>
				`- Entry ${String(n)}: ${'a change to the shop, written out at some length. '.repeat(2)}`
		);
		const changelog = (third: string): string =>
			['# Changelog', '', third, ...entries, ''].join('\n');
		await repo.write('README.md', README_BEFORE);
		await repo.write('CHANGELOG.md', changelog('Nothing yet.'));
		await repo.commit('Add a changelog');
		await repo.write('README.md', README_AFTER);
		await repo.write('CHANGELOG.md', changelog('Cake is sold too.'));

		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1);
		await world.agentCall('add_notes', {
			report,
			version: 1,
			notes: [{ label: 'question', file: 'CHANGELOG.md', lines: '+3', text: 'Is cake new?' }]
		});
		await opened(page, address);

		await pressOnPage(page, 'm');
		const changes = page.getByRole('article', { name: 'CHANGELOG.md' });
		await expect(
			changes.getByText('This file is not drawn rendered, since after the change it is', {
				exact: false
			})
		).toBeVisible();
		await expect(page.getByRole('region', { name: 'README.md, rendered' })).toBeVisible();
		await expect(page.locator('[data-agent-note]')).toHaveCount(1);
		await expect(changes.locator('[data-agent-note]')).toHaveCount(1);
		await expect(
			page.getByRole('heading', { name: 'Not drawn while Markdown is rendered' })
		).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('going to a note on a large Markdown file never read leaves the others rendered', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('readme');
		const repo = GitRepo.open(absolutePath(directory));
		// Over 1 MiB and all new: its part is too large to draw until asked, so its sides are never read.
		const entries = Array.from(
			{ length: 12_000 },
			(_, n) =>
				`- Entry ${String(n)}: ${'a change to the shop, written out at some length. '.repeat(2)}`
		);
		await repo.write(
			'CHANGELOG.md',
			['# Changelog', '', 'Cake is sold too.', ...entries, ''].join('\n')
		);

		const { address } = await world.command([], directory);
		const report = new URL(address).pathname.split('/').at(-1);
		await world.agentCall('add_notes', {
			report,
			version: 1,
			notes: [{ label: 'question', file: 'CHANGELOG.md', lines: '+3', text: 'Is cake new?' }]
		});
		await opened(page, address);

		await pressOnPage(page, 'm');
		const readme = page.getByRole('region', { name: 'README.md, rendered' });
		await expect(readme).toBeVisible();
		const dock = page.getByRole('region', { name: 'Your review' });
		await dock.getByRole('button', { name: 'Your review', exact: true }).click();
		const goTo = dock.getByRole('button', { name: /^Go to the lines of the agent note/ });
		await expect(goTo).toHaveCount(1);
		await goTo.click();

		const changes = page.getByRole('article', { name: 'CHANGELOG.md' });
		await expect(changes.locator('[data-agent-note]')).toHaveCount(1);
		await expect(page.locator('[data-agent-note]')).toHaveCount(1);
		await expect(readme).toBeVisible();
		await expect(
			page
				.getByRole('article', { name: 'README.md' })
				.getByRole('button', { name: 'Rendered', exact: true })
		).toHaveAttribute('aria-pressed', 'true');
	} finally {
		await world.close();
	}
});

test('a read of a Markdown file that failed is tried again from its part', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('readme');
		const { address } = await world.command([], directory);
		await opened(page, address);

		let refused = false;
		await page.route('**/api/diffs/*/markdown?*', async (route) => {
			if (refused) {
				await route.fallback();
				return;
			}
			refused = true;
			await route.fulfill({ status: 400, json: {} });
		});
		await pressOnPage(page, 'm');
		const readme = page.getByRole('article', { name: 'README.md' });
		await expect(readme.getByRole('alert')).toBeVisible();
		await readme.getByRole('button', { name: 'Try again', exact: true }).click();
		await expect(page.getByRole('region', { name: 'README.md, rendered' })).toBeVisible();
		await expect(readme.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
	} finally {
		await world.close();
	}
});
