/**
 * Draws a line of a file into an element as text, never markup: tabs marked so
 * they can be told from spaces, white space at the end of a changed line
 * marked as git marks it, and characters that cannot be seen, or turn text
 * round, shown by their code (`line-pieces.ts`), and its text coloured by
 * language when its colours are known, each kind of code a class of its own
 * (`code-keyword`, `code-string`, ...) that the page's styles colour.
 *
 * On a removed line paired with an added one, the words each changed are
 * marked (`core/viewer/changed-words.ts`), as `del` and `ins` elements of the
 * class `changed-word`, which the page's styles colour. Matches of a search
 * are marked on it, the one the person is on apart from the others
 * (`search/marks.ts`), each one mark around the changed words it crosses,
 * whose colour gives way to the match's.
 *
 * The line is built with `textContent` rather than a template, so no white
 * space of the template's own can slip into code drawn with its white space kept.
 * It is drawn again only when what it shows changed, so marking a search's
 * matches costs a comparison on every line that has none. Drawing it again
 * keeps its text, so an end of the reader's selection in it is put back at
 * the same character (`keepingSelection`): colours that come while they are
 * selecting code, or a search marked meanwhile, leave the selection as it was.
 */
import type { Action } from 'svelte/action';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { linePieces, markedLine, type LinePiece } from '#lib/core/viewer/line-pieces.ts';
import type { ChangedWords } from '#lib/core/viewer/changed-words.ts';
import { markedText, type Mark, type MarkKind } from '#lib/core/search/marks.ts';
import { visibleText } from '#lib/core/hidden-characters.ts';

export interface DrawnLine {
	readonly text: LineText;
	/** A changed line, whose trailing white space is marked. */
	readonly changed: boolean;
	/** Its colours, in order; none for a line drawn plain. */
	readonly runs?: readonly ColourRun[] | undefined;
	/** A search's matches on it, in order. */
	readonly marks?: readonly Mark[] | undefined;
	/** The words it changed, against the line it is paired with; none for a line marked whole. */
	readonly words?: ChangedWords | undefined;
}

function span(className: string, text: string, title?: string): HTMLSpanElement {
	const element = document.createElement('span');
	element.className = className;
	element.textContent = text;
	if (title !== undefined) element.title = title;
	return element;
}

function nodeOf(piece: LinePiece): Node {
	switch (piece.kind) {
		case 'text':
			return piece.colour === undefined
				? document.createTextNode(piece.text)
				: span(`code-${piece.colour}`, piece.text);
		case 'tab':
			return span('tab', '\t');
		case 'trailing':
			return span('trailing', piece.text, 'White space at the end of the line');
		case 'escape': {
			const element = span('escape', piece.shown, `A character that is not seen: ${piece.shown}`);
			// How much of the line's text it stands for, so a column can be read back (`code-column.ts`).
			element.dataset['length'] = String(piece.character.length);
			return element;
		}
	}
}

/** Pieces' nodes, inside one mark when they are part of a match. */
export function markedNodes(nodes: readonly Node[], mark: MarkKind): readonly Node[] {
	if (mark === undefined) return nodes;
	const element = document.createElement('mark');
	element.className = mark === 'current' ? 'match current' : 'match';
	element.append(...nodes);
	return [element];
}

/** Nodes inside one changed word, removed or added. */
function wordNodes(nodes: readonly Node[], words: ChangedWords | undefined): readonly Node[] {
	if (words === undefined) return nodes;
	const element = document.createElement(words.kind === 'added' ? 'ins' : 'del');
	element.className = 'changed-word';
	element.append(...nodes);
	return [element];
}

function sameMarks(a: readonly Mark[] | undefined, b: readonly Mark[] | undefined): boolean {
	if (a === b) return true;
	if (a === undefined || b === undefined || a.length !== b.length) return false;
	return a.every((m, i) => {
		const other = b[i];
		return (
			other !== undefined &&
			m.start === other.start &&
			m.length === other.length &&
			m.current === other.current
		);
	});
}

/** A point in the page, as a selection's ends are given. */
interface Point {
	readonly node: Node;
	readonly offset: number;
}

/** The number of characters of `line`'s text before a point in it. */
function offsetIn(line: Node, point: Point): number {
	const range = document.createRange();
	range.setStart(line, 0);
	range.setEnd(point.node, point.offset);
	return range.toString().length;
}

/** The point `offset` characters into `line`'s text. */
function pointAt(line: Node, offset: number): Point {
	const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
	let left = offset;
	for (let text = walker.nextNode(); text !== null; text = walker.nextNode()) {
		const length = text.textContent?.length ?? 0;
		if (left <= length) return { node: text, offset: left };
		left -= length;
	}
	return { node: line, offset: line.childNodes.length };
}

/** The nodes the selection's ends were last seen in. */
interface SelectionEnds {
	anchor: Node | null;
	focus: Node | null;
	/** The reader's input may have moved the selection since it was last announced. */
	stale: boolean;
}

let selectionEnds: SelectionEnds | undefined;
let buttonsHeld = false;
const pending = new Map<HTMLElement, () => void>();

function noteSelectionEnds(ends: SelectionEnds): void {
	const selection = document.getSelection();
	ends.anchor = selection?.anchorNode ?? null;
	ends.focus = selection?.focusNode ?? null;
}

/**
 * The nodes the selection's ends are in, as last noted. Reading the selection
 * itself while nothing is selected makes Chromium lay the page out, which
 * every line drawn after another would pay, so its ends are noted once when
 * first asked and again whenever the selection changes, and a line is
 * compared with them; the selection is read only for a line an end is in.
 *
 * The browser announces a change of the selection a task after it makes it,
 * so a line drawn in between, as when its colours come just after the reader
 * pressed the button to start a drag, would be compared with ends that have
 * moved, and drawing it would lose the drag. Input that can move the
 * selection, and scrolling while a button is held, mark the ends stale, and
 * the next line drawn notes them again from the selection itself: once for
 * each such input, since input that leaves the selection where it was
 * announces nothing.
 */
function knownSelectionEnds(): SelectionEnds {
	if (selectionEnds !== undefined) return selectionEnds;
	const ends: SelectionEnds = { anchor: null, focus: null, stale: false };
	noteSelectionEnds(ends);
	document.addEventListener('selectionchange', () => {
		noteSelectionEnds(ends);
		ends.stale = false;
	});
	// Marked again on the next task too: a line drawn while the input is still
	// being handled notes the ends before the browser moves them.
	const markStale = (): void => {
		ends.stale = true;
		setTimeout(() => {
			ends.stale = true;
		}, 0);
	};
	// Whether a button is held, as in a drag, when the page may scroll and move
	// the selection without the pointer moving.
	const release = (): void => {
		buttonsHeld = false;
		ends.stale = true;
		for (const [line, redraw] of pending) {
			pending.delete(line);
			if (line.isConnected) keepingSelection(line, redraw);
		}
	};
	window.addEventListener('blur', release);
	const options = { capture: true, passive: true };
	document.addEventListener(
		'pointerdown',
		(event) => {
			buttonsHeld = event.buttons !== 0;
			markStale();
		},
		options
	);
	document.addEventListener(
		'pointermove',
		(event) => {
			buttonsHeld = event.buttons !== 0;
			if (buttonsHeld) markStale();
			else if (pending.size > 0) release();
		},
		options
	);
	const letGo = (event: PointerEvent): void => {
		if (event.buttons === 0) release();
	};
	document.addEventListener('pointerup', letGo, options);
	document.addEventListener('pointercancel', letGo, options);
	document.addEventListener(
		'scroll',
		() => {
			if (buttonsHeld) markStale();
		},
		options
	);
	document.addEventListener('keydown', markStale, options);
	document.addEventListener('selectstart', markStale, options);
	selectionEnds = ends;
	return ends;
}

/**
 * Draws `line`'s children again with `redraw`, which keeps its text, and puts
 * an end of the selection that was in it back at the same character, where
 * the browser would otherwise move it to the start of the line. A line no end
 * is in costs two comparisons with the ends last noted, not a look at the
 * selection, except the first line drawn after the reader's input that may
 * have moved them (`knownSelectionEnds`).
 */
function keepingSelection(line: HTMLElement, redraw: () => void): void {
	pending.delete(line);
	const known = knownSelectionEnds();
	if (known.stale) {
		noteSelectionEnds(known);
		known.stale = false;
	}
	const knownHere =
		(known.anchor !== null && line.contains(known.anchor)) ||
		(known.focus !== null && line.contains(known.focus));
	if (!knownHere) {
		redraw();
		return;
	}
	const selection = document.getSelection();
	const anchor = selection?.anchorNode ?? null;
	const focus = selection?.focusNode ?? null;
	if (selection === null || anchor === null || focus === null) {
		redraw();
		return;
	}
	const anchorHere = line.contains(anchor);
	const focusHere = line.contains(focus);
	if (!anchorHere && !focusHere) {
		redraw();
		return;
	}
	// On macOS, replacing the pressed text node before the first drag
	// movement breaks Chromium's native drag even if the caret is restored.
	// Leave just this line intact until release, keeping its latest drawing.
	if (buttonsHeld && selection.isCollapsed && anchorHere) {
		pending.set(line, redraw);
		return;
	}
	const anchorPoint: Point = { node: anchor, offset: selection.anchorOffset };
	const focusPoint: Point = { node: focus, offset: selection.focusOffset };
	const anchorOffset = anchorHere ? offsetIn(line, anchorPoint) : undefined;
	const focusOffset = focusHere ? offsetIn(line, focusPoint) : undefined;
	redraw();
	const from = anchorOffset === undefined ? anchorPoint : pointAt(line, anchorOffset);
	const to = focusOffset === undefined ? focusPoint : pointAt(line, focusOffset);
	selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
	// The change is announced later; a second drawing before then must find the new nodes.
	known.anchor = from.node;
	known.focus = to.node;
}

export const drawLine: Action<HTMLElement, DrawnLine> = (node, line) => {
	let shown: DrawnLine | undefined;
	const draw = (drawn: DrawnLine): void => {
		if (
			shown !== undefined &&
			shown.text === drawn.text &&
			shown.changed === drawn.changed &&
			shown.runs === drawn.runs &&
			shown.words === drawn.words &&
			sameMarks(shown.marks, drawn.marks)
		) {
			return;
		}
		shown = drawn;
		const pieces = linePieces(drawn.text, drawn.changed, drawn.runs);
		const words = drawn.words;
		const runs = markedLine(pieces, words?.ranges ?? [], drawn.marks ?? []);
		keepingSelection(node, () => {
			node.replaceChildren(
				...runs.flatMap((run) =>
					markedNodes(
						run.words.flatMap((word) =>
							wordNodes(word.pieces.map(nodeOf), word.changed ? words : undefined)
						),
						run.mark
					)
				)
			);
		});
	};
	draw(line);
	return { update: draw };
};

/** A line too long to colour, drawn plain, with a search's matches on it. */
export interface PlainLine {
	readonly text: string;
	/** A search's matches on it, in order, bounded (`MOST_MARKS_ON_A_LONG_LINE`). */
	readonly marks?: readonly Mark[] | undefined;
}

/**
 * Draws a line too long to colour as plain text, its hidden characters
 * written as their escapes in the text itself rather than a span each, so no
 * line, however long, makes an unbounded number of elements: one text node
 * when nothing is marked on it, and otherwise a node for each stretch between
 * its marks and one for each mark (`markedText`).
 */
export const drawPlainLine: Action<HTMLElement, PlainLine> = (node, line) => {
	let shown: PlainLine | undefined;
	const draw = (drawn: PlainLine): void => {
		if (shown !== undefined && shown.text === drawn.text && sameMarks(shown.marks, drawn.marks)) {
			return;
		}
		shown = drawn;
		const marks = drawn.marks ?? [];
		// Shown otherwise than written, its columns cannot be read back (`code-column.ts`).
		if (visibleText(drawn.text) === drawn.text) delete node.dataset['unread'];
		else node.dataset['unread'] = '';
		keepingSelection(node, () => {
			if (marks.length === 0) {
				node.textContent = visibleText(drawn.text);
				return;
			}
			node.replaceChildren(
				...markedText(drawn.text, marks).flatMap(({ text, mark }) =>
					markedNodes([document.createTextNode(visibleText(text))], mark)
				)
			);
		});
	};
	draw(line);
	return { update: draw };
};
