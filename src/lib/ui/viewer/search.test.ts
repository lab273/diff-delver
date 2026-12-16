/**
 * Searching within the diff as the page does it (`search.svelte.ts`), against
 * a real daemon through the typed client the page uses: counting what the
 * daemon found with what the page opened, and moving from match to match,
 * round at both ends, past parts the filter hides or that are closed.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import { ApiClient } from '#lib/api/client.ts';
import { DEFAULT_SETTINGS, type ViewSettings } from '#lib/core/settings.ts';
import { partIndexOf, type PartIndex } from '#lib/core/part-index.tiny.ts';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import { defineFixture, emptyRepo, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { shownPath } from '#lib/core/shown-path.tiny.ts';
import { searchedQuery } from '#lib/core/search/find-text.ts';
import { parseSearchText } from '#lib/core/search/search-text.tiny.ts';
import { placesIn } from './search-places.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { mcpOverHttp } from '../../../../tests/support/mcp-client.ts';
import { Viewer } from './viewer.svelte.ts';
import { pageNow } from './said.ts';
import type { CurrentMatch } from './search.svelte.ts';

// Search reads diff parts. Don't launch an unrelated declaration lookup
// that would still be in flight when the test stops its daemon.
const searchSettings = { ...DEFAULT_SETTINGS, declarations: false };

const numbered = (n: number): string => `const n${String(n)} = ${String(n)};`;

/** Sixty lines with an unchanged `findme` among the hidden ones, at line 30. */
const A_BEFORE = Array.from({ length: 60 }, (_, i) =>
	i + 1 === 30 ? '// findme, unchanged' : numbered(i + 1)
);
const A_AFTER = A_BEFORE.map((line, i) =>
	i + 1 === 10 ? 'const findme10 = 10;' : i + 1 === 50 ? "const findme50 = 'findme';" : line
);

/** Thirty lines, two of them indented with spaces, which the change turns to tabs. */
const D_BEFORE = Array.from({ length: 30 }, (_, i) =>
	i + 1 === 2 ? '  spaced2();' : i + 1 === 25 ? '  spaced25();' : numbered(i + 1)
);
const D_AFTER = D_BEFORE.map((line) => line.replace(/^ {2}/, '\t'));

/**
 * `a.ts`: a match in its first hunk, two in its second and one in the
 * unchanged lines between them; `b.ts`, new, two; `c.ts`, none; `d.ts`, two
 * hunks that only change white space.
 */
const searched = defineFixture('viewer-search', async (repo) => {
	await repo.write('a.ts', `${A_BEFORE.join('\n')}\n`);
	await repo.write('c.ts', 'nothing\n');
	await repo.write('d.ts', `${D_BEFORE.join('\n')}\n`);
	await repo.commit('base');
	await repo.write('d.ts', `${D_AFTER.join('\n')}\n`);
	await repo.write('a.ts', `${A_AFTER.join('\n')}\n`);
	await repo.write('b.ts', 'findme b\nfindme c\n');
	await repo.write('c.ts', 'nothing at all\n');
});

const A = partIndexOf(0);
const B = partIndexOf(1);
const D = partIndexOf(3);

/** A fetch that holds back, or fails, the lines of one part while a test says so. */
class HeldFetch {
	#held: Promise<void> | undefined;
	#release: (() => void) | undefined;
	#arrived: (() => void) | undefined;
	failing = false;
	/** Settled when a request for `b.ts`'s lines has come while they are held. */
	arrived: Promise<void> = Promise.resolve();

	/** Holds the answers to requests for `b.ts`'s lines until `release` is called. */
	hold(): void {
		this.#held = new Promise((resolve) => {
			this.#release = resolve;
		});
		this.arrived = new Promise((resolve) => {
			this.#arrived = resolve;
		});
	}

	release(): void {
		this.#release?.();
		this.#held = undefined;
	}

	readonly fetch: typeof fetch = async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url.includes('/part?') && url.includes('path=b.ts')) {
			if (this.failing) throw new TypeError('fetch failed');
			this.#arrived?.();
			await this.#held;
		}
		return fetch(input, init);
	};
}

async function opened(settings: Partial<ViewSettings> = {}) {
	const repo = await useFixture(searched);
	const daemon = await testDaemon();
	const held = new HeldFetch();
	const client = new ApiClient({ fetch: held.fetch, base: daemon.origin, token: daemon.token });
	const started = value(await client.start({ directory: repo.dir }));
	if (started.kind !== 'opened') throw new Error(started.kind);
	const page = value(await client.loadDiff(started.diff.id));
	const viewer = new Viewer(
		{ frame: page, sentAt: pageNow() },
		false,
		{ ...searchSettings, ...settings },
		client
	);
	return { viewer, search: viewer.search, held };
}

/** Where a match is, for comparing: its part and line, or its part's name. */
function where(viewer: Viewer, match: CurrentMatch | undefined): string {
	if (match === undefined) return 'none';
	const path = viewer.parts[match.at]?.part.path ?? '?';
	return match.place.kind === 'path'
		? `${path} name`
		: `${path} ${match.place.line.text.slice(match.place.start, match.place.start + 12)} ${String(match.place.start)}`;
}

async function steps(viewer: Viewer, moves: readonly boolean[]): Promise<string[]> {
	const seen: string[] = [];
	for (const forward of moves) {
		const moved = await viewer.search.step(forward);
		seen.push(`${String(viewer.search.ordinal)} ${where(viewer, moved)}`);
	}
	return seen;
}

async function searchFor(viewer: Viewer, text: string): Promise<void> {
	viewer.search.text = text;
	await viewer.search.search();
}

function partOf(viewer: Viewer, at: PartIndex) {
	const state = viewer.parts[at];
	if (state === undefined) throw new Error(`No part ${String(at)}`);
	return state;
}

/** The first block of hidden lines after a part's first hunk. */
function hiddenBetweenHunks(viewer: Viewer, at: PartIndex): number {
	const lines = partOf(viewer, at).lines;
	if (lines.kind !== 'loaded') throw new Error(lines.kind);
	const firstHunk = lines.blocks.findIndex((b) => b.kind === 'hunk');
	return lines.blocks.findIndex((b, i) => b.kind === 'hidden' && i > firstHunk);
}

describe('searching within the diff on its page', () => {
	it('goes from match to match, round at both ends, and round within the one part that has them all', async () => {
		const { viewer, search } = await opened();
		await searchFor(viewer, 'findme');
		expect(search.summary).toBe('5 matches in 2 files. Press Enter to go to the first.');
		expect(await steps(viewer, [true, true, true, true, true, true])).toEqual([
			'1 a.ts findme10 = 1 6',
			"2 a.ts findme50 = ' 6",
			"3 a.ts findme'; 18",
			'4 b.ts findme b 0',
			'5 b.ts findme c 0',
			'1 a.ts findme10 = 1 6'
		]);
		// Previous from the first goes round to the last.
		expect(await steps(viewer, [false, false])).toEqual(['5 b.ts findme c 0', '4 b.ts findme b 0']);
		expect(search.summary).toBe('4 of 5 matches in 2 files');

		// Every match in one part: round within it, both ways.
		await searchFor(viewer, 'const findme');
		expect(search.summary).toBe('2 matches in 1 file. Press Enter to go to the first.');
		expect(await steps(viewer, [true, true, true, false, false])).toEqual([
			'1 a.ts const findme 0',
			'2 a.ts const findme 0',
			'1 a.ts const findme 0',
			'2 a.ts const findme 0',
			'1 a.ts const findme 0'
		]);
		expect(where(viewer, search.current)).toBe('a.ts const findme 0');
	});

	it('counts matches in unchanged lines the page opened, in their place among the others', async () => {
		const { viewer, search } = await opened();
		await searchFor(viewer, 'findme');
		await viewer.load(A);
		await viewer.openLines(A, hiddenBetweenHunks(viewer, A), 'all');
		expect(search.matchesIn(A)).toBe(4);
		expect(search.summary).toBe('6 matches in 2 files. Press Enter to go to the first.');
		expect(await steps(viewer, [true, true, true])).toEqual([
			'1 a.ts findme10 = 1 6',
			'2 a.ts findme, unch 3',
			"3 a.ts findme50 = ' 6"
		]);
		// With Changed lines only, the opened line is not read.
		search.changedOnly = true;
		await search.search();
		expect(search.matchesIn(A)).toBe(3);
		expect(search.summary).toBe('5 matches in 2 files. Press Enter to go to the first.');
	});

	it('passes over parts the filter hides, and closed parts with Skip closed files', async () => {
		const { viewer, search } = await opened();
		await viewer.tick({ kind: 'part', at: B }, true);
		expect(partOf(viewer, B).open).toBe(false);
		await searchFor(viewer, 'findme');
		expect(search.summary).toBe('5 matches in 2 files. Press Enter to go to the first.');

		viewer.onlyWaiting = true;
		expect(search.summary).toBe('3 matches in 1 file. Press Enter to go to the first.');
		expect(await steps(viewer, [true, true, true, true])).toEqual([
			'1 a.ts findme10 = 1 6',
			"2 a.ts findme50 = ' 6",
			"3 a.ts findme'; 18",
			'1 a.ts findme10 = 1 6'
		]);
		expect(await steps(viewer, [false])).toEqual(["3 a.ts findme'; 18"]);

		viewer.onlyWaiting = false;
		search.skipClosed = true;
		expect(search.summary).toBe('3 of 3 matches in 1 file');
		expect(await steps(viewer, [true])).toEqual(['1 a.ts findme10 = 1 6']);
		search.skipClosed = false;
		expect(await steps(viewer, [false])).toEqual(['5 b.ts findme c 0']);
		// Moving to a match in a closed part opened it; the search puts it back.
		expect(partOf(viewer, B).open).toBe(true);
		search.close();
		expect(partOf(viewer, B).open).toBe(false);
	});

	it('stays on the match the person is on when lines are opened above it in its part', async () => {
		const { viewer, search } = await opened();
		await searchFor(viewer, 'findme');
		expect(await steps(viewer, [true, true])).toEqual([
			'1 a.ts findme10 = 1 6',
			"2 a.ts findme50 = ' 6"
		]);
		await viewer.openLines(A, hiddenBetweenHunks(viewer, A), 'all');
		// The opened line's match comes before it now: the same match, counted third.
		expect(where(viewer, search.current)).toBe("a.ts findme50 = ' 6");
		expect(search.summary).toBe('3 of 6 matches in 2 files');
		// The mark drawn as the current one is on that line, at that offset.
		const place = search.current?.place;
		if (place?.kind !== 'line') throw new Error('Not on a line');
		const marked = [...(search.marksIn(A)?.lines.entries() ?? [])].flatMap(([line, marks]) =>
			marks.filter((m) => m.current).map((m) => ({ line, start: m.start }))
		);
		expect(marked).toEqual([{ line: place.line, start: 6 }]);
		expect(place.line.text).toBe("const findme50 = 'findme';");
		expect(await steps(viewer, [true])).toEqual(["4 a.ts findme'; 18"]);
		expect(await steps(viewer, [false, false])).toEqual([
			"3 a.ts findme50 = ' 6",
			'2 a.ts findme, unch 3'
		]);
	});

	it('goes on from where the match the person is on was when its opened lines are closed again', async () => {
		const { viewer, search } = await opened();
		await searchFor(viewer, 'findme');
		await viewer.wholeFile(A);
		expect(await steps(viewer, [true, true])).toEqual([
			'1 a.ts findme10 = 1 6',
			'2 a.ts findme, unch 3'
		]);
		// Only the changes again: the line the person is on is not drawn.
		await viewer.wholeFile(A);
		expect(search.ordinal).toBeUndefined();
		expect(search.summary).toBe('5 matches in 2 files. Press Enter to go to the next.');
		expect(await steps(viewer, [true])).toEqual(["2 a.ts findme50 = ' 6"]);

		// And back: Previous goes on from there too.
		await viewer.wholeFile(A);
		expect(await steps(viewer, [false])).toEqual(['2 a.ts findme, unch 3']);
		await viewer.wholeFile(A);
		expect(await steps(viewer, [false])).toEqual(['1 a.ts findme10 = 1 6']);
	});

	it('says no place among the matches once the one the person is on is hidden or skipped, and goes on from it', async () => {
		const { viewer, search } = await opened();
		await searchFor(viewer, 'findme');
		expect(await steps(viewer, [true, true, true, true])).toContain('4 b.ts findme b 0');
		// Ticking it closes it, and the filter hides it.
		await viewer.tick({ kind: 'part', at: B }, true);
		viewer.onlyWaiting = true;
		expect(search.ordinal).toBeUndefined();
		expect(search.summary).toBe('3 matches in 1 file. Press Enter to go to the next.');
		expect(search.describeCurrent()).toBe(search.summary);
		expect(await steps(viewer, [false])).toEqual(["3 a.ts findme'; 18"]);

		// With Skip closed files, a part ticked, and so closed, stops counting too.
		viewer.onlyWaiting = false;
		await viewer.tick({ kind: 'part', at: B }, false);
		expect(await steps(viewer, [true])).toEqual(['4 b.ts findme b 0']);
		search.skipClosed = true;
		await viewer.tick({ kind: 'part', at: B }, true);
		expect(search.summary).toBe('3 matches in 1 file. Press Enter to go to the next.');
		expect(await steps(viewer, [true])).toEqual(['1 a.ts findme10 = 1 6']);
	});

	it('waits for lines already on their way before moving into their part, and says when they cannot be read', async () => {
		const { viewer, held } = await opened();
		await searchFor(viewer, 'findme');
		expect(await steps(viewer, [true, true, true])).toContain("3 a.ts findme'; 18");
		// b.ts's lines are on their way, as when it comes near the screen, and held.
		held.hold();
		const coming = viewer.load(B);
		await held.arrived;
		expect(partOf(viewer, B).lines.kind).toBe('loading');
		const moving = steps(viewer, [true]);
		// Let go once the move has had every chance to go on without them.
		setTimeout(() => {
			held.release();
		}, 0);
		expect(await moving).toEqual(['4 b.ts findme b 0']);
		await coming;

		// Lines that cannot be read: the move stops there and says so, and the next tries again.
		const again = await opened();
		await searchFor(again.viewer, 'findme');
		expect(await steps(again.viewer, [true, true, true])).toContain("3 a.ts findme'; 18");
		again.held.failing = true;
		expect(await again.search.step(true)).toBeUndefined();
		expect(again.search.summary).toMatch(
			/^Could not read the lines of b\.ts, so its matches cannot be shown\. .+ Press Enter to try again\.$/
		);
		expect(where(again.viewer, again.search.current)).toBe("a.ts findme'; 18");
		again.held.failing = false;
		expect(await steps(again.viewer, [true])).toEqual(['4 b.ts findme b 0']);
	});
	it('says why lines could not be read only while they cannot be', async () => {
		const unreadable =
			/^Could not read the lines of b\.ts, so its matches cannot be shown\. .+ Press Enter to try again\.$/;
		const { viewer, search, held } = await opened();
		await searchFor(viewer, 'findme');
		expect(await steps(viewer, [true, true, true])).toContain("3 a.ts findme'; 18");
		held.failing = true;
		expect(await search.step(true)).toBeUndefined();
		expect(search.summary).toMatch(unreadable);
		// The part's own Try again reads them: the box no longer says they cannot be.
		held.failing = false;
		await viewer.load(B);
		expect(search.summary).toBe('3 of 5 matches in 2 files');
	});

	it('goes past a part whose lines cannot be read when Enter tries them once more, both ways', async () => {
		const { viewer, search, held } = await opened();
		await searchFor(viewer, 'findme');
		expect(await steps(viewer, [true, true, true])).toContain("3 a.ts findme'; 18");
		held.failing = true;
		expect(await search.step(true)).toBeUndefined();
		expect(search.summary).toMatch(/^Could not read the lines of b\.ts/);
		expect(await steps(viewer, [true])).toEqual(['1 a.ts findme10 = 1 6']);
		// One sentence, and no Try again from the client's message for a file the search gave up on.
		expect(search.summary).toBe(
			'1 of 5 matches in 2 files. Skipped b.ts: its lines could not be read again.'
		);
		expect(search.describeCurrent()).toBe(
			'1 of 5 matches in 2 files, in a.ts, line 10. Skipped b.ts: its lines could not be read again.'
		);
		// Going backwards, from the first match round to b.ts and past it.
		expect(await steps(viewer, [false])).toEqual(["3 a.ts findme'; 18"]);
		expect(search.summary).toMatch(/^3 of 5 matches in 2 files\. Skipped b\.ts: /);
		// Read at last: nothing is said of them, and the move goes into them again.
		held.failing = false;
		await viewer.load(B);
		expect(search.summary).toBe('3 of 5 matches in 2 files');
		expect(await steps(viewer, [true])).toEqual(['4 b.ts findme b 0']);
	});

	it('says so, and claims no place, when the page could not show the match moved to', async () => {
		const { viewer, search } = await opened();
		await searchFor(viewer, 'findme');
		const moved = await search.step(true);
		if (moved === undefined) throw new Error('No match');
		search.notShown(moved);
		const said =
			'The match moved to, in a.ts, could not be shown on the page. Press Enter to go to the next.';
		expect(search.summary).toBe(said);
		expect(search.status).toEqual({ count: '', where: '', note: said });
		expect(search.describeCurrent()).toBe(said);
		expect(await steps(viewer, [true])).toEqual(["2 a.ts findme50 = ' 6"]);
		expect(search.summary).toBe('2 of 5 matches in 2 files');
	});

	it('does nothing once a newer version has taken the search over while a move waited', async () => {
		const { viewer, search, held } = await opened();
		await searchFor(viewer, 'findme');
		expect(await steps(viewer, [true, true, true])).toContain("3 a.ts findme'; 18");
		const before = { current: viewer.current, match: where(viewer, search.current) };
		// The move waits for b.ts's lines; meanwhile a newer version takes over.
		held.hold();
		const moving = search.step(true);
		await held.arrived;
		search.handOver();
		held.release();
		expect(await moving).toBeUndefined();
		expect({ current: viewer.current, match: where(viewer, search.current) }).toEqual(before);
	});
	it('puts back the white space it showed on the very hunk it showed it in, and on no other', async () => {
		const { viewer, search } = await opened({ hideWhiteSpace: true });
		viewer.hideWhiteSpace = true;
		await searchFor(viewer, 'spaced2();');
		expect(await steps(viewer, [true])).toEqual(['1 d.ts spaced2(); 2']);
		const hunks = (): boolean[] => {
			const lines = partOf(viewer, D).lines;
			if (lines.kind !== 'loaded') throw new Error(lines.kind);
			return lines.blocks.flatMap((b) => (b.kind === 'hunk' ? [b.showWhiteSpace] : []));
		};
		// The match is in a change drawn as an unchanged line: its hunk shows its changes.
		expect(hunks()).toEqual([true, false]);
		search.close();
		expect(hunks()).toEqual([false, false]);

		// Moved to again, and the part's lines fetched afresh, with the person
		// showing every white-space change: closing the search leaves them shown.
		search.open = true;
		await searchFor(viewer, 'spaced2();');
		await steps(viewer, [true]);
		partOf(viewer, D).lines = { kind: 'waiting' };
		await viewer.load(D);
		viewer.showWhiteSpace(D);
		search.close();
		expect(hunks()).toEqual([true, true]);
	});
	it('says where the match is, on which side, and why text cannot be searched for', async () => {
		const { viewer, search } = await opened();
		await searchFor(viewer, 'n10 = 10');
		await steps(viewer, [true]);
		expect(search.describeCurrent()).toBe(
			'1 of 1 match in 1 file, in a.ts, removed line 10, as it was numbered before the change.'
		);
		await searchFor(viewer, 'findme10');
		await steps(viewer, [true]);
		expect(search.describeCurrent()).toBe('1 of 1 match in 1 file, in a.ts, line 10.');
		await searchFor(viewer, 'a.t');
		await steps(viewer, [true]);
		expect(search.describeCurrent()).toBe('1 of 1 match in 1 file, in the name of a.ts.');

		await searchFor(viewer, 'find\u0000me');
		expect(search.summary).toBe(
			'That holds a NUL character, which no line of text holds: leave it out.'
		);
		await searchFor(viewer, 'find\nme');
		expect(search.summary).toBe('Search for text on one line.');
	});

	it('searches the changes since as the view draws them, and agrees with the page on each part', async () => {
		const lines = (change: (i: number) => string | undefined): string =>
			`${Array.from({ length: 20 }, (_, i) => change(i + 1) ?? numbered(i + 1)).join('\n')}\n`;
		const repo = await emptyRepo();
		await repo.write(
			'a.ts',
			lines(() => undefined)
		);
		await repo.write('c.ts', 'as it was\n');
		await repo.commit('base');
		await repo.write(
			'a.ts',
			lines((i) => (i === 3 ? 'findme early' : undefined))
		);
		await repo.write('b.ts', 'findme b\n');
		await repo.write('c.ts', 'changed\n');
		const daemon = await testDaemon();
		const client = new ApiClient({ fetch, base: daemon.origin, token: daemon.token });
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		await repo.write(
			'a.ts',
			lines((i) => (i === 3 ? 'edit 3' : i === 18 ? 'findme later' : undefined))
		);
		// Put back as it was: shown apart in the changes since, and not searched.
		await repo.write('c.ts', 'as it was\n');
		value(await client.updateDiff(id));
		const viewerOf = async (since: boolean): Promise<Viewer> => {
			const page = value(
				await client.loadDiff(
					id,
					'sections',
					undefined,
					undefined,
					since ? { kind: 'version', version: value(parseRevisionNumber(1)) } : undefined
				)
			);
			return new Viewer({ frame: page, sentAt: pageNow() }, false, searchSettings, client);
		};

		// The whole diff: the line added before and kept, and b.ts.
		const whole = await viewerOf(false);
		await searchFor(whole, 'findme');
		expect(whole.search.summary).toBe('2 matches in 2 files. Press Enter to go to the first.');

		// The changes since: the earlier code, which only the view draws, and the line added since.
		const since = await viewerOf(true);
		expect(since.since).toBeDefined();
		await searchFor(since, 'findme');
		expect(since.search.summary).toBe('2 matches in 1 file. Press Enter to go to the first.');
		expect(await steps(since, [true, true, true])).toEqual([
			'1 a.ts findme early 0',
			'2 a.ts findme later 0',
			'1 a.ts findme early 0'
		]);
		const query = value(parseSearchText('findme'));
		for (const state of since.parts) {
			await since.load(state.index);
			const loaded = partOf(since, state.index).lines;
			if (loaded.kind !== 'loaded') throw new Error(loaded.kind);
			const places = placesIn(
				shownPath(state.part.path),
				loaded.blocks,
				searchedQuery(query, false),
				since.search.options
			);
			expect(places.length).toBe(since.search.matchesIn(state.index));
		}

		// Changed lines only reads the earlier side's deleted line too.
		since.search.changedOnly = true;
		await since.search.search();
		expect(since.search.summary).toBe('2 matches in 1 file. Press Enter to go to the first.');

		// Nothing found says that the files shown apart were not searched, and only then.
		expect(since.filesApart.untickable.map((f) => f.path)).toEqual(['c.ts']);
		await searchFor(since, 'as it was');
		expect(since.search.summary).toBe('No matches. The files shown apart below are not searched.');
		await searchFor(whole, 'as it was');
		expect(whole.search.summary).toBe('No matches');
	});

	it('opens the fold within its own hunk that a match is in, and folds it again on closing', async () => {
		const lines = (change: (i: number) => string | undefined): string =>
			`${Array.from({ length: 20 }, (_, i) => change(i + 1) ?? numbered(i + 1)).join('\n')}\n`;
		const repo = await emptyRepo();
		await repo.write(
			'a.ts',
			lines(() => undefined)
		);
		await repo.commit('base');
		// Line 3 for alpha; lines 8 to 10, four lines on, for beta: one hunk.
		await repo.write(
			'a.ts',
			lines((i) => (i === 3 || (i >= 8 && i <= 10) ? `changed ${String(i)}` : undefined))
		);
		const daemon = await testDaemon();
		const client = new ApiClient({ fetch, base: daemon.origin, token: daemon.token });
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		const session = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => session.close());
		const version = 1;
		await session.call('upsert_sections', {
			report: id,
			version,
			sections: [
				{ id: 'alpha', title: 'Alpha' },
				{ id: 'beta', title: 'Beta' }
			]
		});
		const assigned = await session.call('assign', {
			report: id,
			version,
			items: [
				{ file: 'a.ts', lines: '-3,+3', section: 'alpha' },
				{ file: 'a.ts', lines: '-8..-10,+8..+10', section: 'beta' }
			]
		});
		expect(assigned.refused).toBe(false);
		const page = value(await client.loadDiff(id));
		const viewer = new Viewer({ frame: page, sentAt: pageNow() }, false, searchSettings, client);
		// Line 12 is unchanged: kept with beta's own, folded in alpha's with beta's changes.
		// The file has a match in each of its two parts.
		await searchFor(viewer, 'const n12');
		expect(viewer.search.summary).toBe('2 matches in 1 file. Press Enter to go to the first.');
		const alpha = viewer.parts.find(
			(p) => p.part.group.kind === 'section' && p.part.group.section === 'alpha'
		);
		if (alpha === undefined) throw new Error('no alpha');
		await viewer.load(alpha.index);
		const folds = (): boolean[] => {
			const loaded = alpha.lines;
			if (loaded.kind !== 'loaded') throw new Error(loaded.kind);
			return loaded.blocks.flatMap((b) => (b.kind === 'elsewhere' ? [b.shown] : []));
		};
		expect(folds()).toEqual([false]);
		const query = value(parseSearchText('const n12'));
		for (const state of viewer.parts) {
			await viewer.load(state.index);
			const loaded = partOf(viewer, state.index).lines;
			if (loaded.kind !== 'loaded') throw new Error(loaded.kind);
			const places = placesIn(
				shownPath(state.part.path),
				loaded.blocks,
				searchedQuery(query, false),
				viewer.search.options
			);
			expect(places.length).toBe(viewer.search.matchesIn(state.index));
		}
		expect(await steps(viewer, [true])).toEqual(['1 a.ts const n12 =  0']);
		expect(viewer.search.current?.at).toBe(alpha.index);
		expect(folds()).toEqual([true]);
		viewer.search.close();
		expect(folds()).toEqual([false]);
	});

	it('counts and finds a change once, in its own part, when its hunk is split across sections', async () => {
		const lines = (change: (i: number) => string | undefined): string =>
			`${Array.from({ length: 20 }, (_, i) => change(i + 1) ?? numbered(i + 1)).join('\n')}\n`;
		const repo = await emptyRepo();
		await repo.write(
			'a.ts',
			lines(() => undefined)
		);
		await repo.commit('base');
		await repo.write(
			'a.ts',
			lines((i) => (i === 3 ? 'findme early' : undefined))
		);
		const daemon = await testDaemon();
		const client = new ApiClient({ fetch, base: daemon.origin, token: daemon.token });
		const started = value(await client.start({ directory: repo.dir }));
		if (started.kind !== 'opened') throw new Error(started.kind);
		const id = started.diff.id;
		await repo.write(
			'a.ts',
			lines((i) => (i === 3 ? 'findme early' : i === 10 ? 'findme now' : undefined))
		);
		value(await client.updateDiff(id));
		// Line 10's removal and what replaced it, one hunk, in two sections.
		const session = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => session.close());
		const sorted = await session.call('upsert_sections', {
			report: id,
			version: 2,
			sections: [
				{ id: 'alpha', title: 'Alpha' },
				{ id: 'beta', title: 'Beta' }
			]
		});
		expect(sorted.refused).toBe(false);
		const assigned = await session.call('assign', {
			report: id,
			version: 2,
			items: [
				{ file: 'a.ts', lines: '+10', section: 'alpha' },
				{ file: 'a.ts', lines: '-10', section: 'beta' }
			]
		});
		expect(assigned.refused).toBe(false);
		const viewerOf = async (since: boolean): Promise<Viewer> => {
			const page = value(
				await client.loadDiff(
					id,
					'sections',
					undefined,
					undefined,
					since ? { kind: 'version', version: value(parseRevisionNumber(1)) } : undefined
				)
			);
			return new Viewer({ frame: page, sentAt: pageNow() }, false, searchSettings, client);
		};
		const query = value(parseSearchText('const n10'));
		for (const since of [false, true]) {
			const viewer = await viewerOf(since);
			viewer.search.changedOnly = true;
			await searchFor(viewer, 'const n10');
			expect(viewer.search.summary, `since: ${String(since)}`).toBe(
				'1 match in 1 file. Press Enter to go to the first.'
			);
			expect(await steps(viewer, [true, true])).toEqual([
				'1 a.ts const n10 =  0',
				'1 a.ts const n10 =  0'
			]);
			for (const state of viewer.parts) {
				await viewer.load(state.index);
				const loaded = partOf(viewer, state.index).lines;
				if (loaded.kind !== 'loaded') throw new Error(loaded.kind);
				const places = placesIn(
					shownPath(state.part.path),
					loaded.blocks,
					searchedQuery(query, false),
					viewer.search.options
				);
				expect(places.length).toBe(viewer.search.matchesIn(state.index));
			}
			// Only in beta, whose change it is; alpha draws it muted.
			expect(viewer.parts.map((p) => viewer.search.matchesIn(p.index))).toEqual(
				viewer.parts.map((p) =>
					p.part.group.kind === 'section' && p.part.group.section === 'beta' ? 1 : 0
				)
			);
		}
	});
});
