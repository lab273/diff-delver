import { test } from '../support/journey.ts';

// J27 Opening files: changed and unchanged files opened by name, a changed file
// seen before its change and left from its margin for the change, and a search
// of the whole repository, whose lines found open in the file reader.
test.describe('J27 Opening files', () => {
	test('the reviewer opens files by name and from a search of the whole repository', async ({
		journey
	}) => {
		const reading = await journey.repository('reading');
		await journey.open((await journey.command([], reading)).address);
		const lexer = journey.byRole('article', { name: 'src/lexer.ts' });
		const pairs = journey.byRole('article', { name: 'src/pairs.ts' });

		// A bookmark on the code in view, to come back to after opening files.
		await journey.activate(
			journey.byRole('link', { name: 'src/pairs.ts, not reviewed', exact: true })
		);
		await journey.expectFocused(journey.byRole('button', { name: 'src/pairs.ts', exact: true }));
		await journey.press('o');
		await journey.press('o');
		const savedRow = journey.within(pairs).byRole('row', { name: /export const price2 = 20;/ });
		await journey.expectInView(savedRow);
		await journey.press('b');
		await journey.expectVisible(journey.byText(/^Bookmarked src\/pairs\.ts, line \d+\./));
		await journey.press('Shift+KeyB');
		await journey.expectFocused(savedRow);

		await journey.press('t');
		const filename = journey.byRole('combobox', { name: 'File name or path' });
		await journey.expectFocused(filename);
		await journey.type('fmtprc');
		await journey.expectVisible(journey.byRole('option', { name: 'src/format-price.ts' }));
		await journey.step('A fuzzy filename match');
		await journey.press('Enter');
		const unchanged = journey.byRole('dialog', { name: 'src/format-price.ts' });
		await journey.expectVisible(unchanged);
		await journey.expectText(unchanged, 'This file is unchanged in this diff.');
		await journey.expectText(unchanged, 'price.toFixed(2)');
		await journey.step('An unchanged file from the snapshot');
		await journey.back();
		await journey.expectHidden(unchanged);
		await journey.expectFocused(savedRow);
		await journey.expectInView(savedRow);

		await journey.activate(journey.byRole('button', { name: 'Open file' }));
		await journey.expectFocused(filename);
		await journey.type('lexer');
		await journey.expectVisible(journey.byRole('option', { name: 'src/lexer.ts Changed' }));
		await journey.press('Enter');
		const reader = journey.byRole('dialog', { name: 'src/lexer.ts' });
		const gutter = journey
			.within(reader)
			.byRole('button', { name: 'Comment on or flag line 12, changed in this Delve' });
		await journey.expectVisible(gutter);
		await journey.step('A changed file with a change in the margin');
		await journey.activate(journey.within(reader).byRole('button', { name: 'Show before' }));
		await journey.expectText(reader, 'Numbers are words too.');
		await journey.step('The same file before the change');
		// A changed line's number opens its menu, which goes to the change. The arrow keys move between the numbers.
		await journey.tabTo(
			journey.within(reader).byRole('button', { name: 'Comment on or flag line 1', exact: true })
		);
		for (let line = 1; line < 12; line += 1) await journey.press('ArrowDown');
		await journey.expectFocused(gutter);
		await journey.press('Enter');
		await journey.activate(
			journey.within(reader).byRole('button', { name: 'Show the change', exact: true })
		);
		await journey.expectHidden(reader);
		const oldLine = journey.within(lexer).byRole('row', { name: /Numbers are words too/ });
		await journey.expectFocused(oldLine);
		await journey.expectInView(oldLine);
		await journey.press('Shift+KeyB');
		await journey.expectFocused(savedRow);

		// The search box searches the whole repository too, as this version has it,
		// files the diff does not touch among them: the lines found are listed by
		// file, and choosing one opens the file there. Back returns to the list.
		await journey.press('/');
		await journey.type('price');
		const scopeDiff = journey.byRole('radio', { name: 'This diff' });
		const scopeRepository = journey.byRole('radio', { name: 'Whole repository' });
		await journey.tabTo(scopeDiff);
		await journey.press('ArrowRight');
		await journey.expectState(scopeRepository, { checked: true });
		const repositorySearch = journey.byRole('search', { name: 'Search the whole repository' });
		const foundInRepository = journey.within(repositorySearch).byRole('status');
		await journey.expectText(foundInRepository, '44 matching lines in 4 files.');
		const formatPrice = journey
			.within(journey.byRole('region', { name: 'Matching lines' }))
			.byRole('button', { name: 'Line 1 export const formatPrice' });
		await journey.expectVisible(formatPrice);
		await journey.step('A search of the whole repository');
		await journey.press('/');
		await journey.expectFocused(
			journey.byRole('searchbox', { name: 'Search the whole repository' })
		);
		await journey.press('Enter');
		await journey.expectFocused(formatPrice);
		await journey.press('Enter');
		const formatPriceReader = journey.byRole('dialog', { name: 'src/format-price.ts' });
		await journey.expectVisible(formatPriceReader);
		await journey.expectText(formatPriceReader, 'This file is unchanged in this diff.');
		await journey.step('A line found in the repository, opened in the file reader');
		await journey.back();
		await journey.expectHidden(formatPriceReader);
		await journey.expectFocused(formatPrice);
	});
});
