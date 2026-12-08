import { test } from '../support/journey.ts';

// J32 Rendered Markdown: a changed README read as GitHub shows it, with the
// keyboard only. `m` draws it rendered: the blocks added are marked, a block
// reworded shows the words it added and removed, the block removed is drawn
// where it was, struck through, a picture from the
// repository is shown and one from the web is a box in its place, fenced code
// is coloured by its language, and footnotes are gathered at the end, each
// reference a link to its footnote and each footnote a way back. A link to a
// heading goes to it; a block's number leads to its source, where the
// keyboard is on its first line's number and a comment is written there, the
// source chosen again for every Markdown file, as it is when the comment is
// gone to from the review, or from the marker the block then shows. A link
// to another file opens it in the file reader.
// An agent note on its lines, not drawn while it is rendered, is listed in the
// review, from where going to it draws the source.
test.describe('J32 Rendered Markdown', () => {
	test('the reviewer reads a README rendered and comments on its source', async ({ journey }) => {
		const readme = await journey.repository('readme');
		const opened = await journey.command([], readme);
		await journey.open(opened.address);
		const part = journey.within(journey.byRole('article', { name: 'README.md' }));
		const source = part.byRole('button', { name: 'Source', exact: true });
		const rendered = part.byRole('button', { name: 'Rendered', exact: true });

		// The picture not in the repository is asked for each time the file is drawn rendered.
		const missingMap = [{ route: '/api/diffs/[id]/image', status: 404 }];

		// Its source first, as any file's, with the way to draw it rendered above it.
		await journey.press('j');
		await journey.expectFocused(part.byRole('button', { name: 'README.md', exact: true }));
		await journey.expectState(source, { pressed: true });
		await journey.step('A changed README as its source');

		// `m` draws it rendered: the new side, a changed heading marked, the badge from the web a box.
		await journey.press('m');
		await journey.expectState(rendered, { pressed: true });
		const page = journey.within(journey.byRole('region', { name: 'README.md, rendered' }));
		await journey.expectVisible(page.byRole('heading', { name: 'Tea shop', level: 1 }));
		await journey.expectVisible(page.byRole('img', { name: "The shop's logo" }));
		// A paragraph and a list item reworded show the words they added, and those they removed.
		await journey.expectVisible(page.byText('and cake, open every day', { exact: false }));
		await journey.expectVisible(page.byText('counter', { exact: false }));
		await journey.expectText(
			journey.byRole('region', { name: 'README.md, rendered' }),
			'Build status picture on img.shields.io, not loaded'
		);
		// The picture that is not in the repository is asked for, refused, and said in its place.
		await journey.step('The README rendered', { refusals: missingMap });

		// The section removed is drawn where it was; the table, the code and the
		// details are drawn as GitHub draws them; the picture not in the repository says why.
		await journey.expectVisible(page.byRole('heading', { name: 'Old notes', level: 2 }));
		await journey.expectVisible(page.byRole('cell', { name: 'Huge' }));
		await journey.expectText(
			journey.byRole('region', { name: 'README.md, rendered' }),
			'The old map not shown: there is no such file in this version'
		);
		const hours = page.byText('Opening hours');
		await journey.tabTo(hours);
		await journey.press('Enter');
		await journey.expectVisible(page.byText('Every day but', { exact: false }));
		await journey.expectVisible(page.byText('const price = basket.total();'));
		await journey.step('A block removed, a table, code and details');

		// Footnotes are gathered at the end: a reference goes to its footnote, which leads back.
		await journey.tabTo(page.byRole('link', { name: 'Footnote 2' }));
		await journey.press('Enter');
		await journey.expectVisible(page.byRole('heading', { name: 'Footnotes', level: 2 }));
		await journey.expectFocused(page.byRole('group', { name: 'Footnote 2' }));
		await journey.expectVisible(page.byText('But not on Sunday', { exact: false }));
		await journey.step('A footnote gone to from its reference');

		await journey.tabTo(page.byRole('link', { name: 'Back to reference 2' }));
		await journey.press('Enter');
		await journey.expectFocused(page.byRole('link', { name: 'Footnote 2' }));

		// A link to a heading of the file goes to it.
		await journey.tabBackTo(page.byRole('link', { name: 'Usage' }));
		await journey.press('Enter');
		await journey.expectFocused(page.byRole('heading', { name: 'Usage', level: 2 }));

		// Each block's number leads to its source; the arrow keys move among them.
		await journey.tabBackTo(
			page.byRole('button', { name: 'Changed: source at line 1', exact: true })
		);
		for (let n = 0; n < 7; n += 1) await journey.press('ArrowDown');
		const list = page.byRole('button', { name: 'Changed: source at line 15', exact: true });
		await journey.expectFocused(list);
		await journey.step('A block’s way to its source');

		// Its source, at the block's first line, where it is commented on as any line is.
		await journey.press('Enter');
		await journey.expectState(source, { pressed: true });
		await journey.expectFocused(
			part.byRole('button', {
				name: 'Comment on, flag or ask about line 15, after',
				exact: true
			})
		);
		await journey.press('c');
		const box = journey.within(
			journey.byRole('form', { name: 'New comment on After, line 15', exact: true })
		);
		await journey.expectFocused(box.byRole('textbox', { name: 'Comment', exact: true }));
		await journey.type('Say what paying online needs.');
		await journey.press('Control+Enter');
		await journey.expectVisible(part.byText('Say what paying online needs.'));
		await journey.step('A comment on the source of a block');

		// Drawn rendered, the block says it has a comment, and its marker goes to it in the source.
		await journey.press('m');
		await journey.expectState(rendered, { pressed: true });
		const marker = page.byRole('button', {
			name: '1 comment: go to it in the source',
			exact: true
		});
		await journey.tabTo(marker);
		await journey.step('A block’s marker for its comment', { refusals: missingMap });

		await journey.press('Enter');
		await journey.expectState(source, { pressed: true });
		await journey.expectFocused(part.byRole('article', { name: 'Your comment on After, line 15' }));
		await journey.step('The marker goes to the comment in the source');

		// Drawn rendered again, the comment is gone to from the review's list, at its lines in the source.
		await journey.press('m');
		await journey.expectState(rendered, { pressed: true });
		await journey.press('v');
		await journey.tabTo(
			journey.byRole('button', { name: 'Go to its lines: README.md, After, line 15', exact: true })
		);
		await journey.press('Enter');
		await journey.expectState(source, { pressed: true });
		await journey.expectFocused(part.byRole('article', { name: 'Your comment on After, line 15' }));
		await journey.step('Going to a comment draws the file’s source', { refusals: missingMap });

		// A removed block's number leads to its lines before the change.
		await journey.press('m');
		await journey.expectState(rendered, { pressed: true });
		await journey.tabTo(page.byRole('button', { name: 'Changed: source at line 1', exact: true }));
		for (let n = 0; n < 8; n += 1) await journey.press('ArrowDown');
		await journey.expectFocused(
			page.byRole('button', {
				name: 'Removed: source at line 17 before the change',
				exact: true
			})
		);
		await journey.press('Enter');
		await journey.expectState(source, { pressed: true });
		await journey.expectFocused(
			part.byRole('button', {
				name: 'Comment on, flag or ask about line 17, before',
				exact: true
			})
		);
		await journey.step('A removed block’s source, before the change', { refusals: missingMap });

		// A link to another file of the repository opens it in the file reader.
		await journey.press('m');
		await journey.expectState(rendered, { pressed: true });
		// Its words are new, which what is read out of the link says too.
		await journey.tabTo(page.byRole('link', { name: 'added: guide' }));
		await journey.press('Enter');
		const guide = journey.byRole('dialog', { name: 'docs/guide.md' });
		await journey.expectText(guide, 'How to run the shop.');
		await journey.step('A linked file in the file reader', { refusals: missingMap });

		// An agent note on lines of the README is not drawn while it is rendered: the
		// review lists it in full, and going to its lines draws the source.
		await journey.press('Escape');
		const report = new URL(opened.address).pathname.split('/').at(-1);
		await journey.agentCall('add_notes', {
			report,
			version: 1,
			notes: [
				{
					label: 'question',
					file: 'README.md',
					lines: '+23',
					text: 'Is a huge pot of tea really sold?'
				}
			]
		});
		await journey.returnToPage();
		const dock = journey.within(journey.byRole('region', { name: 'Your review' }));
		await journey.expectVisible(
			dock.byRole('heading', { name: 'Not drawn while Markdown is rendered' })
		);
		await journey.expectVisible(dock.byText('Is a huge pot of tea really sold?'));
		await journey.step('An agent note listed while the README is rendered');

		await journey.tabTo(
			dock.byRole('button', {
				name: 'Go to the lines of the agent note on README.md, After, line 23',
				exact: true
			})
		);
		await journey.press('Enter');
		await journey.expectState(source, { pressed: true });
		await journey.expectFocused(
			part.byRole('article', { name: 'Agent note on After, line 23: Question' })
		);
		await journey.step('Going to an agent note draws the file’s source');
	});
});
