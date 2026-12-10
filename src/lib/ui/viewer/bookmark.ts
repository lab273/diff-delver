/** A tab-local reading place, using file identity and line numbers within one version. */
import { z } from 'zod';
import { GroupKeySchema, OrderStepSchema, PartQuerySchema } from '#lib/api/schemas.ts';
import type { BlockState, OpenLine, PartState } from './part-state.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';

const lineSchema = z.object({ side: z.enum(['old', 'new']), line: z.number().int().positive() });
const bookmarkSchema = PartQuerySchema.pick({ path: true }).extend({
	group: GroupKeySchema,
	/** The part's step in its section's reading order; null after the steps, left out by an older page. */
	step: OrderStepSchema.nullish(),
	version: z.number().int().positive(),
	line: lineSchema.nullable(),
	open: z.boolean()
});

export type BookmarkLine = z.infer<typeof lineSchema>;
export type Bookmark = z.infer<typeof bookmarkSchema>;

function storageKey(id: ReportId): string {
	return `diff-delver:bookmark:${id}`;
}

export function readBookmark(id: ReportId): Bookmark | undefined {
	try {
		const saved = sessionStorage.getItem(storageKey(id));
		if (saved === null) return undefined;
		const parsed = bookmarkSchema.safeParse(JSON.parse(saved));
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

export function saveBookmark(id: ReportId, place: Bookmark): void {
	try {
		sessionStorage.setItem(storageKey(id), JSON.stringify(place));
	} catch {
		// The page can still keep the bookmark when browser storage is unavailable.
	}
}

const placeLeftSchema = z.object({
	report: z.string(),
	/** Which page saved it: a page given back its own place was never left, so it is where it was. */
	page: z.string(),
	place: bookmarkSchema
});

/**
 * Where the reader was on a Delve's page when it was left, by the rule a
 * bookmark is made by, for the page that history or a reload brings back to
 * return to (SvelteKit's `snapshot`, kept with the history entry in the tab).
 */
export type PlaceLeft = z.infer<typeof placeLeftSchema>;

/** A reading place as SvelteKit gives it back, saved perhaps by another build: checked again. */
export function parsePlaceLeft(value: unknown): PlaceLeft | undefined {
	const parsed = placeLeftSchema.safeParse(value);
	return parsed.success ? parsed.data : undefined;
}

function lineMarker(line: BookmarkLine): string {
	return `[data-reading-line="${line.side}:${String(line.line)}"]`;
}

export function bookmarkedRow(part: HTMLElement, line: BookmarkLine): HTMLTableRowElement | null {
	return part.querySelector(lineMarker(line))?.closest('tr') ?? null;
}

/** Find the first readable row in view, without measuring every row of a long part. */
export function lineInView(part: HTMLElement, top: number, bottom: number): BookmarkLine | null {
	const row = rowInView(part, top, bottom);
	return row === null ? null : readingLine(row);
}

/** The first row in view that draws a line, without measuring every row of a long part. */
export function rowInView(
	part: HTMLElement,
	top: number,
	bottom: number
): HTMLTableRowElement | null {
	const rows = part.querySelector('table')?.rows;
	if (rows === undefined) return null;
	let first = 0;
	let end = rows.length;
	while (first < end) {
		const middle = Math.floor((first + end) / 2);
		if ((rows[middle]?.getBoundingClientRect().bottom ?? 0) <= top) first = middle + 1;
		else end = middle;
	}
	for (let i = first; i < rows.length; i += 1) {
		const row = rows[i];
		if (row === undefined || row.getBoundingClientRect().top >= bottom) break;
		if (readingLine(row) !== null) return row;
	}
	return null;
}

/** The line a row draws, the new side's first. */
export function readingLine(row: HTMLTableRowElement): BookmarkLine | null {
	return readingLines(row).find((line) => line.side === 'new') ?? readingLines(row)[0] ?? null;
}

/** Every line a row draws: one, or a line of each side when they are drawn side by side. */
export function readingLines(row: HTMLTableRowElement): readonly BookmarkLine[] {
	return [...row.querySelectorAll('[data-reading-line]')].flatMap((marker) => {
		const line = markedLine(marker);
		return line === null ? [] : [line];
	});
}

/** The line an element marks with `data-reading-line`, such as a line's number. */
export function markedLine(element: Element): BookmarkLine | null {
	const [side, line] = element.getAttribute('data-reading-line')?.split(':') ?? [];
	return (side === 'old' || side === 'new') && line !== undefined
		? { side, line: Number(line) }
		: null;
}

export interface BookmarkDestination {
	readonly part: PartState;
	readonly block: BlockState;
	readonly index: number;
	/** Where the line is drawn in its block, counting the block's rows in reading order. */
	readonly row: number;
	/** How much this place is the line's home (`RANK`): the greatest is gone to. */
	readonly priority: number;
}

/**
 * Where a line may be drawn, from the least its home to the most: hidden, or
 * folded with another place's hunk; folded within a part's own hunk; drawn
 * with a part's own changes as context; and the part's own change.
 */
export const RANK = { hidden: 1, foldedWithin: 2, context: 3, ownChange: 4 } as const;

/** Whether a line was found as a change of the part it was found in. */
export function isOwnChange(found: BookmarkDestination | undefined): boolean {
	return found?.priority === RANK.ownChange;
}

export function bookmarkDestination(
	part: PartState,
	target: BookmarkLine
): BookmarkDestination | undefined {
	if (part.lines.kind !== 'loaded') return undefined;
	for (const [index, block] of part.lines.blocks.entries()) {
		if (block.kind === 'hidden') {
			const span = block[target.side];
			if (target.line >= span.first && target.line <= span.last) {
				return { part, block, index, row: target.line - span.first, priority: RANK.hidden };
			}
			continue;
		}
		for (const [row, line] of block.lines.entries()) {
			if (line.kind === 'context') {
				if (line[target.side] === target.line) {
					const priority =
						block.kind === 'hunk' ? RANK.context : block.within ? RANK.foldedWithin : RANK.hidden;
					return { part, block, index, row, priority };
				}
			} else if (
				line.home.kind === 'here' &&
				(line.kind === 'added'
					? target.side === 'new' && line.new === target.line
					: target.side === 'old' && line.old === target.line)
			) {
				return { part, block, index, row, priority: RANK.ownChange };
			}
		}
	}
	return undefined;
}

/** The saved stretch still between the lines opened from the ends. */
export function bookmarkContext(
	block: Extract<BlockState, { kind: 'hidden' }>
): readonly OpenLine[] {
	return block.bookmark.filter(
		(line) =>
			line.new >= block.new.first + block.top.length &&
			line.new <= block.new.last - block.bottom.length
	);
}

export function* openedContext(block: Extract<BlockState, { kind: 'hidden' }>): Iterable<OpenLine> {
	yield* block.top;
	yield* bookmarkContext(block);
	yield* block.bottom;
}
