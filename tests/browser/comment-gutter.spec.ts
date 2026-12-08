import { expect, test } from '@playwright/test';
import { absolutePath, GitRepo } from '../support/git-repo.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';

// Journeys drive the keyboard. The pointer, and a browser let in by a link, are exercised here.
test('pressing a line number opens the menu under it, Comment or Flag, and dragging takes a range on that side', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file.getByRole('button', { name: 'Show all 8 unchanged lines above' }).click();
		const line = (number: number, side: 'before' | 'after') =>
			file.getByRole('button', {
				name: `Comment on, flag or ask about line ${String(number)}, ${side}`,
				exact: true
			});
		const middle = async (target: ReturnType<typeof line>) => {
			await target.scrollIntoViewIfNeeded();
			const box = await target.boundingBox();
			if (box === null) throw new Error('The line number must be drawn');
			return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		};

		// One press: the menu opens under that line, Comment or Flag.
		const choose = async (words: string, kind: 'Comment on' | 'Flag') => {
			const button = file.getByRole('button', {
				name: kind === 'Flag' ? `Flag ${words} to look at again` : `Comment on ${words}`,
				exact: true
			});
			await expect(
				file.getByRole('button', { name: `Comment on ${words}`, exact: true })
			).toBeFocused();
			await button.click();
		};
		await line(4, 'after').click();
		await choose('After, line 4', 'Comment on');
		const one = page.getByRole('form', { name: 'New comment on After, line 4', exact: true });
		await expect(one.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await expect(line(4, 'after')).toHaveAttribute('aria-pressed', 'true');
		// The same line again goes back to the box that is there, and makes no second one.
		await line(4, 'after').click();
		await choose('After, line 4', 'Comment on');
		await expect(page.getByRole('form', { name: /^New comment/ })).toHaveCount(1);
		await one.getByRole('button', { name: 'Discard', exact: true }).click();
		await expect(one).toHaveCount(0);
		await expect(line(4, 'after')).not.toHaveAttribute('aria-pressed', 'true');

		// A drag over the numbers of one side takes the lines between.
		const from = await middle(line(1, 'before'));
		const to = await middle(line(3, 'before'));
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 5 });
		for (const number of [1, 2, 3]) {
			await expect(line(number, 'before')).toHaveAttribute('aria-pressed', 'true');
		}
		await expect(line(2, 'after')).not.toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByRole('form', { name: /^New comment/ })).toHaveCount(0);
		await page.mouse.up();
		await choose('Before, lines 1–3', 'Comment on');
		const range = page.getByRole('form', { name: 'New comment on Before, lines 1–3', exact: true });
		await expect(range.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await expect(page.getByRole('form', { name: /^New comment/ })).toHaveCount(1);
		// Only one number in the file is a stop for Tab.
		await expect(file.locator('button.pick-line[tabindex="0"]')).toHaveCount(1);
		await range.getByRole('textbox', { name: 'Comment' }).fill('Three lines.');
		await range.getByRole('button', { name: 'Save comment', exact: true }).click();
		const saved = file.getByRole('article', { name: 'Your comment on Before, lines 1–3' });
		await expect(saved).toContainText('Three lines.');
		// It is drawn under the last of its lines.
		const lastRow = await line(3, 'before').boundingBox();
		const comment = await saved.boundingBox();
		const nextRow = await line(4, 'before').boundingBox();
		if (lastRow === null || comment === null || nextRow === null) throw new Error('not drawn');
		expect(comment.y).toBeGreaterThan(lastRow.y);
		expect(comment.y).toBeLessThan(nextRow.y);

		// Flag, from the menu: saved at once, drawn under its line, and the keyboard back on it.
		await line(5, 'after').click();
		await choose('After, line 5', 'Flag');
		await expect(file.getByRole('article', { name: 'Your flag on After, line 5' })).toBeVisible();
		await expect(line(5, 'after')).toBeFocused();

		// Shift with a press takes the lines from where the keyboard was to there.
		await line(6, 'after').focus();
		await line(8, 'after').click({ modifiers: ['Shift'] });
		await choose('After, lines 6–8', 'Comment on');
		const unsaved = page.getByRole('form', {
			name: 'New comment on After, lines 6–8',
			exact: true
		});
		await expect(unsaved).toBeVisible();

		// A comment being written among the lines is listed in the draft at the foot of the page,
		// with the way back to it.
		await page.getByRole('heading', { level: 1 }).scrollIntoViewIfNeeded();
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		const list = page.getByRole('region', { name: 'Draft comments' });
		await expect(
			list.getByRole('heading', { name: 'Draft comments: 1 comment and 1 flag' })
		).toBeVisible();
		const waiting = list.getByRole('list', { name: 'Comments not saved yet' });
		await expect(waiting).toContainText('Not saved yet: src/lexer.ts After, lines 6–8');
		await waiting
			.getByRole('button', {
				name: 'Go to the comment you are writing: src/lexer.ts, After, lines 6–8'
			})
			.click();
		await expect(unsaved.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await expect(unsaved).toBeInViewport();

		// With nothing typed the page can be left; with words not saved, the browser asks first.
		await unsaved.getByRole('textbox', { name: 'Comment' }).fill('Not saved yet.');
		const question = page.waitForEvent('dialog');
		void page.evaluate(() => {
			location.reload();
		});
		const dialog = await question;
		expect(dialog.type()).toBe('beforeunload');
		await dialog.dismiss();
		await expect(unsaved.getByRole('textbox', { name: 'Comment' })).toHaveValue('Not saved yet.');
	} finally {
		await world.close();
	}
});

test('words typed in a box are kept when the page is left by its own links and come back to', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const delve = page.url();
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file.getByRole('button', { name: 'Show all 8 unchanged lines above' }).click();
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 2, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 2', exact: true }).click();
		const typed = 'Kept through the list of Delves.';
		await page
			.getByRole('form', { name: 'New comment on After, line 2', exact: true })
			.getByRole('textbox', { name: 'Comment' })
			.fill(typed);
		// The draft at the foot of the page is opened, and stays open on coming back.
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		// Back on the Delve its unchanged lines are folded again, so the box waits in the list.
		const waiting = page.getByRole('form', {
			name: 'New comment on src/lexer.ts, After, line 2',
			exact: true
		});
		const words = waiting.getByRole('textbox', { name: 'Comment' });
		const questions: string[] = [];
		page.on('dialog', (dialog) => {
			questions.push(dialog.type());
			void dialog.dismiss();
		});

		// To the list of Delves and back with the browser's Back.
		await page.getByRole('link', { name: 'diff delver' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Your Delves' })).toBeVisible();
		await expect(page.getByText('Something you were writing here is not saved yet.')).toBeVisible();
		await page.goBack();
		await expect(page).toHaveURL(delve);
		await expect(words).toHaveValue(typed);

		// By the link at the top of every page, and back by the Delve's own link in the list.
		await page.getByRole('link', { name: 'diff delver', exact: true }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Your Delves' })).toBeVisible();
		await page.getByRole('link', { name: 'Uncommitted changes' }).click();
		await expect(page).toHaveURL(delve);
		await expect(words).toHaveValue(typed);
		// None of that asked anything: nothing was at risk.
		expect(questions).toEqual([]);

		// Saved from where it waits, it is a comment, and nothing is left unsaved.
		await waiting.getByRole('button', { name: 'Save comment', exact: true }).click();
		await expect(page.getByRole('heading', { name: 'Draft comments (1)' })).toBeVisible();
		await page.getByRole('link', { name: 'diff delver' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Your Delves' })).toBeVisible();
		await expect(page.getByText('Something you were writing here is not saved yet.')).toHaveCount(
			0
		);
	} finally {
		await world.close();
	}
});

test('a comment is changed in one box, holds what was typed exactly, and shows what cannot be seen', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file
			.getByRole('button', { name: 'Comment on, flag or ask about line 12, after', exact: true })
			.click();
		await file.getByRole('button', { name: 'Comment on After, line 12', exact: true }).click();
		const box = page.getByRole('form', { name: 'New comment on After, line 12', exact: true });
		const words = box.getByRole('textbox', { name: 'Comment' });
		const save = box.getByRole('button', { name: 'Save comment', exact: true });

		// A paste longer than a comment holds is not cut short: it is all there, and the box says so.
		await words.fill('x'.repeat(10_050));
		await expect(words).toHaveValue('x'.repeat(10_050));
		await expect(box.getByRole('status')).toHaveText(
			'50 characters too long: a comment holds up to 10,000. Shorten it to save.'
		);
		await expect(save).toHaveAttribute('aria-disabled', 'true');
		await words.fill('x'.repeat(10_001));
		await expect(box.getByRole('status')).toContainText('1 character too long');

		// Characters that are not seen, or turn text round, are written out where the
		// comment is drawn; a tab and a line break are drawn as they are.
		const typed = 'Is this safe\u202Etxt.exe?\n\tzero\u200Bwidth';
		await words.fill(typed);
		await expect(box.getByRole('status')).toHaveCount(0);
		await save.click();
		const saved = file.getByRole('article', { name: 'Your comment on After, line 12' });
		await expect(saved.locator('.words')).toHaveText(
			'Is this safe\\u202Etxt.exe?\n\tzero\\u200Bwidth',
			{
				useInnerText: true
			}
		);
		await expect(saved.locator('.escape')).toHaveText(['\\u202E', '\\u200B']);

		// With the list open the comment is drawn twice, and changed in one box: where Edit was pressed.
		await page.getByRole('button', { name: 'Your review', exact: true }).click();
		// The list takes the lower part of the window, over the comment among the lines: the page
		// is scrolled to bring it above, as a person would.
		await page.mouse.move(600, 200);
		await page.mouse.wheel(0, 400);
		const listed = page
			.getByRole('region', { name: 'Draft comments' })
			.getByRole('article', { name: 'Your comment on src/lexer.ts, After, line 12' });
		await saved.getByRole('button', { name: 'Edit your comment on After, line 12' }).click();
		const editing = page.getByRole('form', { name: /^Editing your comment/ });
		await expect(editing).toHaveCount(1);
		await expect(file.getByRole('form', { name: /^Editing your comment/ })).toHaveCount(1);
		// The words kept are exactly the ones typed.
		await expect(editing.getByRole('textbox', { name: 'Comment' })).toHaveValue(typed);
		await expect(listed).toContainText('You are changing its words under its lines, in the diff.');
		// Edit pressed in the list brings the same box, with what it holds, there.
		await editing.getByRole('textbox', { name: 'Comment' }).fill('Half changed.');
		await listed
			.getByRole('button', { name: 'Edit your comment on src/lexer.ts, After, line 12' })
			.click();
		await expect(editing).toHaveCount(1);
		await expect(listed.getByRole('form', { name: /^Editing your comment/ })).toHaveCount(1);
		await expect(editing.getByRole('textbox', { name: 'Comment' })).toHaveValue('Half changed.');
		await expect(saved).toContainText(
			'You are changing its words in the list of comments, in your draft review at the foot of the page.'
		);
		await editing.getByRole('button', { name: 'Save changes', exact: true }).click();
		await expect(editing).toHaveCount(0);
		await expect(saved.locator('.words')).toHaveText('Half changed.');
		await expect(listed.locator('.words')).toHaveText('Half changed.');
	} finally {
		await world.close();
	}
});

test('a browser let in by a link is told under the line how to turn comments on, and the box opens once it may', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto(await world.agentLink(repo));
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'src/lexer.ts' });
		await file.getByRole('button', { name: 'Show all 8 unchanged lines above' }).click();
		const line = file.getByRole('button', {
			name: 'Comment on, flag or ask about line 2, after',
			exact: true
		});
		await line.click();
		const off = file.getByRole('region', { name: 'Comments are off in this browser' });
		await expect(off).toBeVisible();
		await expect(page.getByRole('form', { name: /^New comment/ })).toHaveCount(0);
		await expect(line).toHaveAttribute('aria-pressed', 'true');

		// Put away, it leaves the line as it was.
		await file.getByRole('button', { name: 'Not now', exact: true }).click();
		await expect(off).toHaveCount(0);
		await expect(line).toBeFocused();
		await expect(line).not.toHaveAttribute('aria-pressed', 'true');

		// Asked again and turned on: the comment that was asked for is started.
		await line.click();
		await off.getByRole('button', { name: 'Turn on comments in this browser' }).click();
		await expect(off.getByText('A new tab has opened with comments turned on.')).toBeVisible();
		const opened = world.openedWindow();
		if (opened === undefined) throw new Error('diff delver opened no window');
		// Pressed again at once, by the notice in the bar: no second window, and it says why.
		const top = page.getByRole('region', { name: 'Comments are off in this browser' }).first();
		await page.getByRole('button', { name: 'Turn on', exact: true }).click();
		await expect(top.getByText('A window was opened a moment ago.')).toBeVisible();
		expect(world.openedWindow()).toBeUndefined();
		const tab = await page.context().newPage();
		try {
			await tab.goto(opened);
			await expect(tab.getByRole('button', { name: 'Your review', exact: true })).toBeVisible();
			await expect(tab.getByRole('button', { name: 'Comments are off', exact: true })).toHaveCount(
				0
			);
		} finally {
			await tab.close();
		}
		await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
		const box = page.getByRole('form', { name: 'New comment on After, line 2', exact: true });
		await expect(box.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await expect(off).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('a tab whose window opened in another browser says so when it is come back to', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto(await world.agentLink(repo));
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const off = page.getByRole('region', { name: 'Comments are off in this browser' });
		await page.getByRole('button', { name: 'Comments are off', exact: true }).click();
		await expect(off).toContainText(
			'This page was opened from a link, so you can read and tick here, but not comment yet. Press the button and diff delver opens this Delve in a window where you can.'
		);
		await off.getByRole('button', { name: 'Turn on comments in this browser' }).click();
		await expect(off.getByText('A new tab has opened with comments turned on.')).toBeVisible();
		// The window opened somewhere this browser never sees: coming back, comments are still off.
		expect(world.openedWindow()).toBeDefined();
		await page.evaluate(() => window.dispatchEvent(new FocusEvent('focus')));
		await expect(off.getByText('Still off in this tab?')).toBeVisible();
		await expect(off).toContainText('The new tab opens in your system’s default browser.');
		await expect(off.locator('code')).toHaveText(/ --no-open$/);
		await expect(off.getByRole('button', { name: 'Copy the command' })).toBeVisible();
	} finally {
		await world.close();
	}
});

test('horizontal navigation draws the far side of a long replacement without drawing the intervening chunks', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('long-file');
		const repo = GitRepo.open(absolutePath(directory));
		await repo.write('data/rows.txt', 'new first line\nnew second line\n');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const file = page.getByRole('article', { name: 'data/rows.txt' });
		await file.getByRole('button', { name: 'Show this large change' }).click();
		const first = file.getByRole('button', {
			name: 'Comment on, flag or ask about line 1, before',
			exact: true
		});
		const far = file.getByRole('button', {
			name: 'Comment on, flag or ask about line 1, after',
			exact: true
		});
		const middle = file.getByRole('button', {
			name: 'Comment on, flag or ask about line 10000, before',
			exact: true
		});
		await expect(first).toBeVisible();
		// `c` goes from the file to its lines, at the first one on the screen.
		await page.keyboard.press('c');
		await expect(first).toBeFocused();
		await expect(far).toHaveCount(0);
		await page.keyboard.press('ArrowRight');
		await expect(far).toBeFocused();
		await expect(middle).toHaveCount(0);
		await page.keyboard.press('ArrowLeft');
		await expect(
			file.getByRole('button', {
				name: 'Comment on, flag or ask about line 40000, before',
				exact: true
			})
		).toBeFocused();
		await expect(middle).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('a click on a line puts the keyboard there, and leaves text being selected alone', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('reading');
		await page.goto((await world.command([], repo)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		const lexer = page.getByRole('article', { name: 'src/lexer.ts' });
		const number = (file: typeof lexer, line: number, side: 'before' | 'after') =>
			file.getByRole('button', {
				name: `Comment on, flag or ask about line ${String(line)}, ${side}`,
				exact: true
			});
		const code = (file: typeof lexer, line: number, side: 'before' | 'after') =>
			file
				.locator('tr', {
					has: page.getByRole('button', {
						name: `Comment on, flag or ask about line ${String(line)}, ${side}`,
						exact: true
					})
				})
				.locator('td.code');

		// The code of an unchanged line: the keyboard is on its number, and `c` comments there.
		await code(lexer, 10, 'after').click();
		await expect(number(lexer, 10, 'after')).toBeFocused();
		// The number is marked, whether or not the browser draws a ring for a focus a press moved.
		await expect(number(lexer, 10, 'after')).toHaveCSS('box-shadow', /inset/);
		await expect(number(lexer, 11, 'after')).toHaveCSS('box-shadow', 'none');
		await expect(page.getByRole('form', { name: /^New comment/ })).toHaveCount(0);
		await page.keyboard.press('c');
		const box = page.getByRole('form', { name: 'New comment on After, line 10', exact: true });
		await expect(box.getByRole('textbox', { name: 'Comment' })).toBeFocused();
		await box.getByRole('button', { name: 'Discard', exact: true }).click();
		// A removed line's number is on its own side.
		await code(lexer, 12, 'before').click();
		await expect(number(lexer, 12, 'before')).toBeFocused();

		// A drag that selects text keeps its selection, and the keyboard stays where it was.
		// Once the lines' colours have come: colours that come while code is being
		// selected are `colours-keep-selection.spec.ts`'s to check.
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		const start = await code(lexer, 9, 'after').boundingBox();
		const end = await code(lexer, 11, 'after').boundingBox();
		if (start === null || end === null) throw new Error('The lines must be drawn');
		await page.mouse.move(start.x + 40, start.y + start.height / 2);
		await page.mouse.down();
		await page.mouse.move(end.x + 120, end.y + end.height / 2, { steps: 5 });
		await page.mouse.up();
		const selected = () => page.evaluate(() => window.getSelection()?.toString() ?? '');
		expect(await selected()).toContain('Words are split on white space.');
		await expect(number(lexer, 11, 'after')).not.toBeFocused();
		// A click that only puts the selection away moves nothing either.
		await code(lexer, 10, 'after').click();
		await expect(number(lexer, 10, 'after')).not.toBeFocused();
		// A double click selects a word, as it always has.
		await code(lexer, 10, 'after').dblclick({ position: { x: 60, y: 8 } });
		expect(await selected()).not.toBe('');

		// A click in another file's header, on no control of it, makes that file the one `r` marks.
		const models = page.getByRole('article', { name: 'app/models.py' });
		// The first click puts the word selected away, the second says where the reader is.
		await models.locator('header .size').click();
		await models.locator('header .size').click();
		await page.keyboard.press('r');
		await expect(models.getByRole('checkbox', { name: /^Reviewed: / })).toBeChecked();
		await expect(lexer.getByRole('checkbox', { name: /^Reviewed: / })).not.toBeChecked();

		// Side by side, the side clicked is the side the keyboard is on.
		const pairs = page.getByRole('article', { name: 'src/pairs.ts' });
		await pairs
			.getByRole('button', { name: 'Comment on, flag or ask about line 4, after', exact: true })
			.focus();
		await page.keyboard.press('s');
		const row = pairs.locator('tr', {
			has: page.getByRole('button', {
				name: 'Comment on, flag or ask about line 5, before',
				exact: true
			})
		});
		await row.locator('td.code').first().click();
		await expect(number(pairs, 5, 'before')).toBeFocused();
		await row.locator('td.code').last().click();
		await expect(number(pairs, 5, 'after')).toBeFocused();
	} finally {
		await world.close();
	}
});

test('dragging a removed line into shared context keeps the before side in a narrow window', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('shop');
		await page.goto((await world.command([], repo)).address);
		const cart = page.getByRole('article', { name: 'src/cart.ts' });
		const origin = cart.getByRole('button', {
			name: 'Comment on, flag or ask about line 3, before'
		});
		const context = cart.getByRole('button', {
			name: 'Comment on, flag or ask about line 3, after'
		});
		await expect(origin).toBeVisible();
		const from = await origin.boundingBox();
		const to = await context.boundingBox();
		if (from === null || to === null) throw new Error('The compact gutter must be drawn.');
		await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2);
		await page.mouse.up();
		await expect(
			cart.getByRole('button', { name: 'Comment on Before, lines 2–3', exact: true })
		).toBeFocused();
	} finally {
		await world.close();
	}
});
