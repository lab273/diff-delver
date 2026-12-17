/**
 * The changes since a review as a view of the Delve (DESIGN 6.5), in the
 * journey browser: shown with `C` and the View menu and back, keeping the
 * reader's part and the keyboard; in the page's address, so a reload keeps
 * it; ticked there, which the whole diff agrees with; and the files only the
 * base changed folded under one line, closed to start with; and an image
 * changed since drawn as pictures, its earlier side as it was, in a part and
 * among the files shown apart, whose code is coloured as a part's.
 */
import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { BADGE_AFTER, BADGE_BEFORE } from '../support/image-fixtures.ts';
import { numbered, makeJourneyWorld } from '../support/journey-world.ts';

async function ready(page: Page): Promise<void> {
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByText('Loading the lines…')).toHaveCount(0);
}

async function update(page: Page): Promise<void> {
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await page.getByRole('button', { name: 'Update', exact: true }).click();
}

test('shows the changes since the version before and the whole diff again, keeping the place, the keyboard and the address', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);
		const files = page.getByRole('article');
		const before = await files.count();

		// Version 2: cart.ts changed again, and a new file.
		await repo.write(
			'src/cart.ts',
			'export function total(items: number[]): number {\n\treturn items.reduce((sum, item) => sum + item, 1);\n}\n'
		);
		await repo.write('src/zoo.ts', 'export const zoo = 1;\n');
		await update(page);
		await expect(page.getByRole('article', { name: 'src/zoo.ts' })).toBeVisible();
		await ready(page);

		// The keyboard on cart.ts's tick: shown only what changed since, it is on the same tick.
		const cartTick = page.getByRole('checkbox', { name: /^Reviewed: src\/cart\.ts/ });
		await cartTick.focus();
		await page.keyboard.press('C');
		const head = page.getByRole('region', { name: 'Changes since version 1' });
		await expect(head).toBeVisible();
		await expect(head).toContainText('Show the whole diff');
		await expect(files).toHaveCount(2);
		await expect(files.nth(0)).toHaveAccessibleName('src/cart.ts');
		await expect(files.nth(1)).toHaveAccessibleName('src/zoo.ts');
		await expect(cartTick).toBeFocused();
		expect(new URL(page.url()).searchParams.get('since')).toBe('version-1');
		// The earlier code is read only: its numbers are not buttons.
		const cart = page.getByRole('article', { name: 'src/cart.ts' });
		await expect(cart.getByRole('button', { name: /line 2, in version 1/ })).toHaveCount(0);
		await expect(cart.getByRole('button', { name: /line 2, now/ })).toHaveCount(1);
		await expect(page.getByText('The changes since version 1 are shown: 2 changes.')).toHaveCount(
			1
		);
		// The earlier version's line is the author's own earlier code, not a line put back: nothing is said of it.
		await expect(cart).not.toContainText('nothing to tick');

		// Ticked in the view: only what changed since, and the whole diff agrees.
		await page.getByRole('checkbox', { name: /^Reviewed: src\/zoo\.ts/ }).check();
		await expect(page.getByRole('checkbox', { name: /^Reviewed: src\/zoo\.ts/ })).toBeChecked();
		await cartTick.check();
		await expect(cartTick).toBeChecked();

		// A reload keeps the view.
		await page.reload();
		await ready(page);
		await expect(head).toBeVisible();
		await expect(files).toHaveCount(2);

		// Back to the whole diff from the View menu, the keyboard on zoo.ts's tick.
		const zooTick = page.getByRole('checkbox', { name: /^Reviewed: src\/zoo\.ts/ });
		await zooTick.focus();
		await page.keyboard.press('C');
		await expect(head).toHaveCount(0);
		await expect(files).toHaveCount(before + 1);
		await expect(zooTick).toBeFocused();
		await expect(zooTick).toBeChecked();
		expect(new URL(page.url()).searchParams.has('since')).toBe(false);
		// cart.ts's changes since are reviewed; its earlier change is not.
		await expect(
			page.getByRole('checkbox', { name: /^Reviewed: src\/cart\.ts/ })
		).not.toBeChecked();
		await expect(
			page.getByRole('article', { name: 'src/cart.ts' }).getByText('1 of 2 changes reviewed')
		).toBeVisible();

		await page.getByRole('button', { name: 'View', exact: true }).click();
		await page.getByRole('menuitemcheckbox', { name: 'Changes since version 1' }).click();
		await expect(head).toBeVisible();
		await page.getByRole('button', { name: 'Show the whole diff' }).click();
		await expect(head).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('folds the files only the base changed under one line, and says when there is nothing since', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'mine 2' : undefined))
		);
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Nothing to compare with yet: the View menu does not offer it, and C says why, in place.
		await page.getByRole('button', { name: 'View', exact: true }).click();
		await expect(page.getByRole('menuitemcheckbox', { name: /^Changes since/ })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await page.keyboard.press('C');
		await expect(
			page.getByText('This Delve has no earlier version to compare with yet.')
		).toBeVisible();

		// Line 20 committed under the changes, so only the base changed it.
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 20 ? 'base 20' : undefined))
		);
		await repo.git('add', 'src/long.ts');
		await repo.git('commit', '--quiet', '-m', 'Under the changes');
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'mine 2' : i === 20 ? 'base 20' : undefined))
		);
		await update(page);
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);

		await page.keyboard.press('C');
		await expect(page.getByRole('region', { name: 'Changes since version 1' })).toBeVisible();
		// Uncommitted changes whose commit moved on, and nothing more of the author's.
		await expect(page.getByRole('region', { name: 'Changes since version 1' })).toContainText(
			'Since version 1 only the commit under the changes moved on: nothing of the author’s to review.'
		);
		const fold = page.getByRole('button', { name: /^Changed only by/ });
		await expect(fold).toHaveText('Changed only by the commits under the changes (1 file)');
		await expect(fold).toHaveAttribute('aria-expanded', 'false');
		await expect(page.getByRole('button', { name: /^src\/long\.ts/ })).toHaveCount(0);
		await fold.click();
		await expect(fold).toHaveAttribute('aria-expanded', 'true');
		const long = page.getByRole('button', { name: /^src\/long\.ts/ });
		await long.click();
		await expect(page.getByRole('table', { name: /Lines of src\/long\.ts/ })).toContainText(
			'base 20'
		);

		// An address that asks for the changes since something that is no review or version says so, without quoting it.
		const odd = new URL(page.url());
		odd.searchParams.set('since', `nonsense-${'x'.repeat(200)}`);
		await page.goto(odd.href);
		await ready(page);
		await expect(
			page.getByText(
				'The address asks for the changes since something that is not a review or a version of this Delve, so the whole diff is shown.'
			)
		).toBeVisible();
		await expect(page.getByText('nonsense-')).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('marks a line put back as it was at the line, with nothing to tick', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'mine 2' : i === 20 ? 'mine 20' : undefined))
		);
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Version 2: line 2 put back as it was, line 25 changed.
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 20 ? 'mine 20' : i === 25 ? 'mine 25' : undefined))
		);
		await update(page);
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);

		await page.keyboard.press('C');
		const long = page.getByRole('article', { name: 'src/long.ts' });
		await expect(long).toContainText(
			'The line marked “=” is put back as it was before these changes, so there is nothing to tick.'
		);
		// Marked at the line, and only there: the earlier code it replaced is not.
		await expect(
			long.getByTitle('Put back as it was before these changes: nothing to tick')
		).toHaveCount(1);
		await expect(
			long.getByRole('row').filter({ hasText: 'line 2' }).filter({ hasText: '=' })
		).toHaveCount(1);
	} finally {
		await world.close();
	}
});

test('marks a line put back as it was when its change since is only white space, hidden', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? '\tline 2' : i === 3 ? 'mine 3' : undefined))
		);
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Version 2: line 2 put back as it was, which differs from the reviewed one only in
		// white space, beside line 3 changed again, so the hunk is not white space alone.
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 3 ? 'now 3' : undefined))
		);
		await update(page);
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);

		await page.keyboard.press('C');
		await page.keyboard.press('w');
		const long = page.getByRole('article', { name: 'src/long.ts' });
		await expect(long).toContainText('The line marked “=” is put back as it was');
		const asBefore = long.getByTitle('Put back as it was before these changes: nothing to tick');
		const row = long.getByRole('row').filter({ hasText: 'line 2' }).filter({ hasText: '=' });
		// Drawn as one unchanged line, still marked, in one column and side by side.
		await expect(asBefore).toHaveCount(1);
		await expect(row).toHaveCount(1);
		await expect(row).toContainText('White space changed');
		await page.keyboard.press('s');
		await expect(page.locator('table.split')).not.toHaveCount(0);
		await expect(asBefore).toHaveCount(1);
		await expect(row).toHaveCount(1);
	} finally {
		await world.close();
	}
});

test('never folds away a line put back when the rest of its hunk is white space only, hidden', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? '\tline 2' : i === 3 ? '\tline 3' : undefined))
		);
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Version 2: line 2 put back as it was and line 3 indented otherwise, each differing
		// from version 1 only in white space, so the hunk is white space alone.
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 3 ? '  line 3' : undefined))
		);
		await update(page);
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);

		await page.keyboard.press('C');
		await page.keyboard.press('w');
		const long = page.getByRole('article', { name: 'src/long.ts' });
		await expect(long).toContainText('The line marked “=” is put back as it was');
		// The hunk is drawn, so the line the part speaks of is seen, and only line 3 counts as hidden.
		await expect(long).not.toContainText('Only white space changed here');
		await expect(
			long.getByTitle('Put back as it was before these changes: nothing to tick')
		).toHaveCount(1);
		await expect(long).toContainText('1 whitespace change shown as unchanged');
	} finally {
		await world.close();
	}
});

test('draws the main branch’s lines in a part compared head to head unmarked', async ({ page }) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.git('checkout', '--quiet', '-b', 'mine');
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'mine 2' : undefined))
		);
		await repo.commit('Mine');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Version 2: main changed line 2 too; the rebase conflicted there and the author took
		// main's side, then changed line 20.
		await repo.git('checkout', '--quiet', 'main');
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'upstream 2' : undefined))
		);
		await repo.commit('Upstream');
		await repo.git('checkout', '--quiet', 'mine');
		await expect(repo.git('rebase', '--quiet', 'main')).rejects.toThrow();
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'upstream 2' : i === 20 ? 'mine 20' : undefined))
		);
		await repo.git('add', 'src/long.ts');
		await repo.git('-c', 'core.editor=true', 'rebase', '--continue');
		await update(page);
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);

		await page.keyboard.press('C');
		const long = page.getByRole('article', { name: 'src/long.ts' });
		await expect(long).toContainText(
			'Compared as it was and is: the rebase changed lines close to the author’s.'
		);
		// Main's line, which the rebase brought in, is drawn, but never as one put back.
		await expect(long.getByRole('row').filter({ hasText: 'upstream 2' })).toHaveCount(1);
		await expect(long).not.toContainText('marked “=”');
		await expect(
			long.getByTitle('Put back as it was before these changes: nothing to tick')
		).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('lists a file whose only change since is a line put back, with that line', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'mine 2' : i === 20 ? 'mine 20' : undefined))
		);
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Version 2: line 2 put back as it was; line 20 as it was in version 1.
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 20 ? 'mine 20' : undefined))
		);
		await update(page);
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);

		await page.keyboard.press('C');
		await expect(page.getByRole('region', { name: 'Changes since version 1' })).toBeVisible();
		await expect(page.getByRole('article', { name: 'src/long.ts' })).toHaveCount(0);
		const apart = page.getByRole('region', { name: 'Changed since, with nothing to tick' });
		await expect(apart).toContainText(
			'The line marked “=” is put back as it was before these changes, so there is nothing to tick.'
		);
		await apart.getByRole('button', { name: /^src\/long\.ts/ }).click();
		const lines = apart.getByRole('table', { name: 'Lines of src/long.ts, as it was and is now' });
		await expect(lines.getByRole('row').filter({ hasText: 'line 2' })).toContainText('=');
		await expect(
			lines.getByTitle('Put back as it was before these changes: nothing to tick')
		).toHaveCount(1);
	} finally {
		await world.close();
	}
});

test('lists in the dock what is on lines this version deletes, and never goes to it there', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'mine 2' : undefined))
		);
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'mine 2' : i === 25 ? 'mine 25' : undefined))
		);
		await update(page);
		await expect(page.getByRole('region', { name: 'Updated to version 2 just now' })).toBeVisible();
		await ready(page);

		// A comment on the line this version deletes from the main branch. The part alone:
		// the dock's comment, "Your comment on src/long.ts, …", is an article too.
		const long = page.getByRole('article', { name: 'src/long.ts', exact: true });
		const before = long.getByRole('button', {
			name: 'Comment on, flag or ask about line 2, before',
			exact: true
		});
		await before.focus();
		await page.keyboard.press('c');
		const box = page.locator('form[data-writing-comment]');
		await box.getByRole('textbox', { name: 'Comment' }).fill('Why was this removed?');
		await box.getByRole('button', { name: 'Save comment' }).click();
		await expect(box).toBeHidden();

		await page.keyboard.press('C');
		await expect(page.getByRole('region', { name: 'Changes since version 1' })).toBeVisible();
		// Not drawn among the lines, which show the earlier code there.
		await expect(long.getByText('Why was this removed?')).toHaveCount(0);
		await page.keyboard.press('v');
		const listed = page.getByRole('region', { name: /^Draft comments/ });
		await expect(listed).toContainText('Why was this removed?');
		await expect(listed).toContainText('The changes since do not draw its lines');
		await expect(listed.getByRole('button', { name: /^Go to its lines/ })).toHaveCount(0);

		// In the whole diff, it is at its lines again, and the list goes there.
		await page.getByRole('button', { name: 'Show the whole diff' }).click();
		await expect(long.getByText('Why was this removed?')).toBeVisible();
		await expect(listed.getByRole('button', { name: /^Go to its lines/ })).toHaveCount(1);
	} finally {
		await world.close();
	}
});

test('draws an image changed since as pictures, its earlier side as it was, and says a binary file’s sizes', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		const data = (mark: number, length: number) =>
			Uint8Array.from({ length }, (_, i) => (i === 9 ? mark : (i * 37) % 251));
		await repo.write('assets/badge.png', BADGE_BEFORE);
		await repo.write('assets/data.bin', data(1, 4096));
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Version 2: the badge redrawn and the data cut short.
		await repo.write('assets/badge.png', BADGE_AFTER);
		await repo.write('assets/data.bin', data(2, 2048));
		await update(page);
		await expect(page.getByText('Updated to version 2', { exact: false }).first()).toBeVisible();
		await ready(page);
		await page.keyboard.press('C');
		await expect(page.getByRole('region', { name: 'Changes since version 1' })).toBeVisible();
		await ready(page);

		const badge = page.getByRole('article', { name: 'assets/badge.png' });
		const before = badge.getByRole('img', { name: 'Version 1: assets/badge.png' });
		const after = badge.getByRole('img', { name: 'Now: assets/badge.png' });
		await before.scrollIntoViewIfNeeded();
		// The earlier side is the badge as version 1 had it, read by the comparison, and named so.
		await expect(before).toHaveAttribute('src', /compare=version-1/);
		await expect(badge).toContainText('changed, image');
		await expect(after).not.toHaveAttribute('src', /compare=/);
		await expect(badge).toContainText(
			`Version 1 PNG, 48 × 32 pixels, ${String(BADGE_BEFORE.byteLength)} bytes`
		);
		await expect(badge).toContainText(
			`Now PNG, 48 × 32 pixels, ${String(BADGE_AFTER.byteLength)} bytes`
		);
		await expect
			.poll(() => before.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
			.toBe(48);
		await expect
			.poll(() => after.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
			.toBe(48);
		const shown = await page.request.get(await before.evaluate((img: HTMLImageElement) => img.src));
		expect(new Uint8Array(await shown.body())).toEqual(BADGE_BEFORE);
		// Compared in the other ways too, as in the whole diff.
		await badge.getByRole('button', { name: 'Pixel difference', exact: true }).click();
		await expect(
			badge.getByRole('img', { name: 'The pixels that changed in assets/badge.png, in magenta' })
		).toBeVisible();
		await badge.getByRole('button', { name: 'Side by side', exact: true }).click();

		const binary = page.getByRole('article', { name: 'assets/data.bin' });
		await expect(binary).toContainText(
			'A binary file, so it is not shown as text: 4 KB in version 1, 2 KB now.'
		);

		// Its tick is the current version's for the file's change.
		const tick = page.getByRole('checkbox', { name: /^Reviewed: assets\/badge\.png/ });
		await tick.check();
		await expect(tick).toBeChecked();
	} finally {
		await world.close();
	}
});

test('draws the files shown apart as a part would: an image as pictures, a binary file’s sizes and coloured code', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('tested');
		const repo = GitRepo.open(absolutePath(directory));
		const data = (mark: number) =>
			Uint8Array.from({ length: 4096 }, (_, i) => (i === 9 ? mark : (i * 37) % 251));
		await repo.write('assets/badge.png', BADGE_BEFORE);
		await repo.write('assets/data.bin', data(1));
		await repo.write('src/long.ts', numbered(30));
		await repo.commit('Pictures, data and a long file');
		await repo.write('assets/badge.png', BADGE_AFTER);
		await repo.write('assets/data.bin', data(2));
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 2 ? 'const mine = 2;' : i === 20 ? 'mine 20' : undefined))
		);
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);

		// Version 2: the badge and the data put back as they were, and line 2, so no part holds them.
		await repo.write('assets/badge.png', BADGE_BEFORE);
		await repo.write('assets/data.bin', data(1));
		// Line 20 stays as version 1 had it, so the diff is not empty.
		await repo.write(
			'src/long.ts',
			numbered(30, (i) => (i === 20 ? 'mine 20' : undefined))
		);
		await update(page);
		await expect(page.getByText('Updated to version 2', { exact: false }).first()).toBeVisible();
		await ready(page);
		await page.keyboard.press('C');
		await expect(page.getByRole('region', { name: 'Changes since version 1' })).toBeVisible();
		const apart = page.getByRole('region', { name: 'Changed since, with nothing to tick' });

		await apart.getByRole('button', { name: /^assets\/badge\.png/ }).click();
		const before = apart.getByRole('img', { name: 'Version 1: assets/badge.png' });
		const after = apart.getByRole('img', { name: 'Now: assets/badge.png' });
		// Both sides are read from the changes since, by the file's path in them.
		await expect(before).toHaveAttribute('src', /compare=version-1&apart=1/);
		await expect(after).toHaveAttribute('src', /compare=version-1&apart=1/);
		await expect
			.poll(() => after.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
			.toBe(48);
		const shown = await page.request.get(await before.evaluate((img: HTMLImageElement) => img.src));
		expect(new Uint8Array(await shown.body())).toEqual(BADGE_AFTER);
		await expect(apart).not.toContainText('It has no lines to show.');

		await apart.getByRole('button', { name: /^assets\/data\.bin/ }).click();
		await expect(apart).toContainText(
			'A binary file, so it is not shown as text: 4 KB in version 1, 4 KB now.'
		);

		await apart.getByRole('button', { name: /^src\/long\.ts/ }).click();
		const lines = apart.getByRole('table', { name: 'Lines of src/long.ts, as it was and is now' });
		await expect(lines).toHaveAttribute('aria-busy', 'false');
		// The earlier side's line, coloured from the file as version 1 had it.
		await expect(
			lines.getByRole('row').filter({ hasText: 'const mine = 2;' }).locator('.code-keyword').first()
		).toHaveText('const');
	} finally {
		await world.close();
	}
});

test('the pinned phone switch keeps the chosen comparison and returns to a file absent from it', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 700 });
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('numbered');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write('src/a.txt', numbered(75));
		await repo.write('src/b.txt', numbered(100));
		const { address } = await world.command([], directory);
		await page.goto(address);
		await ready(page);
		const range = page.getByRole('group', { name: 'Diff range' });
		await expect(range).toHaveCount(0);
		await repo.write(
			'src/b.txt',
			numbered(100, (i) => (i >= 30 && i <= 85 ? `edited ${String(i)}` : undefined))
		);
		await update(page);
		await expect(range.getByRole('button', { name: 'Since version 1' })).toBeVisible();
		await repo.write(
			'src/b.txt',
			numbered(100, (i) => (i >= 30 && i <= 85 ? `changed ${String(i)}` : undefined))
		);
		await update(page);
		const whole = range.getByRole('button', { name: 'Whole diff' });
		await expect(range.getByRole('button', { name: 'Since version 2' })).toBeVisible();
		await ready(page);
		const line = (file: string, n: number) =>
			page
				.getByRole('article', { name: file })
				.locator(`[data-reading-line="new:${String(n)}"]`)
				.first()
				.locator('xpath=ancestor::tr');
		const y = (file: string, n: number) =>
			line(file, n).evaluate((row) => row.getBoundingClientRect().top);
		const reading = line('src/b.txt', 48);
		await reading.evaluate((row) => {
			window.scrollBy(0, row.getBoundingClientRect().top - 255);
		});
		await expect(range).toBeInViewport();
		const first = await y('src/b.txt', 48);
		await range.getByRole('combobox').selectOption('version-1');
		const since = range.getByRole('button', { name: 'Since version 1' });
		await expect(since).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(async () => Math.abs((await y('src/b.txt', 48)) - first)).toBeLessThan(2);
		await whole.click();
		await expect(whole).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(async () => Math.abs((await y('src/b.txt', 48)) - first)).toBeLessThan(2);
		await line('src/a.txt', 30).evaluate((row) => {
			row.scrollIntoView({ block: 'center' });
		});
		const earlier = await y('src/a.txt', 30);
		await page.keyboard.press('C');
		await expect(since).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByRole('article', { name: 'src/a.txt' })).toHaveCount(0);
		await whole.click();
		await expect.poll(async () => Math.abs((await y('src/a.txt', 30)) - earlier)).toBeLessThan(2);
		await page.reload();
		await ready(page);
		await expect(since).toHaveAttribute('aria-pressed', 'false');
		await page.setViewportSize({ width: 320, height: 700 });
		await expect(range).toBeInViewport({ ratio: 1 });
		expect(await range.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(46);
		await since.click();
		await expect(page).toHaveURL(/since=version-1/);
	} finally {
		await world.close();
	}
});
