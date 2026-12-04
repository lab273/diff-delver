/**
 * What the page counts of the changes it hides for only changing white space:
 * a part's own, never another group's drawn muted in it, the same in the
 * part's notice and in a hunk's.
 */
import { describe, expect, it } from 'vitest';
import type { ShownLineView } from '#lib/api/schemas.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { quietWhiteSpace, type Quieted } from '#lib/core/viewer/white-space.ts';
import type { GroupKeyView } from '#lib/api/schemas.ts';
import { groupKeyId } from '#lib/core/group-key-id.tiny.ts';
import { hiddenIn, wholeHunkHidden } from './white-space-notice.ts';

function text(value: string): LineText {
	const parsed = parseLineText(value);
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

const IGNORED: GroupKeyView = { kind: 'ignored' };

/** Where a line is at home: the part's change, another group's, or, in the changes since, no change of this version. */
type Home = 'here' | 'elsewhere' | 'put-back' | 'other';

function homeOf(home: Home): Extract<ShownLineView, { kind: 'added' }>['home'] {
	switch (home) {
		case 'here':
			return { kind: 'here', fresh: false };
		case 'elsewhere':
			return { kind: 'elsewhere', group: IGNORED, step: null };
		case 'put-back':
		case 'other':
			return { kind: 'here', fresh: false, nothingToTick: home };
	}
}

function removed(n: number, value: string, home: Home = 'here'): ShownLineView {
	return {
		kind: 'deleted',
		old: lineNumberOf(n),
		text: text(value),
		noNewlineAtEnd: false,
		home: homeOf(home)
	};
}

function added(n: number, value: string, home: Home = 'here'): ShownLineView {
	return {
		kind: 'added',
		new: lineNumberOf(n),
		text: text(value),
		noNewlineAtEnd: false,
		home: homeOf(home)
	};
}

function context(n: number, value: string): ShownLineView {
	return {
		kind: 'context',
		old: lineNumberOf(n),
		new: lineNumberOf(n),
		text: text(value),
		noNewlineAtEnd: false
	};
}

/** As the viewer draws a hunk with white space hidden. */
function drawn(lines: readonly ShownLineView[]): readonly Quieted<ShownLineView>[] {
	return quietWhiteSpace(lines, (line) => ({
		kind: line.kind,
		text: line.text,
		group: line.kind === 'context' || line.home.kind === 'here' ? '' : groupKeyId(line.home.group)
	}));
}

describe('counting the white-space changes a part hides', () => {
	it('counts only the part’s own changes, in a hunk as in the part', () => {
		const hunk = drawn([
			context(1, 'a'),
			removed(2, 'b'),
			removed(3, 'c', 'elsewhere'),
			added(2, '  b'),
			added(3, '  c', 'elsewhere'),
			context(4, 'd')
		]);
		expect(hiddenIn(hunk)).toBe(2);
		expect(wholeHunkHidden(hunk)).toBe(2);
	});

	it('draws a hunk whose hidden changes are all another group’s as it is', () => {
		const hunk = drawn([removed(3, 'c', 'elsewhere'), added(3, '  c', 'elsewhere')]);
		expect(hiddenIn(hunk)).toBe(0);
		expect(wholeHunkHidden(hunk)).toBeUndefined();
	});

	it('draws a hunk with a change left to see as it is', () => {
		const hunk = drawn([removed(2, 'b'), added(2, '  b'), added(3, 'new')]);
		expect(hiddenIn(hunk)).toBe(2);
		expect(wholeHunkHidden(hunk)).toBeUndefined();
	});

	it('never counts a line that is no change of this version, nor folds away a line marked “=”', () => {
		// In the changes since: the author's earlier code and the line put back, differing only in white space.
		const putBack = [removed(2, '\tb', 'other'), added(2, 'b', 'put-back')];
		const alone = drawn(putBack);
		expect(hiddenIn(alone)).toBe(0);
		expect(wholeHunkHidden(alone)).toBeUndefined();
		// Beside one of this version's own white-space changes, the hunk is drawn, so the "=" is seen.
		const beside = drawn([...putBack, removed(3, '\tc', 'other'), added(3, '  c')]);
		expect(beside.every((d) => d.kind === 'quiet')).toBe(true);
		expect(hiddenIn(beside)).toBe(1);
		expect(wholeHunkHidden(beside)).toBeUndefined();
		// The author's earlier code paired with a change of this version folds as before, counting that change.
		const own = drawn([removed(3, '\tc', 'other'), added(3, '  c')]);
		expect(wholeHunkHidden(own)).toBe(1);
	});
});
