/**
 * The words changed within a rewritten line (DESIGN 8.3), as GitHub marks
 * them: a removed line is compared with the added line beside it, paired as
 * side by side pairs them (`side-by-side.ts`: in each run of changes, the
 * removed lines in order beside the added lines in order), in the unified view
 * as in the split one, and the words each side removed or added are marked.
 *
 * The comparison is the one of a rewritten block of Markdown
 * (`diff/word-diff.ts`), by its rule for code: two lines that share too
 * little are left marked as whole lines. So is a line too long to colour
 * (`LONGEST_LINE_TO_COLOUR`), which bounds the work for a pair. With white
 * space hidden, white space is compared as white space whatever it is, and a
 * change of white space alone is not marked, nor white space at either end
 * of a change.
 *
 * A run of lines is paired at once, which costs its length; each pair is
 * compared only when one of its lines is asked for, and once.
 */
import { characterCount, type CharacterCount } from '../character-count.tiny.ts';
import { wordDiff, wordTokens } from '../diff/word-diff.ts';
import type { LineText } from '../line-text.tiny.ts';
import { LONGEST_LINE_TO_COLOUR } from '../highlight/limits.ts';
import { sideBySide, type LineSide } from './side-by-side.ts';
import { isWhiteSpace } from './white-space.ts';

/** Characters `start` to `start + length` of a line. */
export interface TextRange {
	readonly start: CharacterCount;
	readonly length: CharacterCount;
}

/** The words a line removed or added, in order and apart; empty when it changed only white space. */
export interface ChangedWords {
	readonly kind: 'removed' | 'added';
	readonly ranges: readonly TextRange[];
}

/** The words a removed line removed and the added line beside it added. */
export interface LineWordChanges {
	readonly removed: readonly TextRange[];
	readonly added: readonly TextRange[];
}

/** Runs of tokens marked, as ranges of their text, joined where they touch. */
function rangesOf(tokens: readonly string[], marked: ReadonlySet<number>): TextRange[] {
	const ranges: TextRange[] = [];
	let at = 0;
	for (const [i, token] of tokens.entries()) {
		if (marked.has(i)) {
			const last = ranges.at(-1);
			if (last !== undefined && last.start + last.length === at) {
				ranges[ranges.length - 1] = {
					start: last.start,
					length: characterCount(last.length + token.length)
				};
			} else ranges.push({ start: characterCount(at), length: characterCount(token.length) });
		}
		at += token.length;
	}
	return ranges;
}

/** The ranges without the white space at either end, and none of white space alone. */
function trimmed(text: string, ranges: readonly TextRange[]): TextRange[] {
	return ranges.flatMap((r) => {
		let start: number = r.start;
		let end = r.start + r.length;
		while (start < end && isWhiteSpace(text.charAt(start))) start += 1;
		while (end > start && isWhiteSpace(text.charAt(end - 1))) end -= 1;
		return end > start
			? [{ start: characterCount(start), length: characterCount(end - start) }]
			: [];
	});
}

/**
 * The words `removed` removed and `added` added, or undefined when the two
 * lines are left marked as whole lines: either is too long, or they share
 * too little.
 */
export function lineWordChanges(
	removed: LineText,
	added: LineText,
	hideWhiteSpace: boolean
): LineWordChanges | undefined {
	if (removed.length > LONGEST_LINE_TO_COLOUR || added.length > LONGEST_LINE_TO_COLOUR) {
		return undefined;
	}
	const before = wordTokens(removed);
	const after = wordTokens(added);
	const compared = (tokens: readonly string[]): readonly string[] =>
		hideWhiteSpace ? tokens.map((t) => (isWhiteSpace(t) ? ' ' : t)) : tokens;
	const steps = wordDiff(compared(before), compared(after), 'code');
	if (steps === undefined) return undefined;
	const gone = new Set<number>();
	const come = new Set<number>();
	for (const step of steps) {
		if (step.kind === 'removed') gone.add(step.old);
		else if (step.kind === 'added') come.add(step.new);
	}
	const old = rangesOf(before, gone);
	const now = rangesOf(after, come);
	return hideWhiteSpace
		? { removed: trimmed(removed, old), added: trimmed(added, now) }
		: { removed: old, added: now };
}

/**
 * What pairing needs to know of a line: which side it is on as drawn (a
 * white-space change hidden is on both), and for a changed one its text and
 * whether its words may be marked: not when it is muted because another group
 * holds it.
 */
export type LineForWords =
	| { readonly side: 'both' }
	| {
			readonly side: Exclude<LineSide, 'both'>;
			readonly text: LineText;
			readonly markable: boolean;
	  };

/**
 * The words changed on each line of `lines`, a hunk or a run of lines as
 * drawn, found when a line is asked for: undefined for a line not paired,
 * or left marked as a whole.
 */
export function changedWordsIn<T>(
	lines: readonly T[],
	view: (line: T) => LineForWords,
	hideWhiteSpace: boolean
): (line: T) => ChangedWords | undefined {
	interface Pair {
		readonly removed: LineText;
		readonly added: LineText;
		readonly lines: readonly [T, T];
	}
	const partners = new Map<T, Pair>();
	for (const row of sideBySide(lines, (line) => view(line).side)) {
		if (row.old === undefined || row.new === undefined || row.old === row.new) continue;
		const old = view(row.old);
		const now = view(row.new);
		if (old.side === 'both' || now.side === 'both' || !old.markable || !now.markable) continue;
		const pair: Pair = { removed: old.text, added: now.text, lines: [row.old, row.new] };
		partners.set(row.old, pair);
		partners.set(row.new, pair);
	}
	const found = new Map<T, ChangedWords | null>();
	return (line) => {
		const known = found.get(line);
		if (known !== undefined) return known ?? undefined;
		const pair = partners.get(line);
		if (pair === undefined) return undefined;
		const changes = lineWordChanges(pair.removed, pair.added, hideWhiteSpace);
		const [removed, added] = pair.lines;
		found.set(removed, changes === undefined ? null : { kind: 'removed', ranges: changes.removed });
		found.set(added, changes === undefined ? null : { kind: 'added', ranges: changes.added });
		return found.get(line) ?? undefined;
	};
}

/** A line of a diff drawn read only, as it is, for pairing: every changed line's words may be marked. */
export function readOnlyLineForWords(line: {
	readonly kind: 'context' | 'deleted' | 'added';
	readonly text: LineText;
}): LineForWords {
	switch (line.kind) {
		case 'context':
			return { side: 'both' };
		case 'deleted':
			return { side: 'old', text: line.text, markable: true };
		case 'added':
			return { side: 'new', text: line.text, markable: true };
	}
}
