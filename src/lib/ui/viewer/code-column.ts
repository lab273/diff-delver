/**
 * Columns of a line of code as the page draws it (`draw-line.ts`): which
 * column of the line's text is at a point on the screen, and the text drawn
 * for a run of columns, for choosing a name with the pointer or a finger
 * (DESIGN 8.7). A character drawn by its code, such as `\x1B`, stands for
 * the length of text its `data-length` says; a line drawn otherwise than
 * written, marked `data-unread`, gives no columns.
 */

/** The element a line's text is drawn into, in a cell of code. */
export function drawnCode(cell: Element): Element | undefined {
	const code = cell.querySelector(':scope > .labelled > span') ?? cell;
	return code instanceof HTMLElement && code.dataset['unread'] === undefined ? code : undefined;
}

/** Each piece of drawn text, with the columns it stands for. */
function* pieces(code: Element): Generator<{ node: Text; first: number; length: number }> {
	const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
	let column = 0;
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		if (!(node instanceof Text)) continue;
		const escape = node.parentElement?.closest('.escape');
		const written =
			escape instanceof HTMLElement && code.contains(escape)
				? Number(escape.dataset['length'] ?? '1')
				: node.data.length;
		yield { node, first: column, length: written };
		column += written;
	}
}

/** Whether a piece is drawn as written, a character of the text for each of its own. */
function asWritten(piece: { node: Text; length: number }): boolean {
	return piece.node.data.length === piece.length;
}

/** Where a point is in the text, by the browser's caret. */
function caretAt(x: number, y: number): { node: Node; offset: number } | undefined {
	if (typeof document.caretPositionFromPoint === 'function') {
		const caret = document.caretPositionFromPoint(x, y);
		return caret === null ? undefined : { node: caret.offsetNode, offset: caret.offset };
	}
	return undefined;
}

/**
 * The column of the line's text at a point on the screen, or undefined off
 * the text. With `exact`, only a point over a character's own box; else the
 * nearest character, as a finger's tap is taken.
 */
export function columnAt(code: Element, x: number, y: number, exact: boolean): number | undefined {
	const caret = caretAt(x, y);
	if (caret === undefined || !code.contains(caret.node)) return undefined;
	for (const piece of pieces(code)) {
		if (piece.node !== caret.node) continue;
		const within = asWritten(piece) ? caret.offset : caret.offset > 0 ? piece.length : 0;
		const column = piece.first + within;
		if (!exact) return column;
		// The caret falls between two characters: the one the point is over is either.
		for (const near of [column, column - 1]) {
			const box = rangeOf(code, near, near + 1)?.getBoundingClientRect();
			if (box !== undefined && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
				return near;
		}
		return undefined;
	}
	return undefined;
}

/** The drawn text that columns `from` to `to` of the line stand for. */
export function rangeOf(code: Element, from: number, to: number): Range | undefined {
	if (from < 0 || to <= from) return undefined;
	const range = document.createRange();
	let started = false;
	for (const piece of pieces(code)) {
		const end = piece.first + piece.length;
		if (!started && from < end) {
			range.setStart(piece.node, asWritten(piece) ? from - piece.first : 0);
			started = true;
		}
		if (started && to <= end) {
			range.setEnd(piece.node, asWritten(piece) ? to - piece.first : piece.node.data.length);
			return range;
		}
	}
	return undefined;
}
