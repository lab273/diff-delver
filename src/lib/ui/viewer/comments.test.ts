/**
 * The reviewer's comments as the page holds them (`comments.svelte.ts`),
 * against a real daemon through the typed client the page uses: what is being
 * written is kept whatever the daemon answers, and a new comment follows the
 * reviewer to lines of the version the page shows.
 */
import { ApiClient } from '#lib/api/client.ts';
import { ReviewSync } from '../review-sync.svelte.ts';
import { describe, expect, it } from 'vitest';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { escapedRepoPath, type EscapedPath } from '#lib/core/path-bytes.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { browserClient, testDaemon } from '../../../../tests/support/daemons.ts';
import { defineFixture, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { Comments, type CommentPlace } from './comments.svelte.ts';
import { pageNow, wordsOf } from './said.ts';

const commented = defineFixture('viewer-comments', async (repo) => {
	await repo.write('src/a.ts', 'one\ntwo\nthree\nfour\n');
	await repo.write('src/b.ts', 'first\n');
	await repo.commit('base');
	await repo.write('src/a.ts', 'one\nTWO\nthree\nfour\n');
	await repo.write('src/b.ts', 'first\nsecond\n');
});

function version(n: number): RevisionNumber {
	return value(parseRevisionNumber(n));
}

function path(text: string): EscapedPath {
	return escapedRepoPath(value(parseRepoPath(text)));
}

function place(on: number, file: string, first: number, last = first): CommentPlace {
	return {
		version: version(on),
		anchor: {
			path: path(file),
			side: 'new',
			first: lineNumberOf(first),
			last: lineNumberOf(last)
		}
	};
}

async function opened() {
	const repo = await useFixture(commented);
	const daemon = await testDaemon();
	const client = browserClient(daemon);
	const started = value(await client.start({ directory: repo.dir }));
	if (started.kind !== 'opened') throw new Error(started.kind);
	const comments = new Comments(started.diff.id, client);
	await comments.load();
	return { repo, client, comments, id: started.diff.id, daemon };
}

describe('the comments a page holds', () => {
	it('keeps a question for the agent being written, and moves one left on another version', async () => {
		const { comments } = await opened();
		const ask = comments.startAsk(place(1, 'src/a.ts', 2));
		ask.text = 'Why upper case?';
		expect(comments.startAsk(place(1, 'src/a.ts', 2))).toBe(ask);
		expect(comments.asksOn(version(1), path('src/a.ts'))).toEqual([ask]);
		// Opened under lines of a newer version, it moves there with its words.
		const moved = comments.startAsk(place(2, 'src/b.ts', 2));
		expect(moved).toBe(ask);
		expect(moved.text).toBe('Why upper case?');
		expect(comments.asksOn(version(1), path('src/a.ts'))).toEqual([]);
		comments.dropAsk(moved);
		expect(comments.asks).toEqual([]);
	});

	it('starts one box for each run of lines, and goes back to the one that is there', async () => {
		const { comments } = await opened();
		expect(comments.saved).toEqual([]);
		const first = comments.start(place(1, 'src/a.ts', 2));
		first.body = 'Why capitals?';
		expect(comments.start(place(1, 'src/a.ts', 2))).toBe(first);
		expect(first.focusAsked).toBe(2);
		const range = comments.start(place(1, 'src/a.ts', 2, 3));
		const other = comments.start(place(1, 'src/b.ts', 2));
		expect(new Set([first, range, other]).size).toBe(3);
		expect(comments.writing).toEqual([first, range, other]);
		expect(first.body).toBe('Why capitals?');

		// A file's lines draw what is on that file and that version, and nothing else.
		expect(comments.on(version(1), path('src/a.ts')).writing).toEqual([first, range]);
		expect(comments.on(version(1), path('src/b.ts')).writing).toEqual([other]);
		expect(comments.on(version(2), path('src/a.ts')).writing).toEqual([]);

		// Only what has words in it is worth keeping from a careless press.
		expect(first.worthKeeping).toBe(true);
		expect(range.worthKeeping).toBe(false);
		comments.discard(range);
		expect(comments.writing).toEqual([first, other]);
	});

	it('writes a comment begun under a row of Declarations changed there, and moves it to the lines when asked there', async () => {
		const { comments } = await opened();
		const header = place(1, 'src/a.ts', 4);
		const writing = comments.start(header, true, 'panel\u0000row');
		writing.body = 'Why a default?';
		expect(writing.openedIn).toBe('panel');
		expect(writing.panelRow).toBe('panel\u0000row');
		// Not drawn among the lines while the panel draws it: one box, under the row.
		writing.inPanel = 1;
		expect(comments.on(version(1), path('src/a.ts')).writing).toEqual([]);
		// The panel folded or put away, the lines draw it.
		writing.inPanel = 0;
		expect(comments.on(version(1), path('src/a.ts')).writing).toEqual([writing]);
		writing.inPanel = 1;
		// Asked for on the same lines in the diff, the same box moves there with its words.
		expect(comments.start(header)).toBe(writing);
		expect(writing.openedIn).toBe('lines');
		expect(writing.panelRow).toBeUndefined();
		expect(comments.on(version(1), path('src/a.ts')).writing).toEqual([writing]);
		expect(writing.body).toBe('Why a default?');
	});

	it('saves a comment where it was written, and keeps one that cannot be saved as typed', async () => {
		const { comments } = await opened();
		const writing = comments.start(place(1, 'src/a.ts', 2, 3));
		expect(await comments.save(writing, version(1))).toEqual({ kind: 'not-saved' });
		expect(wordsOf(writing.problem)).toBe('Write a comment before saving.');
		writing.body = 'x'.repeat(10_001);
		expect(await comments.save(writing, version(1))).toEqual({ kind: 'not-saved' });
		expect(wordsOf(writing.problem)).toMatch(/too long to save/);
		expect(comments.writing).toEqual([writing]);

		// Lines the file does not have: the daemon says so, and the words stay.
		const beyond = comments.start(place(1, 'src/a.ts', 40));
		beyond.body = 'Past the end.';
		expect(await comments.save(beyond, version(1))).toEqual({ kind: 'not-saved' });
		expect(wordsOf(beyond.problem)).toMatch(/Those lines are unavailable/);
		expect(beyond.behindOn).toBeUndefined();
		expect(beyond.body).toBe('Past the end.');
		comments.discard(beyond);

		writing.body = 'Two and three belong together.';
		const outcome = await comments.save(writing, version(1));
		expect(outcome).toMatchObject({
			kind: 'saved',
			comment: { body: 'Two and three belong together.', version: 1 }
		});
		expect(comments.writing).toEqual([]);
		expect(comments.said).toBe('Comment saved.');
		await comments.load();
		expect(comments.saved).toMatchObject([
			{ anchor: { path: 'src/a.ts', side: 'new', first: 2, last: 3 }, editedAt: null }
		]);
		expect(comments.now).toBeDefined();
		expect(comments.on(version(1), path('src/a.ts')).saved).toHaveLength(1);
		expect(comments.on(version(1), path('src/b.ts')).saved).toHaveLength(0);
	});

	it('keeps a comment refused by a newer version, and moves it to lines of that version', async () => {
		const { repo, client, comments, id } = await opened();
		const writing = comments.start(place(1, 'src/a.ts', 2));
		writing.body = 'Typed before the update.';
		await repo.write('src/a.ts', 'one\nTWO\nthree\nFOUR\n');
		expect(value(await client.updateDiff(id)).kind).toBe('updated');

		// The page still shows version 1: the save is refused, and says the Delve moved on.
		expect(await comments.save(writing, version(1))).toEqual({ kind: 'not-saved' });
		expect(writing.behindOn).toBe(1);
		expect(wordsOf(writing.problem)).toMatch(/updated to version 2/);
		expect(writing.body).toBe('Typed before the update.');
		expect(comments.waitingForLines(version(1))).toEqual([]);

		// The page shows version 2: it waits for lines there, and cannot be saved on the old ones.
		expect(comments.waitingForLines(version(2))).toEqual([writing]);
		expect(await comments.save(writing, version(2))).toEqual({ kind: 'not-saved' });
		expect(comments.saved).toEqual([]);

		// The reviewer presses a line of version 2: the comment that waits moves there with its words.
		expect(comments.start(place(2, 'src/a.ts', 4))).toBe(writing);
		expect(writing.place).toEqual(place(2, 'src/a.ts', 4));
		expect(wordsOf(writing.problem)).toBe('');
		expect(writing.behindOn).toBeUndefined();
		expect(comments.waitingForLines(version(2))).toEqual([]);
		expect(await comments.save(writing, version(2))).toMatchObject({
			kind: 'saved',
			comment: { body: 'Typed before the update.', version: 2 }
		});
		// With nothing waiting, the next line pressed starts a comment of its own.
		const next = comments.start(place(2, 'src/a.ts', 2));
		expect(next).not.toBe(writing);
		expect(next.body).toBe('');
	});

	it('changes a saved comment’s words in a box that starts with them, and keeps a refused change', async () => {
		const { repo, client, comments, id } = await opened();
		const writing = comments.start(place(1, 'src/a.ts', 2));
		writing.body = 'Why capitals?';
		const saved = await comments.save(writing, version(1));
		if (saved.kind !== 'saved') throw new Error('not saved');

		const edit = comments.edit(saved.comment, 'lines');
		expect(edit.body).toBe('Why capitals?');
		expect(edit.worthKeeping).toBe(false);
		expect(edit.openedIn).toBe('lines');
		// Edit pressed on the same comment in the list: the same box, now drawn there.
		expect(comments.edit(saved.comment, 'list')).toBe(edit);
		expect(edit.openedIn).toBe('list');
		// And under a row of Declarations changed: drawn there, under that row.
		expect(comments.edit(saved.comment, 'panel', 'panel\u0000row')).toBe(edit);
		expect(edit.openedIn).toBe('panel');
		expect(edit.panelRow).toBe('panel\u0000row');
		expect(comments.edit(saved.comment, 'list')).toBe(edit);
		expect(edit.panelRow).toBeUndefined();
		expect(comments.writing).toEqual([edit]);
		expect(comments.changing(saved.comment)).toBe(edit);
		// A box on a saved comment is drawn where the comment is, not as a new one under the lines.
		expect(comments.on(version(1), path('src/a.ts')).writing).toEqual([]);
		expect(comments.waitingForLines(version(2))).toEqual([]);
		edit.body = '  ';
		expect(await comments.save(edit, version(1))).toEqual({ kind: 'not-saved' });
		expect(comments.saved).toMatchObject([{ body: 'Why capitals?' }]);

		edit.body = 'Why capitals here?';
		expect(edit.worthKeeping).toBe(true);
		await repo.write('src/a.ts', 'one\nTWO\nthree\nFOUR\n');
		expect(value(await client.updateDiff(id)).kind).toBe('updated');
		// From a page that is behind, nothing changes, and the new words stay in the box.
		expect(await comments.save(edit, version(1))).toEqual({ kind: 'not-saved' });
		expect(edit.behindOn).toBe(1);
		expect(edit.body).toBe('Why capitals here?');
		expect(comments.saved).toMatchObject([{ body: 'Why capitals?', editedAt: null }]);
		// From the new version it is saved, on the lines of the version it was written on.
		expect(await comments.save(edit, version(2))).toMatchObject({
			kind: 'saved',
			comment: { id: saved.comment.id, version: 1, body: 'Why capitals here?' }
		});
		expect(comments.said).toBe('Comment changed.');
		expect(comments.writing).toEqual([]);
		expect(comments.saved).toHaveLength(1);
		expect(comments.saved?.[0]?.editedAt).not.toBeNull();
	});

	it('deletes a comment only from a page that shows the current version, and says why not', async () => {
		const { repo, client, comments, id } = await opened();
		const first = comments.start(place(1, 'src/a.ts', 2));
		first.body = 'One.';
		const one = await comments.save(first, version(1));
		const second = comments.start(place(1, 'src/b.ts', 2));
		second.body = 'Two.';
		const two = await comments.save(second, version(1));
		if (one.kind !== 'saved' || two.kind !== 'saved') throw new Error('not saved');

		await repo.write('src/a.ts', 'one\nTWO\nthree\nFOUR\n');
		expect(value(await client.updateDiff(id)).kind).toBe('updated');
		const refused = await comments.remove(one.comment, version(1));
		expect(refused?.behind).toBe(true);
		expect(wordsOf(refused?.said)).toMatch(/updated to version 2/);
		expect(comments.saved).toHaveLength(2);

		// A box open on its words goes with it.
		comments.edit(one.comment, 'lines').body = 'One, changed.';
		expect(await comments.remove(one.comment, version(2))).toBeUndefined();
		expect(comments.saved).toEqual([two.comment]);
		expect(comments.writing).toEqual([]);
		expect(comments.said).toBe('Comment deleted.');
		expect(value(await client.draftComments(id)).comments).toMatchObject([{ body: 'Two.' }]);

		// One another tab deleted already is gone here too, without complaint.
		value(
			await client.deleteDraftComment(id, two.comment.id, {
				version: version(2),
				edits: two.comment.edits
			})
		);
		expect(await comments.remove(two.comment, version(2))).toBeUndefined();
		expect(comments.saved).toEqual([]);
	});

	it('never overwrites words changed in another tab without showing them', async () => {
		const { client, comments, id } = await opened();
		const writing = comments.start(place(1, 'src/a.ts', 2));
		writing.body = 'First words.';
		const saved = await comments.save(writing, version(1));
		if (saved.kind !== 'saved') throw new Error('not saved');
		const read = saved.comment;

		const edit = comments.edit(read, 'list');
		edit.body = 'Mine.';
		// Another tab changes the same comment meanwhile.
		value(
			await client.editDraftComment(id, read.id, {
				version: version(1),
				edits: read.edits,
				body: 'Theirs.'
			})
		);
		expect(await comments.save(edit, version(1))).toEqual({ kind: 'not-saved' });
		expect(wordsOf(edit.problem)).toMatch(/changed since this page read them/);
		expect(edit.body).toBe('Mine.');
		expect(edit.changedElsewhere).toBe(true);
		expect(edit.editing?.body).toBe('Theirs.');
		expect(comments.saved).toMatchObject([{ body: 'Theirs.', edits: 1 }]);
		// Having been shown them, saving again puts these words in their place.
		expect(await comments.save(edit, version(1))).toMatchObject({
			kind: 'saved',
			comment: { body: 'Mine.', edits: 2 }
		});

		// A deletion from a page that read older words is refused, and the page reads them again.
		const refused = await comments.remove(read, version(1));
		expect(wordsOf(refused?.said)).toMatch(/changed since this page read them/);
		expect(refused?.behind).toBe(false);
		expect(comments.saved).toMatchObject([{ body: 'Mine.', edits: 2 }]);
		const now = comments.saved?.[0];
		if (now === undefined) throw new Error('the comment is still there');
		expect(await comments.remove(now, version(1))).toBeUndefined();
		expect(comments.saved).toEqual([]);
	});

	it('says a refusal because the Delve was closed until the page reads it open, and saves nothing itself', async () => {
		const { client, comments, id } = await opened();
		// A thread of an earlier review, to reply to.
		const earlier = comments.start(place(1, 'src/b.ts', 2));
		earlier.body = 'Why a second line?';
		const finished = await comments.save(earlier, version(1));
		if (finished.kind !== 'saved') throw new Error('not saved');
		value(
			await client.finishReview(id, {
				version: version(1),
				comments: [{ id: finished.comment.id, edits: finished.comment.edits }],
				overall: value(await client.draftComments(id)).overall.edits
			})
		);
		await comments.load();
		const thread = value(await client.loadDiff(id)).threads[0]?.id;
		if (thread === undefined) throw new Error('the finished comment is a thread');
		const kept = comments.start(place(1, 'src/a.ts', 3));
		kept.body = 'Kept.';
		const saved = await comments.save(kept, version(1));
		if (saved.kind !== 'saved') throw new Error('not saved');

		// A refusal for another reason is said until it is tried again.
		const beyond = comments.start(place(1, 'src/a.ts', 40));
		beyond.body = 'Past the end.';
		expect(await comments.save(beyond, version(1))).toEqual({ kind: 'not-saved' });

		// Another tab closes the Delve before this page learns it.
		value(await client.closeDiff(id));
		const added = comments.start(place(1, 'src/a.ts', 2));
		added.body = 'New words.';
		expect(await comments.save(added, version(1))).toEqual({ kind: 'not-saved' });
		const edit = comments.edit(saved.comment, 'lines');
		edit.body = 'Changed words.';
		expect(await comments.save(edit, version(1))).toEqual({ kind: 'not-saved' });
		comments.replying.set(thread, 'A reply.');
		const reply = await comments.reply(thread, version(1));
		const resolve = await comments.resolve(thread, version(1), 'resolve');
		const removed = await comments.remove(saved.comment, version(1));
		const closed = [added.problem, edit.problem, reply, resolve, removed?.said];
		for (const said of closed) expect(wordsOf(said)).toMatch(/closed/);

		// Reopened elsewhere: the page's next read of it as open takes those back,
		// keeps every word typed, and saves none of them.
		value(await client.reopenDiff(id));
		comments.readOpen(pageNow());
		for (const said of closed) expect(wordsOf(said)).toBe('');
		expect(wordsOf(beyond.problem)).toMatch(/Those lines are unavailable/);
		expect(added.body).toBe('New words.');
		expect(edit.body).toBe('Changed words.');
		expect(comments.replying.get(thread)).toBe('A reply.');
		expect(value(await client.draftComments(id))).toMatchObject({
			comments: [{ body: 'Kept.' }],
			resolutions: []
		});

		// Refused as closed again after that read, it is said again.
		value(await client.closeDiff(id));
		expect(await comments.save(added, version(1))).toEqual({ kind: 'not-saved' });
		expect(wordsOf(added.problem)).toMatch(/closed/);
		value(await client.reopenDiff(id));
		comments.readOpen(pageNow());
		expect(wordsOf(added.problem)).toBe('');
		expect(await comments.save(added, version(1))).toMatchObject({ kind: 'saved' });
	});

	it('says why when the draft cannot be read, and reads it again when asked', async () => {
		const { comments, client, id } = await opened();
		value(await client.deleteDiff(id));
		await comments.load();
		expect(comments.problem).toMatch(/not in diff delver any more/);
		expect(comments.saved).toEqual([]);
	});
});

describe('the overall review a page holds', () => {
	it('shows the saved words until something is typed, and keeps what was typed when another tab saved first', async () => {
		const { client, comments, id } = await opened();
		expect(comments.overallText).toBe('');
		expect(comments.overallUnsaved).toBe(false);
		expect(comments.finishable).toBe(false);

		// Only white space where nothing is saved would save nothing, so nothing is unsaved.
		comments.overallText = '  \n';
		expect(comments.overallUnsaved).toBe(false);
		comments.overallText = 'Looks right.';
		expect(comments.overallUnsaved).toBe(true);
		expect(await comments.saveOverall()).toBe(true);
		expect(comments.overall).toMatchObject({ body: 'Looks right.', edits: 1 });
		expect(comments.overallUnsaved).toBe(false);
		expect(comments.finishable).toBe(true);
		expect(comments.said).toBe('Overall review saved.');

		// Another tab, which read the same words, saves first.
		const other = new Comments(id, client);
		await other.load();
		comments.overallText = 'Mine.';
		other.overallText = 'Theirs.';
		expect(await other.saveOverall()).toBe(true);

		// This tab saves nothing, keeps what it typed, and shows their words.
		expect(await comments.saveOverall()).toBe(false);
		expect(comments.overallText).toBe('Mine.');
		expect(comments.overallWriting.changedElsewhere).toBe(true);
		expect(comments.overallWriting.base?.body).toBe('Theirs.');
		expect(comments.overallWriting.problem).toMatch(/changed since this page read it/);
		// Saving again, having seen them, puts its words in their place.
		expect(await comments.saveOverall()).toBe(true);
		expect(comments.overall?.body).toBe('Mine.');

		// Discarding what is typed shows the saved words again; emptying it is saved too.
		comments.overallText = 'Not this.';
		comments.discardOverall();
		expect(comments.overallText).toBe('Mine.');
		comments.overallText = '';
		expect(await comments.saveOverall()).toBe(true);
		expect(comments.said).toBe('Overall review emptied.');
		expect(comments.finishable).toBe(false);
	});

	it('saves words refused because the Delve was closed once it is reopened, and only those', async () => {
		const { client, comments, id } = await opened();
		// Reading it open saves nothing when nothing was refused.
		comments.readOpen(pageNow());
		expect(comments.overallWriting.problem).toBe('');

		value(await client.closeDiff(id));
		comments.overallText = 'Ready once reopened.';
		expect(await comments.saveOverall()).toBe(false);
		expect(comments.overallWriting.refusedClosed).toBe(true);
		expect(comments.overallWriting.problem).not.toBe('');

		// Read open by a request sent after the refusal while the Delve is in fact
		// closed again, as after another tab reopened and closed it: tried once
		// more, refused, and said again, with nothing more tried.
		comments.readOpen(pageNow());
		expect(comments.overallWriting.problem).toBe('');
		await expect.poll(() => comments.overallWriting.refusedClosed).toBe(true);
		expect(comments.overallWriting.problem).toMatch(/closed/);
		expect(comments.overallWriting.saving).toBe(false);

		// Reopened in another tab, which this page never saw closed: its next read
		// of the Delve as open saves the words.
		value(await client.reopenDiff(id));
		comments.readOpen(pageNow());
		expect(comments.overallWriting.problem).toBe('');
		await expect.poll(() => comments.overall?.body).toBe('Ready once reopened.');
		expect(comments.overallUnsaved).toBe(false);
		expect(comments.overallWriting.refusedClosed).toBe(false);
	});

	it('passes over a read of the Delve as open sent before a refusal because it was closed', async () => {
		const { client, comments, id } = await opened();
		const writing = comments.start(place(1, 'src/a.ts', 2));
		writing.body = 'Typed while it closed.';
		// A frame, a refresh or a tick asked for before the Delve was closed…
		const sentBefore = pageNow();
		value(await client.closeDiff(id));
		comments.overallText = 'Kept while it closed.';
		expect(await comments.saveOverall()).toBe(false);
		expect(await comments.save(writing, version(1))).toEqual({ kind: 'not-saved' });

		// …answered after both refusals, saying it is open: it takes neither back,
		// and saves nothing, even once the Delve is open again.
		value(await client.reopenDiff(id));
		comments.readOpen(sentBefore);
		expect(wordsOf(writing.problem)).toMatch(/closed/);
		expect(comments.overallWriting.problem).toMatch(/closed/);
		expect(comments.overallWriting.refusedClosed).toBe(true);
		expect(comments.overallWriting.saving).toBe(false);
		expect(value(await client.draftComments(id))).toMatchObject({ comments: [] });
		expect(comments.overall?.body).not.toBe('Kept while it closed.');

		// A read asked for after them takes them back and saves the overall review alone.
		comments.readOpen(pageNow());
		expect(wordsOf(writing.problem)).toBe('');
		await expect.poll(() => comments.overall?.body).toBe('Kept while it closed.');
		expect(value(await client.draftComments(id))).toMatchObject({ comments: [] });
		expect(writing.body).toBe('Typed while it closed.');
	});

	it('keeps what is typed after this page finishes a review, as the start of the next one', async () => {
		const { client, comments, id } = await opened();
		comments.overallText = 'Looks right.';
		expect(await comments.saveOverall()).toBe(true);
		comments.overallText = 'Looks right. One more thing.';
		const shown = comments.overall?.edits;
		if (shown === undefined) throw new Error('the overall review was read');
		value(await client.finishReview(id, { version: version(1), comments: [], overall: shown }));
		await comments.reviewFinished(shown);

		// The finished review emptied the draft: what is typed is not saved, and not
		// said to have been changed elsewhere.
		expect(comments.overall?.body).toBe('');
		expect(comments.overallText).toBe('Looks right. One more thing.');
		expect(comments.overallUnsaved).toBe(true);
		expect(comments.overallWriting.changedElsewhere).toBe(false);
		expect(await comments.saveOverall()).toBe(true);
		expect(comments.overall?.body).toBe('Looks right. One more thing.');
		expect(comments.overallWriting.problem).toBe('');
	});

	it('does not rebase typing during Finish over words another tab saved', async () => {
		const { client, comments, id } = await opened();
		comments.overallText = 'The review being finished.';
		expect(await comments.saveOverall()).toBe(true);
		const shown = comments.overall?.edits;
		if (shown === undefined) throw new Error('the overall review was read');
		comments.setOverallSavePaused(true);
		comments.overallText = 'More from this tab.';
		value(await client.finishReview(id, { version: version(1), comments: [], overall: shown }));
		const cleared = value(await client.draftComments(id)).overall;
		value(
			await client.saveOverallReview(id, { edits: cleared.edits, body: 'Another tab wrote this.' })
		);

		await comments.reviewFinished(shown);
		comments.setOverallSavePaused(false);
		expect(await comments.saveOverall()).toBe(false);
		expect(comments.overallText).toBe('More from this tab.');
		expect(comments.overallWriting.changedElsewhere).toBe(true);
		expect(value(await client.draftComments(id)).overall.body).toBe('Another tab wrote this.');
	});

	it('shows changes from another tab after the editor has been restored to its saved words', async () => {
		const { client, comments, id } = await opened();
		comments.overallText = 'Original.';
		expect(await comments.saveOverall()).toBe(true);
		const shown = comments.overall?.edits;
		if (shown === undefined) throw new Error('the overall review was read');
		comments.overallText = 'Temporary change.';
		comments.overallText = 'Original.';
		expect(comments.overallUnsaved).toBe(false);

		value(await client.saveOverallReview(id, { edits: shown, body: 'Changed elsewhere.' }));
		await comments.load();
		expect(comments.overallText).toBe('Changed elsewhere.');
		expect(comments.overallUnsaved).toBe(false);
	});
});

describe('saving through a dropped connection', () => {
	it('keeps unfinished text out of the review and rejects late saves after discard', async () => {
		const { client, id } = await opened();
		const key = crypto.randomUUID();
		const send = (sequence: number, body: string | null) =>
			client.saveWriting(
				id,
				() => ({
					key,
					sequence,
					content:
						body === null
							? null
							: { ...place(1, 'src/a.ts', 2), fileInDiff: true, editing: null, body }
				}),
				new AbortController().signal
			);
		value(await send(2, 'Private thought'));
		expect((await send(1, 'Earlier words')).ok).toBe(false);
		const draft = value(await client.draftComments(id));
		expect(draft.comments).toHaveLength(0);
		expect(draft.writing).toMatchObject([{ content: { body: 'Private thought' } }]);
		expect(value(await client.previewReview(id, version(1))).text).not.toContain('Private thought');
		value(await send(3, null));
		expect((await send(4, 'Delayed')).ok).toBe(false);
		expect(value(await client.draftComments(id)).writing).toBeUndefined();
	});

	async function interrupted() {
		const { daemon, client, id } = await opened();
		const sync = new ReviewSync();
		const writes: unknown[] = [];
		const retrying = new ApiClient({
			base: daemon.origin,
			sync: sync.send.bind(sync),
			fetch: async (input, init) => {
				const headers = new Headers(init?.headers);
				if (init?.method !== 'GET') headers.set('origin', daemon.origin);
				const response = await fetch(input, { ...init, headers });
				if (init?.method === 'POST' && typeof init.body === 'string') {
					writes.push(JSON.parse(init.body));
					if (writes.length === 1) {
						await response.text();
						throw new TypeError('The reply was lost');
					}
				}
				return response;
			}
		});
		const comments = new Comments(id, retrying);
		await comments.load();
		return { client, comments, id, sync, writes };
	}

	it('keeps new words after the acknowledgement of a cleared line draft was lost', async () => {
		const { client, comments, id, sync, writes } = await interrupted();
		const writing = comments.start(place(1, 'src/a.ts', 2));
		const old = writing.editor;
		comments.typeComment(writing, 'First');
		comments.typeComment(writing, '');
		await expect.poll(() => sync.retryAt, { timeout: 5000 }).toBeDefined();
		comments.typeComment(writing, 'Replacement');
		sync.retryNow();
		await expect.poll(() => writing.backedUp, { timeout: 5000 }).toBe('Replacement');
		expect(writing.editor).not.toBe(old);
		expect(writes).toMatchObject([
			{ key: old, content: null },
			{ key: old, content: null },
			{ key: writing.editor, content: { body: 'Replacement' } }
		]);
		expect(value(await client.draftComments(id)).writing).toMatchObject([
			{ content: { body: 'Replacement' } }
		]);
	});

	it('recovers a lost comment acknowledgement without duplicating the comment', async () => {
		const { client, comments, id, sync } = await interrupted();
		const writing = comments.start(place(1, 'src/a.ts', 2));
		writing.body = 'Can we avoid this?';
		const saving = comments.save(writing, version(1));
		await expect.poll(() => sync.retryAt).toBeDefined();
		await comments.load();
		expect(comments.saved).toHaveLength(1);
		sync.retryNow();
		expect((await saving).kind).toBe('saved');
		expect(comments.saved).toHaveLength(1);
		expect(value(await client.draftComments(id)).comments).toHaveLength(1);
	});

	it('retries with the latest typing after losing the first overall save acknowledgement', async () => {
		const { client, comments, id, sync, writes } = await interrupted();
		comments.overallText = 'First';
		const saving = comments.saveOverall();
		await expect.poll(() => sync.retryAt).toBeDefined();
		comments.overallText = 'Second';
		comments.overallText = 'Third';
		expect(sync.pending).toBe(1);
		sync.retryNow();
		expect(await saving).toBe(true);
		expect(writes).toEqual([
			{ body: 'First', edits: 0 },
			{ body: 'Third', edits: 0 }
		]);
		expect(value(await client.draftComments(id)).overall.body).toBe('Third');
		expect(comments.overallUnsaved).toBe(false);
	});
});
