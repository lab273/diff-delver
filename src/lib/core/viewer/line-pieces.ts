/**
 * A line of a file as the page draws it (DESIGN 8.3): its text in pieces, so
 * that what cannot be seen, or could fool the eye, is shown for what it is.
 *
 * - On a changed line, a tab is kept as a tab but marked, so it can be told
 *   from spaces, and white space at the end is marked, as git marks it. An
 *   unchanged line's are left alone, so the marks draw the eye to the change.
 * - A carriage return at the end, from a file with CRLF line endings, is shown
 *   as `\r`, so a change of line endings is not a change of nothing.
 * - Control characters, and characters that change how text is drawn without
 *   being seen (zero-width spaces, the controls that reverse text direction, a
 *   byte-order mark, line and paragraph separators) are shown as escapes, such
 *   as `\x07` or `\u202E` (`hidden-characters.ts`, the same rule as for
 *   paths), so code never reads differently from what it is.
 *
 * Everything else is text, drawn as text: never markup. Text may be coloured
 * by language (`highlight/colour-run.ts`): plain text is split where a run of
 * colour starts or ends, and the marks above are drawn as they are, over any
 * colour, so they never depend on it. The words a rewritten line changed
 * (`changed-words.ts`) and a search's matches (`search/marks.ts`) cut the
 * pieces again where they start and end (`markedLine`).
 */
import type { ColourRun, TokenKind } from '../highlight/colour-run.ts';
import { escapeCharacter, isHiddenCharacter } from '../hidden-characters.ts';
import type { LineText } from '../line-text.tiny.ts';
import { markedRuns, withMarks, type Mark, type MarkKind } from '../search/marks.ts';
import type { TextRange } from './changed-words.ts';

export type LinePiece =
	/** Text, in the colour of its kind of code, or the page's own when it has none. */
	| { readonly kind: 'text'; readonly text: string; readonly colour?: TokenKind }
	| { readonly kind: 'tab' }
	/** White space at the end of a changed line. */
	| { readonly kind: 'trailing'; readonly text: string }
	/** A character shown by its code, such as `\x1B`, with the character itself kept. */
	| { readonly kind: 'escape'; readonly shown: string; readonly character: string };

/** How many characters of the line a piece stands for. */
export function lengthOf(piece: LinePiece): number {
	switch (piece.kind) {
		case 'text':
		case 'trailing':
			return piece.text.length;
		case 'tab':
			return 1;
		case 'escape':
			return piece.character.length;
	}
}

/** The kind of the run holding the character at `at`, if any; runs are in order and do not overlap. */
function colourAt(runs: readonly ColourRun[], at: number): TokenKind | undefined {
	for (const run of runs) {
		if (at < run.start) return undefined;
		if (at < run.start + run.length) return run.kind;
	}
	return undefined;
}

/** Plain text pieces split where a run of colour starts or ends, each with its colour. */
function coloured(pieces: readonly LinePiece[], runs: readonly ColourRun[]): readonly LinePiece[] {
	if (runs.length === 0) return pieces;
	const edges = new Set<number>();
	for (const run of runs) {
		edges.add(run.start);
		edges.add(run.start + run.length);
	}
	const out: LinePiece[] = [];
	let at = 0;
	for (const piece of pieces) {
		const length = lengthOf(piece);
		if (piece.kind !== 'text') {
			out.push(piece);
			at += length;
			continue;
		}
		let from = 0;
		for (let i = 1; i <= length; i += 1) {
			if (i === length || edges.has(at + i)) {
				const colour = colourAt(runs, at + from);
				const text = piece.text.slice(from, i);
				out.push(colour === undefined ? { kind: 'text', text } : { kind: 'text', text, colour });
				from = i;
			}
		}
		at += length;
	}
	return out;
}

/**
 * The pieces of a line. `changed` marks its tabs and the white space at its
 * end; an unchanged line's are left alone, as git leaves them. `runs` colour
 * its text, in order and not overlapping; a line without them is plain.
 */
export function linePieces(
	text: LineText,
	changed: boolean,
	runs: readonly ColourRun[] = []
): readonly LinePiece[] {
	const pieces: LinePiece[] = [];
	let end = text.length;
	if (changed) {
		let at = text.endsWith('\r') ? text.length - 1 : text.length;
		while (at > 0 && (text.charAt(at - 1) === ' ' || text.charAt(at - 1) === '\t')) at -= 1;
		end = at;
	}
	let plain = '';
	const flush = (): void => {
		if (plain !== '') pieces.push({ kind: 'text', text: plain });
		plain = '';
	};
	let index = 0;
	for (const character of text) {
		const here = index;
		index += character.length;
		if (here >= end && (character === ' ' || character === '\t')) {
			flush();
			const last = pieces.at(-1);
			if (last?.kind === 'trailing') {
				pieces[pieces.length - 1] = { kind: 'trailing', text: last.text + character };
			} else pieces.push({ kind: 'trailing', text: character });
			continue;
		}
		if (character === '\t' && changed) {
			flush();
			pieces.push({ kind: 'tab' });
		} else if (character !== '\t' && isHiddenCharacter(character)) {
			flush();
			pieces.push({ kind: 'escape', shown: escapeCharacter(character), character });
		} else plain += character;
	}
	flush();
	return coloured(pieces, runs);
}

/** How line pieces are measured and cut, for marking matches on them (`search/marks.ts`). */
export const LINE_PIECE_SHAPE = {
	size: lengthOf,
	cut: (piece: LinePiece, from: number, to: number): LinePiece | undefined => {
		switch (piece.kind) {
			case 'text':
				return piece.colour === undefined
					? { kind: 'text', text: piece.text.slice(from, to) }
					: { kind: 'text', text: piece.text.slice(from, to), colour: piece.colour };
			case 'trailing':
				return { kind: 'trailing', text: piece.text.slice(from, to) };
			case 'tab':
			case 'escape':
				return undefined;
		}
	}
};

/** Pieces drawn together inside one changed word, or outside any. */
export interface WordRun {
	readonly changed: boolean;
	readonly pieces: readonly LinePiece[];
}

/** Pieces drawn together: inside one search mark or outside any, and within that, the words it changed. */
export interface MarkedLineRun {
	readonly mark: MarkKind;
	readonly words: readonly WordRun[];
}

/**
 * A line's pieces cut where the words it changed (`changed-words.ts`) and a
 * search's matches start and end, as runs drawn together: a match outside,
 * so it is drawn as one mark however many changed words it crosses, and the
 * changed words within. A piece that cannot be cut, such as a tab, is in a
 * word or a match by where it starts. Both lists are in order and do not
 * overlap.
 */
export function markedLine(
	pieces: readonly LinePiece[],
	words: readonly TextRange[],
	marks: readonly Mark[]
): readonly MarkedLineRun[] {
	const worded = withMarks(
		pieces,
		words.map((w) => ({ start: w.start, length: w.length, current: false })),
		LINE_PIECE_SHAPE
	).map(({ piece, mark }) => ({ piece, changed: mark !== undefined }));
	const marked = withMarks(worded, marks, {
		size: (w) => lengthOf(w.piece),
		cut: (w, from, to) => {
			const piece = LINE_PIECE_SHAPE.cut(w.piece, from, to);
			return piece === undefined ? undefined : { piece, changed: w.changed };
		}
	});
	return markedRuns(marked).map(({ mark, pieces: within }) => {
		const runs: { changed: boolean; pieces: LinePiece[] }[] = [];
		for (const { piece, changed } of within) {
			const last = runs.at(-1);
			if (last !== undefined && last.changed === changed) last.pieces.push(piece);
			else runs.push({ changed, pieces: [piece] });
		}
		return { mark, words: runs };
	});
}
