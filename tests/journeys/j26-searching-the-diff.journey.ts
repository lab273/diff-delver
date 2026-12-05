import { test } from '../support/journey.ts';

// J26 Searching the diff: the whole diff, from match to match, with its
// options, into a file that was closed and side by side; kept through an
// update; and back to where the reader was and to a bookmark, also after the
// page is opened again.
test.describe('J26 Searching the diff', () => {
	test('the reviewer searches the diff, moves between matches and comes back to where they were', async ({
		journey
	}) => {
		const reading = await journey.repository('reading');
		await journey.open((await journey.command([], reading)).address);
		const lexer = journey.byRole('article', { name: 'src/lexer.ts' });
		const pairs = journey.byRole('article', { name: 'src/pairs.ts' });
		const total = journey.byRole('article', { name: 'tools/total.ts' });
		const price13 = journey.within(pairs).byText('export const price13 = 130;');

		// tools/total.ts is reviewed, and so closed, which the search's options and a
		// match in a closed file need; r goes on to the next file.
		await journey.tabTo(journey.byRole('button', { name: 'tools/total.ts', exact: true }));
		await journey.press('r');
		await journey.expectState(
			journey.within(total).byRole('checkbox', { name: 'Reviewed: tools/total.ts' }),
			{ checked: true }
		);
		await journey.expectFocused(
			journey.byRole('button', { name: 'tools/workflow.yml', exact: true })
		);

		// Searching the diff: every file, not only those drawn. Typing counts and
		// marks the matches and moves nothing.
		await journey.press('/');
		const searchBox = journey.byRole('searchbox', { name: 'Search the diff' });
		await journey.expectFocused(searchBox);
		await journey.type('total');
		const search = journey.byRole('search', { name: 'Search the diff' });
		const found = journey.within(search).byRole('status');
		await journey.expectText(found, '13 matches in 2 files. Press Enter to go to the first.');
		await journey.step('A search across the diff');

		// Enter goes from match to match, Shift+Enter back; focus stays in the box.
		await journey.press('Enter');
		await journey.expectText(found, '1 of 13 matches in 2 files');
		await journey.press('Enter');
		await journey.expectText(found, '2 of 13 matches in 2 files');
		await journey.expectFocused(searchBox);
		await journey.step('Moving between matches');
		await journey.press('Shift+Enter');
		await journey.expectText(found, '1 of 13 matches in 2 files');

		// Its options are switches, remembered: with Match case, "Total" no longer matches.
		const matchCase = journey.within(search).byRole('button', { name: 'Match case' });
		await journey.activate(matchCase);
		await journey.expectState(matchCase, { pressed: true });
		await journey.expectText(found, '11 matches in 2 files');
		await journey.step('Searching with Match case');
		await journey.activate(matchCase);
		await journey.expectState(matchCase, { pressed: false });

		// Changed lines only: unchanged lines are not read, only added and removed
		// ones, and paths. Skip closed files: tools/total.ts, reviewed and so
		// closed, is passed over.
		const changedOnly = journey.within(search).byRole('button', { name: 'Changed lines only' });
		await journey.activate(changedOnly);
		await journey.expectState(changedOnly, { pressed: true });
		await journey.expectText(found, '6 matches in 2 files');
		const skipClosed = journey.within(search).byRole('button', { name: 'Skip closed files' });
		await journey.activate(skipClosed);
		await journey.expectState(skipClosed, { pressed: true });
		await journey.expectText(found, '3 matches in 1 file');
		await journey.step('Searching changed lines of open files');
		await journey.activate(changedOnly);
		await journey.activate(skipClosed);
		await journey.expectState(skipClosed, { pressed: false });
		await journey.expectText(found, '13 matches in 2 files');

		// A match in a file that is closed, as a reviewed one is, opens it. The
		// search key, pressed again, selects what is in the box, to type over it.
		await journey.press('/');
		await journey.expectFocused(searchBox);
		await journey.type('Math.round');
		await journey.expectText(found, '1 match in 1 file. Press Enter to go to the first.');
		await journey.press('Enter');
		await journey.expectText(found, '1 of 1 match in 1 file');
		const totalToggle = journey.byRole('button', { name: 'tools/total.ts', exact: true });
		await journey.expectState(totalToggle, { expanded: true });
		await journey.expectInView(journey.within(total).byText('Math.round', { exact: false }));
		await journey.step('A match in a closed file');

		// Escape closes the search and puts the page back as it was: the file closed
		// again, and focus where it was.
		await journey.press('Escape');
		await journey.expectHidden(search);
		await journey.expectState(totalToggle, { expanded: false });
		await journey.expectFocused(
			journey.byRole('button', { name: 'tools/workflow.yml', exact: true })
		);
		await journey.step('The search closed');

		// Side by side, with white-space changes hidden, matches are marked on both
		// sides, and moving to one brings it to the middle of the screen.
		await journey.press('s');
		await journey.press('w');
		await journey.press('/');
		await journey.type('sum');
		await journey.expectText(found, '6 matches in 1 file. Press Enter to go to the first.');
		await journey.press('Enter');
		await journey.expectText(found, '1 of 6 matches in 1 file');
		await journey.expectInView(
			journey.nth(journey.within(total).byText('let sum = 0;', { exact: false }), 1)
		);
		await journey.press('Shift+Enter');
		await journey.expectText(found, '6 of 6 matches in 1 file');
		await journey.expectInView(journey.within(total).byText('Math.round', { exact: false }));
		await journey.step('A search side by side');
		// A match far up the page, on the side before the change, is brought into view.
		await journey.press('Escape');
		await journey.press('/');
		await journey.type('Numbers are words');
		await journey.expectText(found, '1 match in 1 file. Press Enter to go to the first.');
		await journey.press('Enter');
		await journey.expectText(found, '1 of 1 match in 1 file');
		await journey.expectInView(journey.within(lexer).byText('Numbers are words', { exact: false }));
		await journey.step('A removed line matched side by side');

		// The files change while the search is open. After an update it stays open,
		// with what is in the box, searched again in the new version.
		await journey.editFile(reading, 'notes/words.md', 'Numbers are words, as the lexer says.\n');
		await journey.returnToPage();
		await journey.activate(journey.byRole('button', { name: 'Update', exact: true }));
		const updated = journey.byRole('heading', { name: 'Updated to version 2 just now' });
		await journey.expectFocused(updated);
		await journey.expectText(found, '2 matches in 2 files. Press Enter to go to the first.');
		await journey.step('A search kept through an update');
		// Moving to a match and closing the search brings the reader back to where
		// they were in this version, and focus to where it was.
		await journey.press('/');
		await journey.expectFocused(searchBox);
		await journey.press('Enter');
		await journey.expectText(found, '1 of 2 matches in 2 files');
		await journey.expectInView(
			journey
				.within(journey.byRole('article', { name: 'notes/words.md' }))
				.byText('Numbers are words', { exact: false })
		);
		await journey.press('Escape');
		await journey.expectHidden(search);
		await journey.expectInView(updated);
		await journey.expectFocused(updated);

		// Bookmark the code in view, then expand context, move away and search.
		const pairsToggle = journey.byRole('button', { name: 'src/pairs.ts', exact: true });
		await journey.tabTo(pairsToggle);
		await journey.press('o');
		await journey.press('o');
		const savedRow = journey.within(pairs).byRole('row', { name: /export const price2 = 20;/ });
		await journey.expectInView(savedRow);
		await journey.press('b');
		await journey.expectVisible(journey.byText(/^Bookmarked src\/pairs\.ts, line \d+\./));
		const more = journey.byRole('button', { name: 'More', exact: true });
		const bookmark = journey.byRole('menuitem', { name: 'Return to bookmark src/pairs.ts' });
		await journey.step('A bookmarked reading place');

		await journey.activate(
			journey.within(pairs).byRole('button', { name: 'Show all 7 unchanged lines' })
		);
		await journey.expectVisible(journey.nth(price13, 1));
		await journey.press('j');
		await journey.press('/');
		await journey.type('Math.round');
		await journey.expectText(found, '1 match in 1 file. Press Enter to go to the first.');
		await journey.press('Enter');
		await journey.expectInView(journey.within(total).byText('Math.round', { exact: false }));
		await journey.pickInMenu(more, bookmark);
		await journey.expectHidden(search);
		await journey.expectFocused(savedRow);
		await journey.expectInView(savedRow);
		await journey.step('Returned from search to the bookmarked line');

		// A fresh page in the same tab keeps the bookmark, even with a different layout. Loaded
		// again, as by a reload, it goes back to the line the reader was on, which the outline
		// marks. The Tab presses that reach More leave the page where it is.
		await journey.open(await journey.address());
		await journey.expectInView(savedRow);
		await journey.activate(more);
		await journey.expectVisible(bookmark);
		await journey.step('The More menu');
		await journey.press('Escape');
		await journey.press('s');
		await journey.press('Shift+KeyB');
		await journey.expectFocused(savedRow);
		await journey.expectVisible(
			journey.within(pairs).byRole('table', { name: 'Lines of src/pairs.ts' })
		);
		await journey.expectInView(savedRow);
		await journey.step('The bookmark after reopening the page');
	});
});
