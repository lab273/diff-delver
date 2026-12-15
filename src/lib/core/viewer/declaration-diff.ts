/**
 * The headers of Declarations changed as drawn in its panel (DESIGN 8.7):
 * each row's header as code, never as lines of a file, so with no numbers.
 *
 * - A signature change or a rename is a small diff of its own: its old
 *   header as removed lines over its new one as added lines, lined up
 *   character for character, with the words changed marked as on a changed
 *   line (`changed-words.ts`).
 * - Any other row is its header alone, and a container one muted line.
 * - A header drawn alone runs over as many lines as it is written on, shortened past
 *   `MOST_HEADER_LINES` to its first lines and a line of `…`, and is moved to
 *   the left as far as all its lines can go (`flushLeft`): the panel indents
 *   a row by what holds it, not by where it is in its file.
 * - On a phone (`compact`), every row but a signature change or a rename,
 *   and every container, is one line, with its parameters shortened to
 *   `(…)`; a signature change or a rename is drawn whole, since what changed
 *   is the point.
 *
 * Each character drawn knows where in its header it came from, so it takes
 * its colour (`header-colours.ts`), and a name a line of the file uses is
 * found on the drawn line where it is written (`placedNames`). The
 * declaration's own name is marked on its lines, to go to its lines.
 */
import { characterCount } from '../character-count.tiny.ts';
import { oneLineFrom, shortParametersFrom, type ShownHeader } from '../code/declaration-words.ts';
import { parseLineText } from '../line-text.tiny.ts';
import type { Side } from '../side.tiny.ts';
import { lineWordChanges, type TextRange } from './changed-words.ts';

/** Past this many lines a standalone header shows its first `FIRST_HEADER_LINES` and a line of `…`. */
export const MOST_HEADER_LINES = 6;
export const FIRST_HEADER_LINES = 5;

/** Where a line of a header is written in its file: its line, and the column it starts at. */
export interface WrittenAt {
	readonly line: number;
	readonly column: number;
}

/** What drawing reads of a row. */
export interface DrawnRow<P> {
	readonly name: string;
	readonly header: string;
	readonly headerAt: readonly WrittenAt[];
	/** What its header's first line has before it in its file, as white space. */
	readonly headerLead: string;
	readonly side: Side;
	readonly state:
		| { readonly kind: 'added' | 'removed' | 'changed' | 'moved' }
		| { readonly kind: 'signature changed'; readonly old: string }
		| { readonly kind: 'renamed'; readonly from: string };
	readonly before: {
		readonly path: P;
		readonly header: string;
		readonly headerAt: readonly WrittenAt[];
		readonly headerLead: string;
	} | null;
}

/** What drawing reads of a container: its header, and its first line on each side. */
export interface DrawnContainer {
	readonly name: string;
	readonly header: string;
	readonly old: number | null;
	readonly new: number | null;
	readonly column: number;
	readonly lead: string;
}

/** A header a line is drawn from: its side, its file and where each of its lines is written. */
export interface HeaderSource<P> {
	readonly side: Side;
	readonly path: P;
	readonly header: string;
	readonly headerAt: readonly WrittenAt[];
	readonly headerLead: string;
}

/** How a line is drawn: as an added or a removed header of a small diff, plainly, or muted. */
export type DrawnKind = 'added' | 'removed' | 'plain' | 'context';

/** One line of a row's header. */
export interface DrawnLine<P> {
	readonly kind: DrawnKind;
	/** Its text, each character where it came from in its header. */
	readonly shown: ShownHeader;
	/** Which of the row's headers it is of: the old one of a signature change or a rename, or its own. */
	readonly header: 'old' | 'own';
	/** The words a signature change or a rename changed, in `shown`. */
	readonly changed: readonly TextRange[];
	/** The declaration's own name, in `shown`, which goes to its lines. */
	readonly own: TextRange | undefined;
	/**
	 * The header it is drawn from, to find the names it uses; none for a line
	 * of `…`, or a container not on its row's side. A container's knows
	 * where only its first line is written.
	 */
	readonly source: HeaderSource<P> | undefined;
}

/**
 * Text put in front of a line, from nowhere in the header: the white space
 * its file has there, tabs and all, so it lines up with the lines after it,
 * which keep their own.
 */
function indented(shown: ShownHeader, lead: string): ShownHeader {
	return { text: lead + shown.text, from: [...Array.from(lead, () => -1), ...shown.from] };
}

/** Each line of a header: where it starts in the header, and its text. */
function linesOf(header: string): readonly { readonly start: number; readonly text: string }[] {
	const lines: { start: number; text: string }[] = [];
	let start = 0;
	for (const text of header.split('\n')) {
		lines.push({ start, text });
		start += text.length + 1;
	}
	return lines;
}

/** Where a name is written as a word of its own in a header, its first such place. */
export function nameIn(header: string, name: string): number | undefined {
	if (name === '') return undefined;
	const word = /[\p{L}\p{N}_$]/u;
	for (let at = header.indexOf(name); at >= 0; at = header.indexOf(name, at + 1)) {
		const before = header.charAt(at - 1);
		const after = header.charAt(at + name.length);
		if ((before === '' || !word.test(before)) && (after === '' || !word.test(after))) return at;
	}
	return undefined;
}

/** The ranges of a header, by where in it they are, as they fall on what is shown of it. */
function shownRanges(shown: ShownHeader, ranges: readonly TextRange[]): readonly TextRange[] {
	const marked = new Set<number>();
	for (const range of ranges) {
		for (let at: number = range.start; at < range.start + range.length; at += 1) marked.add(at);
	}
	const out: TextRange[] = [];
	for (let at = 0; at < shown.text.length; at += 1) {
		const from = shown.from[at] ?? -1;
		if (from < 0 || !marked.has(from)) continue;
		const last = out.at(-1);
		if (last !== undefined && last.start + last.length === at) {
			out[out.length - 1] = { start: last.start, length: characterCount(last.length + 1) };
		} else out.push({ start: characterCount(at), length: characterCount(1) });
	}
	return out;
}

/** The words two headers changed, by where in each they are: none where they share too little. */
function headerWords(
	old: string,
	now: string
): { readonly removed: readonly TextRange[]; readonly added: readonly TextRange[] } {
	// A header's lines are compared as one line, each line's end as a space.
	const before = parseLineText(old.replaceAll('\n', ' '));
	const after = parseLineText(now.replaceAll('\n', ' '));
	const words =
		before.ok && after.ok ? lineWordChanges(before.value, after.value, true) : undefined;
	return words ?? { removed: [], added: [] };
}

/** How a header's lines are drawn: their kind and the words to mark. */
interface HeaderDrawing<P> {
	readonly kind: DrawnKind;
	readonly header: 'old' | 'own';
	readonly source: HeaderSource<P>;
	readonly changed: readonly TextRange[];
	/** The declaration's own name on it, where it is in the header. */
	readonly name: string;
}

/** Never shorten either side of a pair. The only edit may be in its last line. */
function wholeLines<P>(
	drawing: HeaderDrawing<P>,
	mode: 'summary' | 'comparison' = 'summary'
): readonly DrawnLine<P>[] {
	const { source, kind } = drawing;
	const lines = linesOf(source.header);
	const own = nameIn(source.header, drawing.name);
	const ownRange: readonly TextRange[] =
		own === undefined
			? []
			: [{ start: characterCount(own), length: characterCount(drawing.name.length) }];
	const shortened = mode === 'summary' && lines.length > MOST_HEADER_LINES;
	const drawn: DrawnLine<P>[] = (shortened ? lines.slice(0, FIRST_HEADER_LINES) : lines).map(
		(line, i) => {
			const shown = indented(
				{ text: line.text, from: Array.from(line.text, (_, at) => line.start + at) },
				i === 0 ? source.headerLead : ''
			);
			return {
				kind,
				shown,
				header: drawing.header,
				changed: shownRanges(shown, drawing.changed),
				own: shownRanges(shown, ownRange)[0],
				source
			};
		}
	);
	if (shortened) {
		const last = drawn.at(-1);
		drawn.push({
			kind,
			shown: indented({ text: '…', from: [-1] }, last === undefined ? '' : leadOf(last.shown.text)),
			header: drawing.header,
			changed: [],
			own: undefined,
			source: undefined
		});
	}
	return drawn;
}

/** The white space a line starts with. */
function leadOf(text: string): string {
	return text.slice(0, text.length - text.trimStart().length);
}

/** A header on one line, its parameters shortened to `(…)`. */
function oneLine<P>(drawing: HeaderDrawing<P>): DrawnLine<P> {
	const { source, kind } = drawing;
	const shown = indented(shortParametersFrom(source.header, drawing.name), source.headerLead);
	const own = nameIn(source.header, drawing.name);
	return {
		kind,
		shown,
		header: drawing.header,
		changed: [],
		own:
			own === undefined
				? undefined
				: shownRanges(shown, [
						{ start: characterCount(own), length: characterCount(drawing.name.length) }
					])[0],
		source
	};
}

/** A row's lines, its own file's path `path`; on a phone with `compact`. */
export function drawRow<P>(row: DrawnRow<P>, path: P, compact: boolean): readonly DrawnLine<P>[] {
	const own: HeaderSource<P> = {
		side: row.side,
		path,
		header: row.header,
		headerAt: row.headerAt,
		headerLead: row.headerLead
	};
	const lines = ((): readonly DrawnLine<P>[] => {
		const { state, before } = row;
		switch (state.kind) {
			case 'added':
			case 'removed': {
				const drawing: HeaderDrawing<P> = {
					kind: state.kind,
					header: 'own',
					source: own,
					changed: [],
					name: row.name
				};
				return compact ? [oneLine(drawing)] : wholeLines(drawing);
			}
			case 'changed':
			case 'moved': {
				const drawing: HeaderDrawing<P> = {
					kind: 'plain',
					header: 'own',
					source: own,
					changed: [],
					name: row.name
				};
				return compact ? [oneLine(drawing)] : wholeLines(drawing);
			}
			case 'signature changed':
			case 'renamed': {
				const oldHeader = state.kind === 'signature changed' ? state.old : before?.header;
				const oldName = state.kind === 'renamed' ? state.from : row.name;
				if (oldHeader === undefined || before === null) {
					return wholeLines({
						kind: 'added',
						header: 'own',
						source: own,
						changed: [],
						name: row.name
					});
				}
				const words = headerWords(oldHeader, row.header);
				return [
					...wholeLines(
						{
							kind: 'removed',
							header: 'old',
							source: {
								side: 'old',
								path: before.path,
								header: oldHeader,
								headerAt: before.headerAt,
								headerLead: before.headerLead
							},
							changed: words.removed,
							name: oldName
						},
						'comparison'
					),
					...wholeLines(
						{
							kind: 'added',
							header: 'own',
							source: own,
							changed: words.added,
							name: row.name
						},
						'comparison'
					)
				];
			}
		}
	})();
	return flushLeft(lines);
}

/**
 * A row's lines moved to the left as far as they all can, white space taken
 * from the front of every line alike, so they keep their places against
 * each other, and the old header of a signature change or a rename still
 * lines up with the new.
 */
function flushLeft<P>(lines: readonly DrawnLine<P>[]): readonly DrawnLine<P>[] {
	const cut = Math.min(
		...lines.map((line) =>
			line.shown.text.trim() === '' ? Number.POSITIVE_INFINITY : leadOf(line.shown.text).length
		)
	);
	if (!Number.isFinite(cut) || cut === 0) return lines;
	const shift = (range: TextRange): TextRange | undefined => {
		const start = Math.max(0, range.start - cut);
		const end = range.start + range.length - cut;
		return end <= start
			? undefined
			: { start: characterCount(start), length: characterCount(end - start) };
	};
	return lines.map((line) => ({
		...line,
		shown: { text: line.shown.text.slice(cut), from: line.shown.from.slice(cut) },
		changed: line.changed.flatMap((range) => shift(range) ?? []),
		own: line.own === undefined ? undefined : shift(line.own)
	}));
}

/**
 * A container's line, muted, above what it holds; one line, its parameters
 * shortened on a phone, flush left. Drawn from its header on the side of the row it
 * holds, `side`, in `path`, where only its first line's place is known: the
 * names on that line are found, and its own name, which goes to its lines.
 */
export function drawContainer<P>(
	container: DrawnContainer,
	compact: boolean,
	side: Side,
	path: P
): DrawnLine<P> {
	const one = compact
		? shortParametersFrom(container.header, container.name)
		: oneLineFrom(container.header);
	const shown = one;
	const line = side === 'old' ? container.old : container.new;
	const own = nameIn(container.header, container.name);
	return {
		kind: 'context',
		shown,
		header: 'own',
		changed: [],
		own:
			own === undefined
				? undefined
				: shownRanges(shown, [
						{ start: characterCount(own), length: characterCount(container.name.length) }
					])[0],
		source:
			line === null
				? undefined
				: {
						side,
						path,
						header: container.header,
						headerAt: [{ line, column: container.column }],
						headerLead: container.lead
					}
	};
}

/** A name a line of the file uses, where it is written. */
export interface FileName<N extends string = string> {
	readonly name: N;
	readonly column: number;
}

/** A name found on a drawn line: where it is drawn, and where it is written in its file. */
export interface PlacedName<N extends string = string> {
	readonly name: N;
	/** Where it starts in what is drawn. */
	readonly start: number;
	readonly line: number;
	readonly column: number;
}

/** The lines of its file a drawn line shows parts of, in order. */
export function fileLinesOf<P>(line: DrawnLine<P>): readonly number[] {
	const { source } = line;
	if (source === undefined) return [];
	const starts = linesOf(source.header).map((each) => each.start);
	const found = new Set<number>();
	for (const from of line.shown.from) {
		if (from < 0) continue;
		let index = 0;
		while (index + 1 < starts.length && (starts[index + 1] ?? 0) <= from) index += 1;
		const written = source.headerAt[index];
		if (written !== undefined) found.add(written.line);
	}
	return [...found];
}

/**
 * The names a drawn line shows, from those its file's lines use
 * (`namesOn`): each found in its header where it is written, and kept only
 * where its whole text is drawn, together, so a name past the header's end on
 * the same line of the file, or one a comment taken out moved, is left out.
 */
export function placedNames<P, N extends string>(
	line: DrawnLine<P>,
	namesOn: (fileLine: number) => readonly FileName<N>[] | undefined
): readonly PlacedName<N>[] {
	const { source } = line;
	if (source === undefined) return [];
	const lines = linesOf(source.header);
	const shownAt = new Map<number, number>();
	line.shown.from.forEach((from, at) => {
		if (from >= 0) shownAt.set(from, at);
	});
	const placed: PlacedName<N>[] = [];
	lines.forEach((each, i) => {
		const written = source.headerAt[i];
		if (written === undefined) return;
		for (const on of namesOn(written.line) ?? []) {
			const within = on.column - written.column;
			if (within < 0 || within + on.name.length > each.text.length) continue;
			if (each.text.slice(within, within + on.name.length) !== on.name) continue;
			const from = each.start + within;
			const start = shownAt.get(from);
			if (start === undefined) continue;
			let together = true;
			for (let k = 1; k < on.name.length; k += 1) {
				if (line.shown.from[start + k] !== from + k) together = false;
			}
			if (together) placed.push({ name: on.name, start, line: written.line, column: on.column });
		}
	});
	return placed.sort((a, b) => a.start - b.start);
}
