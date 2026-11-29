import { test } from '../support/journey.ts';

test.describe('J18 Draft comments', () => {
	test('the reviewer comments from a line, sees each comment at its lines, and loses nothing to an update', async ({
		journey
	}) => {
		const reading = await journey.repository('reading');

		// A coding agent opened the Delve and gave its link: enough to read and tick.
		await journey.open(await journey.agentLink(reading));
		const off = journey.within(
			journey.byRole('region', { name: 'Comments are off in this browser' })
		);
		const offWords = journey.byRole('button', { name: 'Comments are off', exact: true });
		await journey.expectVisible(offWords);
		await journey.expectHidden(journey.byRole('heading', { name: /^Draft comments/ }));
		await journey.step('Comments are off after an agent’s link');
		await journey.activate(offWords);
		await journey.expectVisible(
			off.byText('you can read and tick here, but not comment yet', { exact: false })
		);
		await journey.step('Why comments are off');

		// One press: diff delver opens the Delve in a window of its own making.
		await journey.activate(off.byRole('button', { name: 'Turn on comments in this browser' }));
		await journey.expectVisible(off.byText('A new tab has opened with comments turned on.'));
		await journey.inAnotherTab(await journey.openedWindow(), async (tab) => {
			await tab.expectVisible(tab.byRole('button', { name: 'Your review', exact: true }));
			await tab.expectHidden(tab.byRole('button', { name: 'Comments are off', exact: true }));
			await tab.step('The tab diff delver opened');
		});
		await journey.returnToPage();
		await journey.expectVisible(journey.byText('Comments are on in this browser now.'));
		const draft = journey.within(journey.byRole('region', { name: 'Your review' }));
		const draftToggle = draft.byRole('button', { name: 'Your review', exact: true });
		await journey.expectFocused(draftToggle);
		await journey.step('Comments turned on with one press');

		const lexer = journey.byRole('article', { name: 'src/lexer.ts', exact: true });
		const file = journey.within(lexer);
		const toggle = file.byRole('button', { name: 'src/lexer.ts', exact: true });
		const expand = file.byRole('button', { name: 'Show all 8 unchanged lines above' });
		const line = (number: number, side: 'before' | 'after') =>
			file.byRole('button', {
				name: `Comment on, flag or ask about line ${String(number)}, ${side}`,
				exact: true
			});
		const reviewed = file.byRole('checkbox', { name: 'Reviewed: src/lexer.ts' });
		const unreadOnly = journey.byRole('button', {
			name: 'View: filtered, showing only what you have not reviewed'
		});
		const box = (name: string) => {
			const form = journey.within(journey.byRole('form', { name, exact: true }));
			return {
				form,
				words: form.byRole('textbox', { name: 'Comment', exact: true }),
				save: form.byRole('button', { name: 'Save comment', exact: true })
			};
		};

		// From a file, `c` goes to its lines; the arrow keys move, Shift with them takes several.
		await journey.activate(expand);
		await journey.expectVisible(line(1, 'after'));
		await journey.press('c');
		await journey.expectFocused(line(1, 'after'));
		await journey.press('ArrowLeft');
		await journey.expectFocused(line(1, 'before'));
		await journey.press('Shift+ArrowDown');
		await journey.expectFocused(line(2, 'before'));
		await journey.expectState(line(1, 'before'), { pressed: true });
		await journey.expectState(line(2, 'before'), { pressed: true });
		await journey.step('Two lines taken with the keyboard');

		// `c` on a line opens the box under it, for the lines taken.
		await journey.press('c');
		const first = box('New comment on Before, lines 1–2');
		await journey.expectFocused(first.words);
		await journey.type('Can we shorten this introduction?');
		await journey.step('Writing a comment under its lines');

		// Its lines put away, the box waits in the draft at the foot of the page with what was typed.
		await journey.activate(toggle);
		await journey.expectState(toggle, { expanded: false });
		await journey.expectVisible(draft.byText('1 comment being written', { exact: true }));
		await journey.activate(draftToggle);
		await journey.expectState(draftToggle, { expanded: true });
		const waiting = box('New comment on src/lexer.ts, Before, lines 1–2');
		await journey.expectVisible(waiting.form.byText('Its lines are not on the page now'));
		await journey.activate(reviewed, 'Space');
		await journey.press('u');
		await journey.expectVisible(unreadOnly);
		await journey.expectHidden(lexer);
		await journey.activate(waiting.save);
		await journey.expectVisible(draft.byRole('heading', { name: 'Draft comments (1)' }));

		// Saved, it is shown at its lines.
		await journey.press('u');
		await journey.activate(reviewed, 'Space');
		await journey.expectState(toggle, { expanded: true });
		const saved = journey.within(
			file.byRole('article', { name: 'Your comment on Before, lines 1–2' })
		);
		await journey.expectVisible(saved.byText('Can we shorten this introduction?'));
		await journey.expectVisible(saved.byText('written just now'));
		await journey.step('The comment shown at its lines');

		// Its words are changed in place, in a box that starts with them.
		await journey.activate(
			saved.byRole('button', { name: 'Edit your comment on Before, lines 1–2', exact: true })
		);
		const changing = journey.within(
			file.byRole('form', { name: 'Editing your comment on Before, lines 1–2', exact: true })
		);
		const words = changing.byRole('textbox', { name: 'Comment', exact: true });
		await journey.expectFocused(words);
		await journey.expectState(words, { value: 'Can we shorten this introduction?' });
		await journey.press('End');
		await journey.type(' It runs to eight lines.');
		await journey.activate(changing.byRole('button', { name: 'Save changes', exact: true }));
		await journey.expectVisible(
			saved.byText('Can we shorten this introduction? It runs to eight lines.')
		);
		await journey.expectVisible(saved.byText('written just now, edited just now'));
		await journey.expectFocused(
			file.byRole('article', { name: 'Your comment on Before, lines 1–2' })
		);
		await journey.step('A comment edited in place');

		// One line: `c` to the lines, the first on the screen, `c` again on the line.
		await journey.press('j');
		await journey.press('k');
		await journey.expectFocused(toggle);
		await journey.press('c');
		await journey.expectFocused(line(1, 'after'));
		await journey.press('c');
		const second = box('New comment on After, line 1');
		await journey.expectFocused(second.words);
		await journey.type('Keep the heading on the after side.');

		// Another command brings the Delve up to date while this tab still shows version 1.
		await journey.editFile(reading, 'src/comment-follow-up.ts', 'export const heading = "Shop";\n');
		const newer = await journey.command([], reading);
		await journey.activate(second.save);
		await journey.expectText(second.form.byRole('alert'), 'updated to version 2');
		await journey.step('A stale save keeps the comment', {
			refusals: [{ route: '/api/diffs/[id]/comments', status: 409 }]
		});

		// On the new version it waits, with its words, for a line of that version.
		await journey.activate(
			second.form.byRole('button', { name: 'Show the new version', exact: true })
		);
		const moving = box('New comment on src/lexer.ts, After, line 1');
		await journey.expectVisible(moving.form.byText('These lines are in version 1'));
		await journey.expectState(moving.save, { disabled: true });
		await journey.expectState(moving.words, { value: 'Keep the heading on the after side.' });
		await journey.step('The comment waits for a line of the new version');

		await journey.press('s');
		await journey.activate(expand);
		await journey.expectVisible(line(1, 'after'));
		await journey.press('c');
		await journey.expectFocused(line(1, 'after'));
		await journey.press('c');
		await journey.expectFocused(second.words);
		await journey.expectState(second.words, { value: 'Keep the heading on the after side.' });
		await journey.activate(second.save);
		await journey.expectVisible(draft.byRole('heading', { name: 'Draft comments (2)' }));
		await journey.expectVisible(
			journey
				.within(file.byRole('article', { name: 'Your comment on After, line 1' }))
				.byText('Keep the heading on the after side.')
		);
		await journey.step('Saved on the new version, side by side');

		// Every comment is listed in the draft, still open, with the version an earlier one was written on.
		// Come back to from the list: opened again in place, the browser would put the page back
		// where it was scrolled while its files' lines are still coming.
		await journey.open('/');
		await journey.open(newer.address);
		await journey.expectState(draftToggle, { expanded: true });
		const list = journey.within(draft.byRole('region', { name: 'Draft comments (2)' }));
		const earlier = journey.within(
			list.byRole('article', { name: 'Your comment on src/lexer.ts, Before, lines 1–2' })
		);
		await journey.expectVisible(
			earlier.byText('Can we shorten this introduction? It runs to eight lines.')
		);
		await journey.expectVisible(earlier.byText('Written on version 1, an earlier version'));
		await journey.expectVisible(
			journey
				.within(list.byRole('article', { name: 'Your comment on src/lexer.ts, After, line 1' }))
				.byText('Keep the heading on the after side.')
		);
		await journey.step('Draft comments after reopening');

		// Its lines are folded away again: the file says a comment is there, and the
		// list goes to it, opening the lines around it.
		await journey.expectVisible(file.byText('One of your comments is on these lines'));
		await journey.activate(
			list.byRole('button', { name: 'Go to its lines: src/lexer.ts, After, line 1', exact: true })
		);
		const there = file.byRole('article', { name: 'Your comment on After, line 1' });
		await journey.expectFocused(there);
		await journey.expectInView(there);
		await journey.expectHidden(file.byText('One of your comments is on these lines'));
		await journey.step('Gone from the list to a comment');

		// Ticked reviewed and hidden by the filter, the file is opened and shown again
		// when the reviewer goes to the comment from the draft, and the filter turned off.
		await journey.activate(reviewed, 'Space');
		await journey.expectState(toggle, { expanded: false });
		await journey.press('u');
		await journey.expectHidden(lexer);
		await journey.activate(
			list.byRole('button', { name: 'Go to its lines: src/lexer.ts, After, line 1', exact: true })
		);
		await journey.expectFocused(there);
		await journey.expectInView(there);
		await journey.expectHidden(unreadOnly);
		await journey.expectState(toggle, { expanded: true });
		await journey.step('Gone from the draft to a comment the filter hid');

		// A comment begun and not wanted is discarded, and the keyboard is back on its line.
		await journey.press('c');
		await journey.expectFocused(line(1, 'after'));
		await journey.press('c');
		await journey.expectFocused(second.words);
		await journey.type('Discard this text.');
		await journey.activate(second.form.byRole('button', { name: 'Discard', exact: true }));
		await journey.expectHidden(journey.byText('Discard this text.'));
		await journey.expectFocused(line(1, 'after'));

		// Deleting a comment asks first, as deleting does everywhere.
		await journey.activate(
			journey
				.within(there)
				.byRole('button', { name: 'Delete your comment on After, line 1', exact: true })
		);
		const asked = journey.within(journey.byRole('dialog', { name: 'Delete this comment?' }));
		await journey.expectVisible(asked.byText('Nothing brings it back.'));
		await journey.step('Asked before deleting a comment');
		await journey.activate(asked.byRole('button', { name: 'Delete', exact: true }));
		await journey.expectHidden(there);
		await journey.expectVisible(draft.byRole('heading', { name: 'Draft comments (1)' }));
		await journey.expectFocused(line(1, 'after'));
		await journey.step('The comment deleted');
	});
});
