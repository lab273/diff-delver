import { test } from '../support/journey.ts';

// J28 Marking as they read: r marks each file reviewed as the reviewer finishes
// it, and moving on or going back while diff delver is slow to answer marks
// nothing where they did not mean.
test.describe('J28 Marking as they read', () => {
	test('the reviewer marks files with r while diff delver is slow to answer', async ({
		journey
	}) => {
		// Notes written beside the code, and tools/total.ts already reviewed, so r passes over it.
		const reading = await journey.repository('reading');
		await journey.editFile(reading, 'notes/words.md', 'Numbers are words, as the lexer says.\n');
		await journey.open((await journey.command([], reading)).address);
		const nameOf = (path: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('button', { name: path, exact: true });
		const tickOf = (path: string): ReturnType<typeof journey.byRole> =>
			journey.byRole('checkbox', { name: `Reviewed: ${path}` });
		await journey.activate(
			journey.byRole('link', { name: 'tools/total.ts, not reviewed', exact: true })
		);
		await journey.expectFocused(nameOf('tools/total.ts'));
		await journey.press('r');
		await journey.expectState(tickOf('tools/total.ts'), { checked: true });
		await journey.expectFocused(nameOf('tools/workflow.yml'));
		for (let n = 0; n < 3; n += 1) await journey.press('k');
		await journey.expectFocused(nameOf('src/pairs.ts'));
		// On a line of the file, as a reader is: r marks the file the line is in.
		await journey.tabTo(
			journey
				.within(journey.byRole('article', { name: 'src/pairs.ts' }))
				.byRole('button', { name: 'Comment on, flag or ask about line 2, before', exact: true })
		);

		// Reading on with the keyboard, the reviewer marks each file with r as they
		// finish it, even while diff delver is slow to answer. Opening the shortcuts
		// while a file is being marked keeps the page where it is under them: the
		// file is marked, and the press made meanwhile is dropped, so nothing moves
		// or is marked behind the dialog.
		const shortcuts = journey.byRole('dialog', { name: 'Keyboard shortcuts' });
		const marking = await journey.holdTick();
		await journey.press('r');
		await marking.requested;
		await journey.press('r');
		await journey.press('?');
		marking.release();
		await journey.expectState(tickOf('src/pairs.ts'), { checked: true });
		await journey.expectFocused(
			journey.within(shortcuts).byRole('heading', { name: 'Keyboard shortcuts' })
		);
		await journey.step('The shortcuts opened while a file was being marked');
		await journey.press('Escape');
		await journey.expectHidden(shortcuts);
		await journey.expectFocused(nameOf('src/pairs.ts'));
		await journey.expectState(tickOf('styles/site.css'), { checked: false });

		// Moving while a file is being marked wins: r does not go on from where the
		// reader went, and the press made after the move acts there at once, without
		// waiting for the file being marked: on a file already reviewed, it only goes on.
		await journey.press('k');
		await journey.expectFocused(nameOf('src/marks.ts'));
		const moving = await journey.holdTick();
		await journey.press('r');
		await moving.requested;
		await journey.press('j');
		await journey.press('r');
		moving.release();
		await journey.expectState(tickOf('src/marks.ts'), { checked: true });
		await journey.expectVisible(
			journey.byText(/^src\/marks\.ts marked as reviewed\..* 25 of 41 changes reviewed\.$/)
		);
		await journey.expectFocused(nameOf('styles/site.css'));
		await journey.expectState(tickOf('styles/site.css'), { checked: false });
		await journey.step('Moved on while a file was being marked');

		// Going back while a file is being marked drops the presses of r made before
		// going back: the file is marked, and nothing is marked where they went.
		await journey.press('k');
		await journey.press('k');
		await journey.press('k');
		await journey.expectFocused(nameOf('src/main.rs'));
		const goingBack = await journey.holdTick();
		await journey.press('r');
		await goingBack.requested;
		await journey.press('r');
		await journey.press('k');
		goingBack.release();
		await journey.expectState(tickOf('src/main.rs'), { checked: true });
		await journey.expectFocused(nameOf('src/lexer.ts'));
		await journey.expectState(tickOf('src/lexer.ts'), { checked: false });
		await journey.step('Went back while a file was being marked');

		// A file slow to be marked holds nothing up: once the reviewer has moved, r
		// marks the file they moved to at once, and goes on to the next one waiting,
		// here the file still being marked, which is marked when its answer comes.
		const slow = await journey.holdTick();
		await journey.press('r');
		await slow.requested;
		await journey.press('k');
		await journey.expectFocused(nameOf('notes/words.md'));
		await journey.press('r');
		await journey.expectState(tickOf('notes/words.md'), { checked: true });
		await journey.expectFocused(nameOf('src/lexer.ts'));
		await journey.expectState(tickOf('src/lexer.ts'), { checked: false });
		slow.release();
		await journey.expectState(tickOf('src/lexer.ts'), { checked: true });
		await journey.expectFocused(nameOf('src/lexer.ts'));

		// Pressed twice quickly, r puts each file away as it marks it, though the
		// second press came before the first file was marked, and marks the next.
		await journey.press('n');
		await journey.expectFocused(nameOf('styles/site.css'));
		await journey.expectCollapse(nameOf('styles/site.css'), 'no-preference', async () => {
			const twice = await journey.holdTick();
			await journey.press('r');
			await twice.requested;
			await journey.press('r');
			twice.release();
		});
		await journey.expectState(tickOf('styles/site.css'), { checked: true });
		await journey.expectState(tickOf('tools/workflow.yml'), { checked: true });
		// Round at the top, its panel of Declarations changed is still to read; n reads it.
		await journey.expectFocused(
			journey.byRole('region', { name: 'Declarations changed in Not sorted yet' })
		);
		await journey.press('n');
		await journey.expectFocused(nameOf('app/models.py'));

		// In the list by file there is no file to be on, so r says how to mark one there.
		await journey.pickInMenu(
			journey.byRole('button', { name: /^View/ }),
			journey.byRole('menuitemradio', { name: 'By file' })
		);
		await journey.press('r');
		await journey.expectVisible(
			journey.byText(
				'In By file, mark a file reviewed with its tick box, or choose By section to use r.',
				{ exact: true }
			)
		);
	});
});
