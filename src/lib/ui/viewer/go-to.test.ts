/**
 * The order `p` goes through the threads of earlier reviews in, the flag `F`
 * goes to next in a part, what `F` says when it has none to go to, and which
 * part a line is gone to in when several draw it.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import { ApiClient } from '#lib/api/client.ts';
import { DEFAULT_SETTINGS } from '#lib/core/settings.ts';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import { emptyRepo } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { mcpOverHttp } from '../../../../tests/support/mcp-client.ts';
import { RANK } from './bookmark.ts';
import {
	flagAfter,
	linesHome,
	nextOpenThread,
	noFlagHereWords,
	type ReadingPlace
} from './go-to.svelte.ts';
import { pageNow } from './said.ts';
import { Viewer } from './viewer.svelte.ts';

type Status = 'open' | 'changed' | 'resolved';
const thread = (id: number, status: Status) => ({ id, status });

describe('the next thread of an earlier review', () => {
	const threads = [
		thread(1, 'open'),
		thread(2, 'resolved'),
		thread(3, 'changed'),
		thread(4, 'open')
	];

	it('goes through the open ones in the order they were started, then back to the first', () => {
		expect(nextOpenThread(threads, false, undefined)).toEqual({
			next: thread(1, 'open'),
			backToFirst: false
		});
		expect(nextOpenThread(threads, false, 1)?.next.id).toBe(3);
		expect(nextOpenThread(threads, false, 3)?.next.id).toBe(4);
		expect(nextOpenThread(threads, false, 4)).toEqual({
			next: thread(1, 'open'),
			backToFirst: true
		});
	});

	it('takes those whose code changed first in the changes since', () => {
		expect(nextOpenThread(threads, true, undefined)?.next.id).toBe(3);
		expect(nextOpenThread(threads, true, 3)?.next.id).toBe(1);
		expect(nextOpenThread(threads, true, 4)).toEqual({
			next: thread(3, 'changed'),
			backToFirst: true
		});
	});

	it('starts again from the first when the last gone to is resolved since', () => {
		expect(nextOpenThread(threads, false, 2)).toEqual({
			next: thread(1, 'open'),
			backToFirst: false
		});
	});

	it('says nothing of going back when there is only one', () => {
		expect(nextOpenThread([thread(5, 'open')], false, 5)).toEqual({
			next: thread(5, 'open'),
			backToFirst: false
		});
	});

	it('finds none when every one is resolved', () => {
		expect(nextOpenThread([thread(1, 'resolved')], false, undefined)).toBeUndefined();
		expect(nextOpenThread([], true, undefined)).toBeUndefined();
	});
});

describe('the next flag in a part', () => {
	const placed = (id: number, place: ReadingPlace) => ({ flag: { id }, place });
	// Flags 4 and 2 are drawn under the same line; 7 further down.
	const same = [placed(2, [0, 1, 3]), placed(4, [0, 1, 3]), placed(7, [0, 2, 0])];

	it('is the first drawn at or after where the reader is', () => {
		expect(flagAfter(same, [0, -1, -1], undefined)?.flag.id).toBe(2);
		expect(flagAfter(same, [0, 1, 3], undefined)?.flag.id).toBe(2);
		expect(flagAfter(same, [0, 1, 4], undefined)?.flag.id).toBe(7);
		expect(flagAfter(same, [0, 3, 0], undefined)).toBeUndefined();
	});

	it('from a flag, is past it and past those drawn with it before it', () => {
		expect(flagAfter(same, [0, 1, 3], 2)?.flag.id).toBe(4);
		expect(flagAfter(same, [0, 1, 3], 4)?.flag.id).toBe(7);
		expect(flagAfter(same, [0, 1, 3], 7)).toBeUndefined();
	});

	it('from a flag not in the part, goes by where the reader is', () => {
		expect(flagAfter(same, [0, 1, 4], 9)?.flag.id).toBe(7);
	});
});

describe('what F says with no flag to go to', () => {
	it('says how to flag a line when there is none', () => {
		expect(noFlagHereWords([], 2)).toBe('No lines are flagged yet. Press f on a line to flag it.');
	});

	it('says where flags are that it cannot go to', () => {
		expect(noFlagHereWords([{ version: 1 }, { version: 2 }], 2)).toContain(
			'the changes since do not draw'
		);
		expect(noFlagHereWords([{ version: 1 }], 2)).toContain('an earlier version');
	});
});

describe('the part a line is gone to in', () => {
	it('is the one that keeps it with its own changes, before one that folds it', async () => {
		const numbered = (n: number): string => `const n${String(n)} = ${String(n)};`;
		const lines = (change: (i: number) => string | undefined): string =>
			`${Array.from({ length: 20 }, (_, i) => change(i + 1) ?? numbered(i + 1)).join('\n')}\n`;
		const repo = await emptyRepo();
		await repo.write(
			'a.ts',
			lines(() => undefined)
		);
		await repo.commit('base');
		// Line 3 for alpha; lines 8 to 10 for beta: one hunk.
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
		await session.call('upsert_sections', {
			report: id,
			version: 1,
			sections: [
				{ id: 'alpha', title: 'Alpha' },
				{ id: 'beta', title: 'Beta' }
			]
		});
		await session.call('assign', {
			report: id,
			version: 1,
			items: [
				{ file: 'a.ts', lines: '-3,+3', section: 'alpha' },
				{ file: 'a.ts', lines: '-8..-10,+8..+10', section: 'beta' }
			]
		});
		const page = value(await client.loadDiff(id));
		const viewer = new Viewer({ frame: page, sentAt: pageNow() }, false, DEFAULT_SETTINGS, client);
		const sectionOf = (index: number): string | undefined => {
			const group = viewer.parts[index]?.part.group;
			return group?.kind === 'section' ? group.section : undefined;
		};
		const home = async (line: number) => {
			const found = await linesHome(viewer, viewer.parts, { side: 'new', line }, () => true);
			return [sectionOf(found?.part.index ?? -1), found?.priority];
		};
		// Line 12 is folded within alpha's hunk, which comes first, and kept with beta's own.
		expect(await home(12)).toEqual(['beta', RANK.context]);
		// Line 9 is beta's own change.
		expect(await home(9)).toEqual(['beta', RANK.ownChange]);
		// Line 5 is kept with the changes of both: the first part keeps it.
		expect(await home(5)).toEqual(['alpha', RANK.context]);
	});
});
