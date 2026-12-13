/**
 * Commenting on a row of Declarations changed (DESIGN 8.7), pure, so the
 * panel and its tests agree. A comment or a flag on a row is an ordinary
 * comment on the lines its header is on, from the header's first line to its
 * last: in the head for a declaration the change keeps, adds, renames or
 * moves, a signature change among them, and in the base for one it removes.
 * The header's lines need not be changed lines: when only a declaration's
 * body changed they are unchanged lines of a changed file, which a comment
 * may be on as on any other.
 *
 * A comment is drawn under a row when it is on exactly those lines, on that
 * side, whether it was written from the row or on the same lines in the
 * diff or the file reader; one on more lines, fewer, or other lines is not.
 */
import { oneLine, shortParameters } from '../code/declaration-words.ts';
import type { LineSelection } from '../review/comment-places.ts';
import type { LineNumber } from '../line-number.tiny.ts';
import type { Side } from '../side.tiny.ts';

/** What commenting on a row reads of it. */
export interface CommentedRow {
	readonly state: { readonly kind: string };
	readonly name: string;
	readonly header: string;
	/** Where each line of its header is written, on `side`. */
	readonly headerAt: readonly { readonly line: LineNumber }[];
	/** The side its header, and so `headerAt`, is on. */
	readonly side: Side;
}

/** The side a row's comment is on: the base for a removed declaration, the head for any other. */
export function commentSide(row: Pick<CommentedRow, 'state'>): Side {
	return row.state.kind === 'removed' ? 'old' : 'new';
}

/**
 * The lines a comment on a row is on: its header's, on the side
 * `commentSide` names. None where the row's header is not on that side,
 * which the daemon never sends, so a comment is never put on the wrong lines.
 */
export function headerLines(row: CommentedRow): LineSelection | undefined {
	const side = commentSide(row);
	const first = row.headerAt[0]?.line;
	const last = row.headerAt.at(-1)?.line;
	if (row.side !== side || first === undefined || last === undefined) return undefined;
	return first <= last ? { side, first, last } : { side, first: last, last: first };
}

/** Whether a comment's lines are those a row's comment is on, so it is drawn under the row. */
export function onHeaderLines(
	anchor: Pick<LineSelection, 'side' | 'first' | 'last'>,
	lines: LineSelection
): boolean {
	return anchor.side === lines.side && anchor.first === lines.first && anchor.last === lines.last;
}

/** The longest a header is shown over a row's comment, past which it is cut short with "…". */
export const LONGEST_SHOWN_HEADER = 60;

/** A row's header as the words over its comment show it: on one line, its parameters `(…)`, cut short. */
export function shortHeader(row: Pick<CommentedRow, 'header' | 'name'>): string {
	const text = shortParameters(oneLine(row.header), row.name);
	return text.length <= LONGEST_SHOWN_HEADER ? text : `${text.slice(0, LONGEST_SHOWN_HEADER - 1)}…`;
}

/**
 * What a row's comment is said to be on, to a screen reader, after its lines:
 * "on the lines of fun total(…): Money".
 */
export function onTheLinesOf(row: Pick<CommentedRow, 'header' | 'name'>): string {
	return `on the lines of ${shortHeader(row)}`;
}
