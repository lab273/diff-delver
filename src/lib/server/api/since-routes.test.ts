/**
 * The changes since a review's routes (DESIGN 6.5) against a real daemon,
 * through the typed client: the files and how the source moved, one file's
 * lines with the current changes they are, and what is refused, with its
 * message.
 */
import { describe, expect, it } from 'vitest';
import { describeApiError } from '#lib/api/client.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import {
	browserClient,
	browserCookie,
	clientOf,
	rawRequest,
	testDaemon
} from '../../../../tests/support/daemons.ts';
import { emptyRepo } from '../../../../tests/support/fixture-repos.ts';
import { BADGE_AFTER, BADGE_BEFORE, STAMP } from '../../../../tests/support/image-fixtures.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseSearchText } from '#lib/core/search/search-text.tiny.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';

const revision = (n: number): RevisionNumber => value(parseRevisionNumber(n));
const path = (text: string) => escapedRepoPath(value(parseRepoPath(text)));
const from = (n: number): SinceStart => ({ kind: 'version', version: revision(n) });
const lines = (count: number, change: (i: number) => string | undefined = () => undefined) =>
	`${Array.from({ length: count }, (_, i) => change(i + 1) ?? `line ${String(i + 1)}`).join('\n')}\n`;

describe('the changes since routes', () => {
	it('give the files changed since a version and one file’s lines, and a review’s only to the reviewer’s browser', async () => {
		const repo = await emptyRepo();
		await repo.write('src/a.ts', lines(20));
		await repo.commit('first');
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 3 ? 'edit 3' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 3 ? 'edit 3' : i === 15 ? 'edit 15' : undefined))
		);
		value(await client.updateDiff(id));

		const browser = await browserClient(daemon);
		const since = value(await browser.changesSince(id, revision(2), from(1)));
		expect(since).toEqual({
			version: 2,
			from: 1,
			review: null,
			movement: { kind: 'changed' },
			base: null,
			movementWords: 'changed',
			files: [
				{
					path: 'src/a.ts',
					oldPath: null,
					kind: 'author',
					change: 'changed',
					added: 1,
					removed: 1,
					putBack: false,
					inDiff: 'src/a.ts'
				}
			]
		});
		const file = value(await browser.readSinceFile(id, revision(2), from(1), path('src/a.ts')));
		expect(file.tooLarge).toBeNull();
		expect(file.blocks.map((b) => b.kind)).toEqual(['hidden', 'hunk', 'hidden']);
		const hunk = file.blocks.find((b) => b.kind === 'hunk');
		expect(hunk?.kind === 'hunk' ? hunk.lines.filter((l) => l.kind !== 'context') : []).toEqual([
			{
				kind: 'deleted',
				old: 15,
				text: 'line 15',
				noNewlineAtEnd: false,
				unit: { side: 'old', line: 15 }
			},
			{
				kind: 'added',
				new: 15,
				text: 'edit 15',
				noNewlineAtEnd: false,
				unit: { side: 'new', line: 15 }
			}
		]);

		const old = await client.changesSince(id, revision(1), from(1));
		expect(old).toMatchObject({ ok: false, error: { status: 409, reason: 'VersionOutOfDate' } });
		const nothing = await client.changesSince(id, revision(2), from(2));
		expect(nothing).toMatchObject({ ok: false, error: { status: 422, reason: 'NothingSince' } });
		if (!nothing.ok) {
			expect(describeApiError(nothing.error)).toBe(
				"Version 2 is this Delve's current version, so there is nothing to compare it with. Choose an earlier version."
			);
		}
		// A search of them is found once, and kept; on a version no longer current it is
		// refused as the comparison is, though its index was kept.
		const searchSince = async (version: number) =>
			client.searchDiff(id, {
				version: revision(version),
				assignments: value(await client.loadDiff(id, 'sections', revision(version))).assignments,
				view: 'sections',
				text: value(parseSearchText('edit 15')),
				matchCase: false,
				changedOnly: false,
				compare: from(1)
			});
		for (let n = 0; n < 2; n += 1) {
			expect(value(await searchSince(2)).parts).toMatchObject([{ path: 'src/a.ts', matches: 1 }]);
		}
		const unchanged = await client.readSinceFile(id, revision(2), from(1), path('src/b.ts'));
		expect(unchanged).toMatchObject({
			ok: false,
			error: { status: 404, reason: 'FileNotChangedSince' }
		});
		const both = await rawRequest(daemon.port, {
			path: `/api/diffs/${id}/since?version=2&from=1&review=1`,
			headers: { authorization: `Bearer ${daemon.token}` }
		});
		expect(both.status).toBe(400);
		expect(both.body).toContain(
			'give either the version or the review to compare with, and not both'
		);
		const sinceReview: SinceStart = { kind: 'review', review: value(parseReviewNumber(1)) };
		const noReview = await browser.changesSince(id, revision(2), sinceReview);
		expect(noReview).toMatchObject({ ok: false, error: { status: 404, reason: 'ReviewNotFound' } });
		// A finished review is the reviewer's own: nothing but a browser that may
		// read reviews learns whether there is one, as with the Delve's history.
		// The view of them too, with what the person can do instead.
		const view = await client.loadDiff(id, 'sections', revision(2), undefined, sinceReview);
		expect(view).toMatchObject({
			ok: false,
			error: { status: 403, reason: 'BrowserSessionRequired' }
		});
		if (!view.ok) {
			expect(describeApiError(view.error)).toBe(
				'This browser was let in by a link, which is not enough to see the changes since a finished review: they are yours, as your reviews are. Press “Turn on comments in this browser” to see them here, or look at the changes since the version before.'
			);
		}
		for (const refused of [
			await client.changesSince(id, revision(2), sinceReview),
			await client.readSinceFile(id, revision(2), sinceReview, path('src/a.ts')),
			await client.readColours(id, {
				version: revision(2),
				path: path('src/a.ts'),
				old: [],
				new: [],
				compare: sinceReview
			}),
			await client.searchDiff(id, {
				version: revision(2),
				assignments: value(await client.loadDiff(id, 'sections', revision(2))).assignments,
				view: 'sections',
				text: value(parseSearchText('edit')),
				matchCase: false,
				changedOnly: false,
				compare: sinceReview
			})
		]) {
			expect(refused).toMatchObject({
				ok: false,
				error: { status: 403, reason: 'BrowserSessionRequired' }
			});
		}

		// Updated since: version 2's search is refused, though its index was kept.
		await repo.write(
			'src/a.ts',
			lines(20, (i) =>
				i === 3 ? 'edit 3' : i === 15 ? 'edit 15' : i === 18 ? 'edit 18' : undefined
			)
		);
		value(await client.updateDiff(id));
		expect(await searchSince(2)).toMatchObject({
			ok: false,
			error: { status: 409, reason: 'VersionOutOfDate' }
		});
	});

	it('give the view of the changes since: its frame, a part’s lines and a tick of only what changed since', async () => {
		const repo = await emptyRepo();
		await repo.write('src/a.ts', lines(20));
		await repo.commit('first');
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 3 ? 'edit 3' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 3 ? 'edit 3' : i === 15 ? 'edit 15' : undefined))
		);
		value(await client.updateDiff(id));

		const browser = await browserClient(daemon);
		const whole = value(await browser.loadDiff(id, 'sections', revision(2)));
		const frame = value(await browser.loadDiff(id, 'sections', revision(2), undefined, from(1)));
		expect(whole.comparison).toBeNull();
		expect(frame.comparison).toMatchObject({ from: 1, review: null });
		expect(frame.frame).not.toBe(whole.frame);
		const [part] = frame.groups.flatMap((g) => g.parts);
		expect(part?.tally).toMatchObject({ units: 2, reviewed: 0 });
		if (part === undefined) throw new Error('no part');
		const query = {
			version: revision(2),
			assignments: frame.assignments,
			view: 'sections',
			group: part.group,
			path: part.path
		} as const;
		const read = value(await browser.readSincePart(id, query, from(1)));
		expect(read.nothingToTick).toBe(0);
		expect(read.blocks.map((b) => b.kind)).toEqual(['hidden', 'hunk', 'hidden']);

		// The earlier side is coloured from the comparison's file, by its own line numbers.
		const colours = value(
			await browser.readColours(id, {
				version: revision(2),
				path: part.path,
				old: [{ first: value(parseLineNumber(15)), last: value(parseLineNumber(15)) }],
				new: [],
				compare: from(1)
			})
		);
		expect(colours.old).toMatchObject({ kind: 'coloured', lines: [{ number: 15 }] });

		const marked = value(
			await browser.markReviewed(id, {
				version: revision(2),
				target: {
					kind: 'slice',
					group: part.group,
					path: part.path,
					sorting: frame.sorting
				},
				reviewed: true,
				view: 'sections',
				compare: 'version-1'
			})
		);
		expect(marked.parts[0]?.tally).toMatchObject({ units: 2, reviewed: 2 });
		// Its file is counted as the frame counts it: the lines since, not the whole file's.
		expect(marked.files.map((f) => [f.added, f.removed])).toEqual(
			frame.files.map((f) => [f.added, f.removed])
		);
		expect(marked.files.map((f) => [f.added, f.removed])).toEqual([[1, 1]]);
		// The whole diff agrees: two of its four changes are reviewed.
		const after = value(await browser.loadDiff(id, 'sections', revision(2)));
		expect(after.groups.flatMap((g) => g.parts)[0]?.tally).toMatchObject({
			units: 4,
			reviewed: 2
		});
		const nothing = await browser.loadDiff(id, 'sections', revision(2), undefined, from(2));
		expect(nothing).toMatchObject({ ok: false, error: { status: 422, reason: 'NothingSince' } });
	});

	it('draw a page of an older version asked for the changes since, on the server too', async () => {
		const repo = await emptyRepo();
		await repo.write('src/a.ts', lines(20));
		await repo.commit('first');
		await repo.write(
			'src/a.ts',
			lines(20, (i) => (i === 3 ? 'edit 3' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		for (const edit of ['edit 15', 'edit 16']) {
			await repo.write(
				'src/a.ts',
				lines(20, (i) => (i === 3 ? 'edit 3' : i === 15 ? edit : undefined))
			);
			value(await client.updateDiff(id));
		}
		// Version 2 is no longer the current one, so the page offers the current
		// version's changes since, an address it works out as the server draws it.
		const page = await rawRequest(daemon.port, {
			path: `/diffs/${id}?version=2&since=version-1`,
			headers: { cookie: await browserCookie(daemon) }
		});
		expect(page.status).toBe(200);
		expect(page.body).toContain('?since=version-1');
	});

	it('serve an image’s earlier picture by its part, and since a review only to the reviewer’s browser', async () => {
		const repo = await emptyRepo();
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('src/a.ts', lines(5));
		await repo.commit('first');
		await repo.write('logo.png', BADGE_AFTER);
		await repo.write(
			'src/a.ts',
			lines(5, (i) => (i === 2 ? 'edit 2' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		const browser = await browserClient(daemon);
		const comment = value(
			await browser.addDraftComment(id, {
				kind: 'comment',
				version: revision(1),
				anchor: {
					path: path('src/a.ts'),
					side: 'new',
					first: lineNumberOf(2),
					last: lineNumberOf(2)
				},
				body: 'Why this?'
			})
		);
		value(
			await browser.finishReview(id, {
				version: revision(1),
				comments: [{ id: comment.id, edits: comment.edits }],
				overall: value(await browser.draftComments(id)).overall.edits
			})
		);
		await repo.write('logo.png', STAMP);
		value(await client.updateDiff(id));

		const sinceReview: SinceStart = { kind: 'review', review: value(parseReviewNumber(1)) };
		const frame = value(
			await browser.loadDiff(id, 'sections', revision(2), undefined, sinceReview)
		);
		const logo = frame.groups.flatMap((g) => g.parts).find((p) => p.path === 'logo.png');
		if (logo === undefined) throw new Error('no part for the logo');
		const sinceLines = value(
			await browser.readSincePart(
				id,
				{
					version: revision(2),
					assignments: frame.assignments,
					view: 'sections',
					group: logo.group,
					path: logo.path
				},
				sinceReview
			)
		);
		expect(sinceLines.image).toMatchObject({
			old: { kind: 'image', size: BADGE_AFTER.byteLength },
			new: { kind: 'image', size: STAMP.byteLength },
			change: 'changed, image'
		});

		const address = (compare: SinceStart) =>
			browser.imageAddress(id, { version: revision(2), side: 'old', path: logo.path, compare });
		const cookie = await browserCookie(daemon);
		const fromReview = await fetch(address(sinceReview), { headers: { cookie } });
		expect(fromReview.status).toBe(200);
		expect(fromReview.headers.get('content-type')).toBe('image/png');
		expect(fromReview.headers.get('cache-control')).toBe('no-store');
		expect(fromReview.headers.get('content-security-policy')).toContain('sandbox');
		expect(new Uint8Array(await fromReview.arrayBuffer())).toEqual(BADGE_AFTER);
		const fromVersion = await fetch(address(from(1)), { headers: { cookie } });
		expect(new Uint8Array(await fromVersion.arrayBuffer())).toEqual(BADGE_AFTER);
		expect(fromVersion.headers.get('cache-control')).toBe('private, max-age=3600');
		// A finished review's earlier picture is the reviewer's own, as its lines are.
		const refused = await fetch(address(sinceReview), {
			headers: { authorization: `Bearer ${daemon.token}` }
		});
		expect(refused.status).toBe(403);
		expect(await refused.text()).toContain('BrowserSessionRequired');

		// So is a search of them: what it counts is the earlier side's too.
		const search = (compare: string) =>
			`${daemon.origin}/api/diffs/${id}/search?version=2&assignments=${frame.assignments}&view=sections&text=edit&matchCase=false&changedOnly=false&compare=${compare}`;
		const searched = await fetch(search('review-1'), { headers: { cookie } });
		expect(searched.status).toBe(200);
		expect(searched.headers.get('cache-control')).toBe('no-store');
		expect(await searched.json()).toEqual({ parts: [] });
		const notSearched = await fetch(search('review-1'), {
			headers: { authorization: `Bearer ${daemon.token}` }
		});
		expect(notSearched.status).toBe(403);
		expect(await notSearched.text()).toContain('BrowserSessionRequired');
		const sinceVersion = await fetch(search('version-1'), {
			headers: { authorization: `Bearer ${daemon.token}` }
		});
		expect(sinceVersion.status).toBe(200);
		expect(sinceVersion.headers.get('cache-control')).toBeNull();
	});

	it('serve a file shown apart by its path in them: its sizes and sides, its pictures and its colours', async () => {
		const repo = await emptyRepo();
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('src/a.ts', lines(5));
		await repo.write('src/b.ts', lines(5));
		await repo.commit('first');
		await repo.write('logo.png', BADGE_AFTER);
		await repo.write(
			'src/a.ts',
			lines(5, (i) => (i === 2 ? 'edit 2' : undefined))
		);
		await repo.write(
			'src/b.ts',
			lines(5, (i) => (i === 3 ? 'edit 3' : undefined))
		);
		const daemon = await testDaemon();
		const client = clientOf(daemon);
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		// The picture and src/a.ts put back as they were: the diff no longer has them.
		await repo.write('logo.png', BADGE_BEFORE);
		await repo.write('src/a.ts', lines(5));
		value(await client.updateDiff(id));

		const browser = await browserClient(daemon);
		const since = value(await browser.changesSince(id, revision(2), from(1)));
		expect(since.files.map((f) => [f.path, f.putBack, f.inDiff])).toEqual([
			['logo.png', true, null],
			['src/a.ts', true, null]
		]);
		const logo = value(await browser.readSinceFile(id, revision(2), from(1), path('logo.png')));
		expect(logo.image).toMatchObject({
			old: { kind: 'image', size: BADGE_AFTER.byteLength },
			new: { kind: 'image', size: BADGE_BEFORE.byteLength }
		});
		expect(logo.sizes).toEqual({ old: BADGE_AFTER.byteLength, new: BADGE_BEFORE.byteLength });
		const cookie = await browserCookie(daemon);
		for (const [side, bytes] of [
			['old', BADGE_AFTER],
			['new', BADGE_BEFORE]
		] as const) {
			const picture = await fetch(
				browser.imageAddress(id, {
					version: revision(2),
					side,
					path: path('logo.png'),
					compare: from(1),
					apart: '1'
				}),
				{ headers: { cookie } }
			);
			expect(picture.status).toBe(200);
			expect(picture.headers.get('content-type')).toBe('image/png');
			expect(picture.headers.get('content-security-policy')).toContain('sandbox');
			expect(new Uint8Array(await picture.arrayBuffer())).toEqual(bytes);
		}

		const one = [{ first: lineNumberOf(2), last: lineNumberOf(2) }];
		const colours = value(
			await browser.readColours(id, {
				version: revision(2),
				path: path('src/a.ts'),
				old: one,
				new: one,
				compare: from(1),
				apart: '1'
			})
		);
		expect(colours.old).toMatchObject({ kind: 'coloured', lines: [{ number: 2 }] });
		expect(colours.new).toMatchObject({ kind: 'coloured', lines: [{ number: 2 }] });
		// Without apart, the path is the diff's, which no longer has it.
		const notInDiff = await browser.readColours(id, {
			version: revision(2),
			path: path('src/a.ts'),
			old: [],
			new: one
		});
		expect(notInDiff).toMatchObject({ ok: false, error: { status: 422, reason: 'FileNotInDiff' } });

		// A file shown apart is one of the changes since, so it needs to know which.
		for (const route of ['colours', 'image']) {
			const alone = await rawRequest(daemon.port, {
				path: `/api/diffs/${id}/${route}?version=2&side=new&path=logo.png&apart=1`,
				headers: { authorization: `Bearer ${daemon.token}` }
			});
			expect(alone.status).toBe(400);
			expect(alone.body).toContain('give compare too');
		}
	});
});
