/**
 * A declaration's header coloured as the same code is in its file (DESIGN
 * 8.3, 8.7), for Declarations changed and the peek at a definition.
 *
 * A header is its file's text with comments taken out, its lines' ends
 * trimmed and its blank lines dropped (`tags-of.ts`), so it is laid over its
 * lines in the file, from the first, each run of it that is not white space
 * found where it next is, past only white space and comments, and takes the
 * colours of the characters it lies over. Where a piece cannot be found so,
 * as the declarator after another's in `int a = 1, b = 2`, the rest of the
 * header is plain: never coloured as other code.
 *
 * Shown, a header is put on one line, or shortened to `(…)` on a phone
 * (`declaration-words.ts`), each character of what is shown knowing where in
 * the header it came from, so each takes its own colour; and the words a
 * signature change changed are marked over the colours, as on a changed line.
 */
import { characterCount } from '../character-count.tiny.ts';
import type { ColourRun, TokenKind } from '../highlight/colour-run.ts';
import type { TextRange } from '../viewer/changed-words.ts';
import type { ShownHeader } from './declaration-words.ts';
import type { RepoPath } from '../repo-path.tiny.ts';

/** A line of the file a header is in, with its runs of colour. */
export interface ColouredLine {
	readonly text: string;
	readonly runs: readonly ColourRun[];
}

/** A piece of a header as shown: text of one colour, or none, and whether it is a word the change changed. */
export interface HeaderPiece {
	readonly text: string;
	readonly kind: TokenKind | undefined;
	readonly changed: boolean;
}

/** Each character's kind in `text`, from runs over it. */
function kindsOf(length: number, runs: readonly ColourRun[]): (TokenKind | undefined)[] {
	const kinds: (TokenKind | undefined)[] = Array.from({ length }, () => undefined);
	for (const run of runs) {
		const end = Math.min(length, run.start + run.length);
		for (let at: number = run.start; at < end; at += 1) kinds[at] = run.kind;
	}
	return kinds;
}

/** Runs of the same kind, from each character's. */
function runsOf(kinds: readonly (TokenKind | undefined)[]): readonly ColourRun[] {
	const runs: ColourRun[] = [];
	let at = 0;
	while (at < kinds.length) {
		const kind = kinds[at];
		let end = at + 1;
		while (end < kinds.length && kinds[end] === kind) end += 1;
		if (kind !== undefined) {
			runs.push({ start: characterCount(at), length: characterCount(end - at), kind });
		}
		at = end;
	}
	return runs;
}

/**
 * The runs of colour of `header`, laid over `lines`, its lines in its file
 * from its first: empty when none of it could be placed.
 */
export function headerColours(
	header: string,
	lines: readonly ColouredLine[]
): readonly ColourRun[] {
	let text = '';
	const kinds: (TokenKind | undefined)[] = [];
	for (const line of lines) {
		if (text !== '') {
			text += '\n';
			kinds.push(undefined);
		}
		text += line.text;
		kinds.push(...kindsOf(line.text.length, line.runs));
	}
	/** Whether everything from `from` up to `to` may be passed over: white space, or a comment. */
	const passable = (from: number, to: number): boolean => {
		for (let at = from; at < to; at += 1) {
			if (kinds[at] !== 'comment' && !/\s/u.test(text.charAt(at))) return false;
		}
		return true;
	};
	/**
	 * Where `word` next is from `at`, past only what may be passed over, and
	 * not in a comment, since a header holds none; -1 where it is not.
	 */
	const next = (word: string, at: number): number => {
		for (let found = text.indexOf(word, at); found >= 0; found = text.indexOf(word, found + 1)) {
			if (!passable(at, found)) return -1;
			if (!kinds.slice(found, found + word.length).includes('comment')) return found;
		}
		return -1;
	};
	const shown: (TokenKind | undefined)[] = Array.from({ length: header.length }, () => undefined);
	let at = 0;
	for (const piece of header.matchAll(/\S+/gu)) {
		const word = piece[0];
		const found = next(word, at);
		if (found >= 0) {
			for (let i = 0; i < word.length; i += 1) shown[piece.index + i] = kinds[found + i];
			at = found + word.length;
			continue;
		}
		// A comment inside it was taken out: its characters one by one.
		for (let i = 0; i < word.length; i += 1) {
			const one = next(word.charAt(i), at);
			if (one < 0) return runsOf(shown);
			shown[piece.index + i] = kinds[one];
			at = one + 1;
		}
	}
	return runsOf(shown);
}

/** Look up a character in the ordered, disjoint runs from runsOf. Drawing a
 * late line must not build a colour array for every line before it. */
function colourAt(runs: readonly ColourRun[], at: number): TokenKind | undefined {
	let low = 0;
	let high = runs.length;
	while (low < high) {
		const middle = Math.floor((low + high) / 2);
		const run = runs[middle];
		if (run === undefined) return undefined;
		if (at < run.start) high = middle;
		else if (at >= run.start + run.length) low = middle + 1;
		else return run.kind;
	}
	return undefined;
}

/**
 * The pieces `shown` is drawn in: its characters' colours, from `runs` over
 * the header it was made from, and the words `changed` marks in it.
 */
export function headerPieces(
	shown: ShownHeader,
	runs: readonly ColourRun[] | undefined,
	changed: readonly TextRange[] = []
): readonly HeaderPiece[] {
	const marked = Array.from({ length: shown.text.length }, () => false);
	for (const range of changed) {
		const end = Math.min(shown.text.length, range.start + range.length);
		for (let at: number = range.start; at < end; at += 1) marked[at] = true;
	}
	const pieces: HeaderPiece[] = [];
	for (let at = 0; at < shown.text.length; at += 1) {
		const from = shown.from[at] ?? -1;
		const kind = from < 0 || runs === undefined ? undefined : colourAt(runs, from);
		const mark = marked[at] === true;
		const last = pieces.at(-1);
		if (last !== undefined && last.kind === kind && last.changed === mark) {
			pieces[pieces.length - 1] = { ...last, text: last.text + shown.text.charAt(at) };
		} else {
			pieces.push({ text: shown.text.charAt(at), kind, changed: mark });
		}
	}
	return pieces;
}

/**
 * Pieces cut where the text they make reaches `start` and `end`: those
 * before, those within and those after, as a name in a header is drawn as a
 * link of its own.
 */
export function piecesAround(
	pieces: readonly HeaderPiece[],
	start: number,
	end: number
): {
	readonly before: readonly HeaderPiece[];
	readonly within: readonly HeaderPiece[];
	readonly after: readonly HeaderPiece[];
} {
	const before: HeaderPiece[] = [];
	const within: HeaderPiece[] = [];
	const after: HeaderPiece[] = [];
	let at = 0;
	for (const piece of pieces) {
		const from = at;
		const to = at + piece.text.length;
		at = to;
		const cut = (a: number, b: number): HeaderPiece | undefined =>
			b > a ? { ...piece, text: piece.text.slice(a - from, b - from) } : undefined;
		const first = cut(from, Math.min(to, start));
		const middle = cut(Math.max(from, start), Math.min(to, end));
		const last = cut(Math.max(from, end), to);
		if (first !== undefined) before.push(first);
		if (middle !== undefined) within.push(middle);
		if (last !== undefined) after.push(last);
	}
	return { before, within, after };
}

/** The colours of the headers of a file's rows (`readDeclarationColours`). */
export interface FileHeaderColours<P = RepoPath> {
	readonly path: P;
	readonly rows: readonly RowHeaderColours[];
}

/** A row's headers' colours, by its place among its file's rows: empty where plain. */
export interface RowHeaderColours {
	readonly number: number;
	readonly header: readonly ColourRun[];
	/** The old header's, for a signature change. */
	readonly old: readonly ColourRun[];
	/** Those of what holds it, outermost first. */
	readonly containers: readonly (readonly ColourRun[])[];
}
