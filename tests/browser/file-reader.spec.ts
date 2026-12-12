import { expect, test, type Page } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';
import { changedNumber, showChange } from '../support/reader-change.ts';
import { MOST_MARKS_ON_A_LONG_LINE } from '#lib/core/search/marks.ts';

async function openFile(page: Page, path: string, query: string): Promise<void> {
	await page.keyboard.press('t');
	const input = page.getByRole('combobox', { name: 'File name or path' });
	await expect(input).toBeFocused();
	await input.fill(query);
	await expect(page.getByRole('option', { name: path + ' Changed', exact: true })).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog', { name: path })).toBeVisible();
}

for (const { reload, startPinned, name } of [
	{ reload: false, startPinned: false, name: 'after an update' },
	{ reload: true, startPinned: false, name: 'after an update and reload' },
	{
		reload: true,
		startPinned: true,
		name: 'after updating and reloading an initially pinned Delve'
	}
]) {
	test(`Forward opens the reader’s own version ${name}`, async ({ page }) => {
		const world = await makeJourneyWorld();
		try {
			const directory = await world.repository('reading');
			const repo = GitRepo.open(absolutePath(directory));
			const path = 'src/price.ts';
			await repo.write(path, 'export const original = 0;\n');
			await repo.commit('Start price file');
			await repo.write(path, 'export const first = "one";\n');
			const address = new URL((await world.command([], directory)).address);
			if (startPinned) address.searchParams.set('version', '1');
			await page.goto(address.href);
			await expect(page.locator('html[data-ready]')).toHaveCount(1);
			const part = page.getByRole('article', { name: path });
			const first = part.getByRole('row', { name: /export const first/ });
			await first.scrollIntoViewIfNeeded();
			await page.keyboard.press('b');
			await expect(page.getByText(new RegExp(`^Bookmarked ${path}, line`))).toBeVisible();
			const draft = page
				.getByRole('form', { name: /^New comment/ })
				.getByRole('textbox', { name: 'Comment', exact: true });
			if (!reload) {
				await part
					.getByRole('button', { name: 'Comment on, flag or ask about line 1, after' })
					.click();
				await part.getByRole('button', { name: 'Comment on After, line 1', exact: true }).click();
				await draft.fill('Keep this draft through history.');
				await page.getByRole('button', { name: 'Open file', exact: true }).focus();
			}

			await openFile(page, path, 'price.ts');
			const reader = page.getByRole('dialog', { name: path });
			await expect(reader.locator('.code-string')).toHaveText('"one"');
			const originalAddress = page.url();
			expect(new URL(originalAddress).searchParams.get('version')).toBe('1');
			await page.goBack();
			await expect(reader).toBeHidden();

			await repo.write(path, 'export const second = "two";\n');
			await page.evaluate(() => window.dispatchEvent(new Event('focus')));
			await page.getByRole('button', { name: 'Update', exact: true }).click();
			await expect(page.getByRole('heading', { name: /Updated to version 2/ })).toBeVisible();
			if (startPinned) expect(new URL(page.url()).searchParams.has('version')).toBe(false);
			if (reload) await page.reload();
			await expect(part.getByRole('row', { name: /export const second/ })).toBeVisible();

			await page.goForward();
			await expect(page).toHaveURL(originalAddress);
			await expect(reader.locator('code')).toHaveText('export const first = "one";');
			await expect(reader.locator('.code-string')).toHaveText('"one"');
			if (!startPinned) {
				await reader.getByRole('button', { name: 'Show before' }).click();
				await expect(reader.locator('code')).toHaveText('export const original = 0;');
				expect(new URL(page.url()).searchParams.get('version')).toBe('1');
				await reader.getByRole('button', { name: 'Show after' }).click();
				await expect(page).toHaveURL(originalAddress);
			}
			await showChange(reader, 1);
			await expect(reader).toBeHidden();
			expect(new URL(page.url()).searchParams.get('version')).toBe('1');
			await expect(first).toBeFocused();
			if (!reload) await expect(draft).toHaveValue('Keep this draft through history.');
			if (startPinned) {
				await page.reload();
				expect(new URL(page.url()).searchParams.get('version')).toBe('1');
				await expect(first).toBeVisible();
				await expect(part.getByRole('row', { name: /export const second/ })).toHaveCount(0);
			}
			await page.goBack();
			await expect(page).toHaveURL(originalAddress);
			await expect(reader.locator('.code-string')).toHaveText('"one"');
			await page.goBack();
			await expect(reader).toBeHidden();
			await expect(part.getByRole('row', { name: /export const second/ })).toBeVisible();
		} finally {
			await world.close();
		}
	});
}

test('reopening the reader cancels a gutter jump waiting for its part', async ({ page }) => {
	const world = await makeJourneyWorld();
	const release = Promise.withResolvers<undefined>();
	try {
		const path = 'data/rows.txt';
		await page.goto((await world.command([], await world.repository('long-file'))).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const large = page.getByRole('button', { name: 'Show this large change' });
		await expect(large).toBeVisible();
		await openFile(page, path, 'rows');
		const reader = page.getByRole('dialog', { name: path });
		const gutter = changedNumber(reader, 1);
		const requested = Promise.withResolvers<undefined>();
		await page.route(
			'**/part?*',
			async (route) => {
				requested.resolve(undefined);
				await release.promise;
				await route.continue();
			},
			{ times: 1 }
		);
		await showChange(reader, 1);
		await requested.promise;
		await expect(reader).toBeHidden();
		await page.goForward();
		await expect(gutter).toBeVisible();
		const answered = page.waitForResponse((response) =>
			new URL(response.url()).pathname.endsWith('/part')
		);
		release.resolve(undefined);
		await (await answered).finished();
		await page.goBack();
		await expect(reader).toBeHidden();
		await expect(large).toBeVisible();
	} finally {
		release.resolve(undefined);
		await world.close();
	}
});

test('the reader marks what a search of the repository looked for, from its address', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('reading');
		const repo = GitRepo.open(absolutePath(directory));
		const path = 'src/price.ts';
		await repo.write(path, 'export const price = 0;\n');
		await repo.write('notes.txt', 'Before\n');
		await repo.commit('Start');
		await repo.write(path, 'export const price = 1;\nexport const Price = price + 1; // ​ price\n');
		await repo.write('notes.txt', 'After the price\n');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);

		await page.keyboard.press('/');
		await page.keyboard.type('price');
		await page.getByRole('radio', { name: 'Whole repository' }).check();
		await page
			.getByRole('region', { name: 'Matching lines' })
			.getByRole('button', { name: /^Line 2 export const Price/ })
			.click();
		const reader = page.getByRole('dialog', { name: path });
		const marks = reader.locator('mark.match');
		const current = reader.locator('mark.match.current');
		const target = reader.locator('.reader-row[aria-current="location"]');
		const expectMarked = async (all: number, onTarget: readonly string[]): Promise<void> => {
			await expect(marks).toHaveCount(all);
			await expect(current).toHaveText(onTarget);
			await expect(target.locator('mark.match')).toHaveCount(onTarget.length);
			// The marks lie over the line's colours and its escapes, which are drawn still.
			await expect(target.locator('.code-keyword').first()).toBeVisible();
			await expect(target.locator('.escape')).toHaveCount(1);
		};
		await expectMarked(4, ['Price', 'price', 'price']);
		const address = new URL(page.url());
		expect(address.searchParams.get('search')).toBe('price');
		expect(address.searchParams.get('matchCase')).toBe('false');
		expect(address.searchParams.get('line')).toBe('2');

		await page.reload();
		await expectMarked(4, ['Price', 'price', 'price']);
		await page.goBack();
		await expect(reader).toBeHidden();
		await page.goForward();
		await expectMarked(4, ['Price', 'price', 'price']);

		// The other side, closing the reader and a file opened another way forget the search,
		// though each holds the text searched for.
		const searchLeft = (): string[] => {
			const query = new URL(page.url()).searchParams;
			return ['line', 'search', 'matchCase'].filter((name) => query.has(name));
		};
		await reader.getByRole('button', { name: 'Show before' }).click();
		await expect(reader.locator('code')).toHaveText('export const price = 0;');
		await expect(marks).toHaveCount(0);
		expect(searchLeft()).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(reader).toBeHidden();
		expect(searchLeft()).toEqual([]);
		await openFile(page, 'notes.txt', 'notes');
		const notes = page.getByRole('dialog', { name: 'notes.txt' });
		await expect(notes.locator('code')).toHaveText('After the price');
		await expect(notes.locator('mark.match')).toHaveCount(0);
		expect(searchLeft()).toEqual([]);

		address.searchParams.set('matchCase', 'true');
		await page.goto(address.href);
		await expectMarked(3, ['price', 'price']);

		// An address whose search cannot be read opens the reader at its line, unmarked.
		address.searchParams.set('matchCase', 'perhaps');
		await page.goto(address.href);
		await expect(target).toBeVisible();
		await expect(marks).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('the reader marks a search on a line too long to colour, and brings its match into view', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('reading');
		const repo = GitRepo.open(absolutePath(directory));
		const path = 'dist/app.min.js';
		await repo.write(path, 'var a=0;\n');
		await repo.commit('Start');
		// A minified line with one match far to the right, and one matching so often its marks are bounded.
		const target = 'var b=' + 'x'.repeat(4_000) + ';needle();' + 'y'.repeat(2_000) + ';\n';
		// And past the first page, another long line, which opens at its left.
		const filler = 'var c=0;\n'.repeat(250);
		await repo.write(
			path,
			'var a=1;\n' + target + 'needle();'.repeat(400) + '\n' + filler + 'z'.repeat(5_000) + '\n'
		);
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const scrolled = (): Promise<number> => page.evaluate(() => window.scrollX);
		const before = await scrolled();

		await page.keyboard.press('/');
		await page.keyboard.type('needle');
		await page.getByRole('radio', { name: 'Whole repository' }).check();
		await page
			.getByRole('region', { name: 'Matching lines' })
			.getByRole('button', { name: /^Line 2 / })
			.click();
		const reader = page.getByRole('dialog', { name: path });
		const row = reader.locator('.reader-row[aria-current="location"]');
		const current = row.locator('mark.match.current');
		await expect(current).toHaveText('needle');
		await expect(reader.locator('mark.match')).toHaveCount(1 + MOST_MARKS_ON_A_LONG_LINE);

		const lines = reader.locator('.reader-body');
		await expect
			.poll(async () => {
				const box = await lines.boundingBox();
				const mark = await current.boundingBox();
				if (box === null || mark === null) return false;
				return mark.x >= box.x && mark.x + mark.width <= box.x + box.width;
			})
			.toBe(true);
		await expect(current).toBeInViewport();
		expect(await scrolled()).toBe(before);
		// The line's number stays at the reader's left, so it still says which line this is.
		const number = await row.locator('.gutter').boundingBox();
		const box = await lines.boundingBox();
		expect(number !== null && box !== null && number.x >= box.x && number.x < box.x + 100).toBe(
			true
		);

		await reader.getByRole('button', { name: 'Next lines' }).click();
		await expect(reader.locator('.reader-row').first()).toContainText('201');
		expect(await lines.evaluate((element) => element.scrollLeft)).toBe(0);
	} finally {
		await world.close();
	}
});

test('Escape, pressed again and again in a comment with words in the reader, keeps the reader and the words', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('reading');
		const repo = GitRepo.open(absolutePath(directory));
		const path = 'src/price.ts';
		await repo.write(path, 'export const original = 0;\n');
		await repo.commit('Start price file');
		await repo.write(path, 'export const first = "one";\n');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await openFile(page, path, 'price.ts');
		const reader = page.getByRole('dialog', { name: path });
		const address = page.url();
		await changedNumber(reader, 1).focus();
		await page.keyboard.press('c');
		const box = reader
			.getByRole('form', { name: /^New comment/ })
			.getByRole('textbox', { name: 'Comment', exact: true });
		await expect(box).toBeFocused();
		await page.keyboard.type('Words worth keeping.');
		for (let press = 0; press < 3; press += 1) await page.keyboard.press('Escape');
		await expect(reader).toBeVisible();
		await expect(box).toHaveValue('Words worth keeping.');
		expect(page.url()).toBe(address);
		// Put away from the line's number, the reader leaves the page as it was.
		await changedNumber(reader, 1).focus();
		await page.keyboard.press('Escape');
		await expect(reader).toBeHidden();
		expect(new URL(page.url()).searchParams.has('file')).toBe(false);
	} finally {
		await world.close();
	}
});

test('a comment on the last line of a long file in the reader is brought into view within the reader, not the Delve behind', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const path = 'notes/long.txt';
		const directory = await world.repository('reading');
		const repo = GitRepo.open(absolutePath(directory));
		const lines = (word: string): string =>
			Array.from({ length: 120 }, (_, i) => `${word} ${String(i + 1)}\n`).join('');
		await repo.write(path, lines('old'));
		await repo.commit('Base for the reader comment');
		await repo.write(path, lines('new'));
		await page.setViewportSize({ width: 1000, height: 600 });
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.getByText('Loading the lines…')).toHaveCount(0);
		await openFile(page, path, 'long');
		const reader = page.getByRole('dialog', { name: path });
		const body = reader.locator('.reader-body');
		const last = reader.getByRole('button', { name: /^Comment on or flag line 120\b/ });
		await expect(last).toBeAttached();
		await body.evaluate((scroller) => {
			scroller.scrollTop = scroller.scrollHeight;
		});
		const scrolled = (): Promise<number> => page.evaluate(() => window.scrollY);
		const before = await scrolled();
		await last.click();
		await reader.getByRole('button', { name: /^Comment on .*line 120$/ }).click();
		const field = reader.getByRole('textbox', { name: 'Comment', exact: true });
		await expect(field).toBeFocused();
		const save = reader.getByRole('button', { name: 'Save comment', exact: true });
		const inBody = (element: Element): boolean => {
			const scroller = element.closest('.reader-body');
			if (scroller === null) return false;
			const room = scroller.getBoundingClientRect();
			const box = element.getBoundingClientRect();
			return box.top >= room.top - 1 && box.bottom <= room.bottom + 1;
		};
		await expect.poll(() => save.evaluate(inBody)).toBe(true);
		await expect.poll(() => field.evaluate(inBody)).toBe(true);
		expect(await scrolled()).toBe(before);
	} finally {
		await world.close();
	}
});
