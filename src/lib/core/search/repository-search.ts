/**
 * Searching the whole repository from the search box (DESIGN 8.3), pure: the
 * limits, reading what `git grep -F -I -n -z` writes about a tree in the store,
 * a long line shortened around its match, the lines found grouped by file, and
 * what the search box says of them.
 *
 * git searches as the diff's own search does (`find-text.ts`): plain text,
 * with only A to Z folded when case does not matter, since it runs with
 * C-locale settings. The lines it gives are decoded as a file's lines are
 * (`file-text.ts`), so bytes that are not UTF-8 are kept, and its paths
 * are read from their exact bytes (`path-bytes.ts`).
 */
import { linesOf } from '../file-text.ts';
import { parseLineNumber, type LineNumber } from '../line-number.tiny.ts';
import { parseLineText, type LineText } from '../line-text.tiny.ts';
import { repoPathFromBytes } from '../path-bytes.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import { err, ok, type Result } from '../result.ts';
import type { Side } from '../side.tiny.ts';
import { countOf } from '../viewer/words.ts';
import { findIn, searchedQuery, type TextMatch } from './find-text.ts';
import type { SearchText } from './search-text.tiny.ts';

/** The most matching lines a search of the repository gives; past it, git is stopped. */
export const MOST_MATCHING_LINES = 500;

/** How long a search of the repository may take before git is stopped, with what it found by then. */
export const SEARCH_TIME_LIMIT_SECONDS = 5;

/**
 * The most of git's output read for one search, so a few very long lines,
 * as in a minified file, cannot fill the daemon's memory before the count of
 * lines is reached; past it, git is stopped as at the count.
 */
export const MOST_OUTPUT_BYTES = 8 * 1024 * 1024;

/** How many characters of a matching line are shown, around its first match, when it is longer. */
export const SHOWN_LINE_CHARACTERS = 200;

/** A line git found: its file, its number and its text. */
export interface GrepLine {
	readonly path: RepoPath;
	readonly number: LineNumber;
	readonly text: LineText;
}

const NUL = 0;
const NEWLINE = 10;

/**
 * Counts the whole records of `git grep -n -z` output as it comes, a piece at
 * a time: each is a path and a NUL, a line number and a NUL, then the line up
 * to a newline. A path may hold a newline and a line a NUL, so the fields are
 * followed in turn rather than newlines counted.
 */
export class GrepRecordCount {
	/** The field being read: the path, the number, or the line. */
	#field: 0 | 1 | 2 = 0;
	#count = 0;
	#bytes = 0;

	/** Whole records so far. */
	get count(): number {
		return this.#count;
	}

	/** Bytes so far. */
	get bytes(): number {
		return this.#bytes;
	}

	take(chunk: Uint8Array): void {
		this.#bytes += chunk.byteLength;
		for (const byte of chunk) {
			if (this.#field < 2) {
				if (byte === NUL) this.#field = this.#field === 0 ? 1 : 2;
			} else if (byte === NEWLINE) {
				this.#field = 0;
				this.#count += 1;
			}
		}
	}
}

/** git's output could not be read as `git grep -n -z` writes it. */
export interface GrepOutputUnreadable {
	readonly kind: 'GrepOutputUnreadable';
	/** What was wrong, for a bug report. */
	readonly detail: string;
}

/** Decodes a line as a file's lines are decoded (`file-text.ts`). */
function lineTextOf(bytes: Uint8Array): LineText {
	const [line] = linesOf(bytes);
	if (line !== undefined) return line;
	const empty = parseLineText('');
	if (!empty.ok) throw new Error('The empty line is not a line');
	return empty.value;
}

/**
 * The lines in the output of `git grep -n -z -e <text> <tree>` run on one
 * tree, each record `<tree>:<path>` NUL `<number>` NUL `<line>` newline. A
 * record cut short, as when git was stopped, is left out.
 */
export function readGrepOutput(
	output: Uint8Array,
	tree: string
): Result<readonly GrepLine[], GrepOutputUnreadable> {
	const prefix = new TextEncoder().encode(`${tree}:`);
	const lines: GrepLine[] = [];
	const unreadable = (detail: string): Result<never, GrepOutputUnreadable> =>
		err({ kind: 'GrepOutputUnreadable', detail });
	let at = 0;
	while (at < output.length) {
		const pathEnd = output.indexOf(NUL, at);
		if (pathEnd === -1) break;
		const numberEnd = output.indexOf(NUL, pathEnd + 1);
		if (numberEnd === -1) break;
		const lineEnd = output.indexOf(NEWLINE, numberEnd + 1);
		if (lineEnd === -1) break;
		const name = output.subarray(at, pathEnd);
		if (name.length < prefix.length || prefix.some((byte, i) => name[i] !== byte)) {
			return unreadable(`a line's file is not of the tree ${tree}`);
		}
		const path = repoPathFromBytes(name.subarray(prefix.length));
		if (!path.ok) return unreadable(`a file's path is not a path (${path.error.reason})`);
		const digits = new TextDecoder().decode(output.subarray(pathEnd + 1, numberEnd));
		const number = parseLineNumber(/^[0-9]+$/.test(digits) ? Number(digits) : Number.NaN);
		if (!number.ok) return unreadable(`a line number is "${digits}"`);
		lines.push({
			path: path.value,
			number: number.value,
			text: lineTextOf(output.subarray(numberEnd + 1, lineEnd))
		});
		at = lineEnd + 1;
	}
	return ok(lines);
}

/** A matching line as it is shown: shortened around its first match when long, with its matches. */
export interface ShownMatchLine {
	readonly text: LineText;
	/** Whether the line goes on before what is shown. */
	readonly cutBefore: boolean;
	/** Whether the line goes on after what is shown. */
	readonly cutAfter: boolean;
	/** Where the text searched for is in what is shown, in order. */
	readonly marks: readonly TextMatch[];
}

function isHighSurrogate(code: number): boolean {
	return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
	return code >= 0xdc00 && code <= 0xdfff;
}

/**
 * A line as a search of the repository shows it: whole when it is at most
 * `SHOWN_LINE_CHARACTERS` long, and otherwise that many characters around
 * its first match, the match in the middle (or from its start, when the
 * match is longer), never splitting a character written as two UTF-16 code
 * units; with every match in what is shown, cut to it.
 */
export function shownMatchLine(
	text: LineText,
	query: SearchText,
	matchCase: boolean
): ShownMatchLine {
	return shownLineAround(text, findIn(text, searchedQuery(query, matchCase), matchCase));
}

/**
 * A line shortened as `shownMatchLine` does, around the first of `matches`,
 * which are where something was found in it, in order: as finding
 * references marks where a name is used.
 */
export function shownLineAround(text: LineText, matches: readonly TextMatch[]): ShownMatchLine {
	if (text.length <= SHOWN_LINE_CHARACTERS) {
		return { text, cutBefore: false, cutAfter: false, marks: matches };
	}
	const first = matches[0] ?? { start: 0, length: 0 };
	const around =
		first.length >= SHOWN_LINE_CHARACTERS
			? first.start
			: first.start - Math.floor((SHOWN_LINE_CHARACTERS - first.length) / 2);
	let start = Math.max(0, Math.min(around, text.length - SHOWN_LINE_CHARACTERS));
	let end = start + SHOWN_LINE_CHARACTERS;
	if (
		start > 0 &&
		isLowSurrogate(text.charCodeAt(start)) &&
		isHighSurrogate(text.charCodeAt(start - 1))
	) {
		// The second half of a pair; an odd byte of a line that is not UTF-8 stands alone.
		start += 1;
	}
	if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
	const shown = parseLineText(text.slice(start, end));
	if (!shown.ok) throw new Error('Part of a line holds a newline');
	const marks: TextMatch[] = [];
	for (const match of matches) {
		const from = Math.max(match.start, start);
		const to = Math.min(match.start + match.length, end);
		if (from < to) marks.push({ start: from - start, length: to - from });
	}
	return { text: shown.value, cutBefore: start > 0, cutAfter: end < text.length, marks };
}

/** A file with lines that match, and the side of the snapshot it is read from. */
export interface MatchingFile<L> {
	readonly path: RepoPath;
	/** `new` for the files of the version shown; `old` for a file the diff deletes. */
	readonly side: Side;
	readonly lines: readonly L[];
}

/**
 * Lines found, grouped by file: each file once, in the order its first line
 * came, and its lines in the order they came, which is git's.
 */
export function byFile<L extends { readonly path: RepoPath; readonly side: Side }>(
	lines: readonly L[]
): readonly MatchingFile<L>[] {
	const files: { path: RepoPath; side: Side; lines: L[] }[] = [];
	const index = new Map<string, number>();
	for (const line of lines) {
		const key = `${line.side}\u0000${line.path}`;
		const at = index.get(key);
		const file = at === undefined ? undefined : files[at];
		if (file === undefined) {
			index.set(key, files.length);
			files.push({ path: line.path, side: line.side, lines: [line] });
		} else {
			file.lines.push(line);
		}
	}
	return files;
}

/**
 * Why a search of the repository stopped before git finished: it found
 * `MOST_MATCHING_LINES` lines (or as much as `MOST_OUTPUT_BYTES` of them),
 * or it ran for `SEARCH_TIME_LIMIT_SECONDS`.
 */
export type SearchStopped = 'lines' | 'time';

/** What the search box says of a search of the repository: what it found, and where it stopped. */
export function describeRepositorySearch(found: {
	readonly lines: number;
	readonly files: number;
	readonly stopped: SearchStopped | undefined;
}): string {
	const inFiles = countOf(found.files, 'file', 'files');
	switch (found.stopped) {
		case undefined:
			return found.lines === 0
				? 'No matches in the repository.'
				: `${countOf(found.lines, 'matching line', 'matching lines')} in ${inFiles}.`;
		case 'lines':
			return `Showing the first ${countOf(found.lines, 'matching line', 'matching lines')}, in ${inFiles}. Search for something longer to see fewer.`;
		case 'time':
			return found.lines === 0
				? `Stopped after ${String(SEARCH_TIME_LIMIT_SECONDS)} seconds with no matches found yet. Search for something longer, or try again.`
				: `Stopped after ${String(SEARCH_TIME_LIMIT_SECONDS)} seconds: showing the ${countOf(found.lines, 'matching line', 'matching lines')} found by then, in ${inFiles}.`;
	}
}

/** U+DC80 to U+DCFF: a byte of a path that is not UTF-8 (`path-codec.ts`). */
function isOddByte(code: number): boolean {
	return code >= 0xdc80 && code <= 0xdcff;
}

/**
 * A pathspec for one file, for `git grep` or `git diff-tree` on a tree: `:(glob)` with the
 * glob's own characters escaped, so it names that path, and each byte that
 * is not UTF-8, which an argument cannot carry, as `?`, which matches any one
 * byte. It may then match other files of names spelt with other bytes there,
 * so what git finds is held to the paths wanted after.
 */
export function grepPathspec(path: RepoPath): string {
	let spec = ':(glob)';
	for (const character of path) {
		const code = character.charCodeAt(0);
		if (character.length === 1 && isOddByte(code)) spec += '?';
		else if ('*?[]\\'.includes(character)) spec += `\\${character}`;
		else spec += character;
	}
	return spec;
}

/**
 * The most characters of pathspecs given to one `git grep`, well under
 * Linux's limit on a command line (and on one argument) whatever the bytes
 * of each character, so a diff that deletes a large folder is searched a
 * batch at a time instead of failing.
 */
export const MOST_PATHSPEC_CHARACTERS = 32 * 1024;

/**
 * Files split into batches whose pathspecs (`grepPathspec`) come to at most
 * `MOST_PATHSPEC_CHARACTERS`, in their order; a file whose pathspec alone is
 * longer is a batch of its own.
 */
export function pathspecBatches(paths: readonly RepoPath[]): RepoPath[][] {
	const batches: RepoPath[][] = [];
	let batch: RepoPath[] = [];
	let length = 0;
	for (const path of paths) {
		const size = grepPathspec(path).length;
		if (batch.length > 0 && length + size > MOST_PATHSPEC_CHARACTERS) {
			batches.push(batch);
			batch = [];
			length = 0;
		}
		batch.push(path);
		length += size;
	}
	if (batch.length > 0) batches.push(batch);
	return batches;
}
