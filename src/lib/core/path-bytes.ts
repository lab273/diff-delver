/**
 * Paths whose bytes are not valid UTF-8 (DESIGN 7.1).
 *
 * git stores a path as bytes, and nearly every path is UTF-8. One that is not
 * must still be one file with one exact identity, so it is decoded losslessly:
 * each byte that is not part of a valid UTF-8 sequence becomes the code point
 * U+DC00 plus the byte, from U+DC80 to U+DCFF. Those are lone surrogates, which
 * valid UTF-8 can never produce, so:
 *
 * - a valid UTF-8 path decodes to exactly its usual string;
 * - distinct byte strings give distinct paths;
 * - `repoPathBytes` gives the exact bytes back, to read the file from a tree.
 *
 * The escaped form (`escaped-path.tiny.ts`) is a path with no backslash and no
 * odd bytes as it is; any other with each odd byte as `\xHH` and each backslash
 * doubled, so that no two paths look the same. A person is shown it with each
 * character that cannot be seen written as an escape too (`shown-path.tiny.ts`),
 * and an agent as a JSON string with those characters as `\uHHHH`
 * (`agentPath`). `resolveEscapedPath` reads the escaped form back, the shown
 * form too. A path an agent sends may be any of those or the JSON string, with
 * or without its quotes, which can read as different paths: `agentPathReadings`
 * gives each reading and `choosePathReading` the one path meant, or why there is
 * none, and every tool that takes a path goes through both.
 *
 * A file's lines are decoded by the same rule (`linesOf` in `file-text.ts`), so
 * a line that is not UTF-8 keeps its bytes, and such a byte is written `\xHH`
 * wherever code is shown (`escapeCharacter` in `hidden-characters.ts`). Stored
 * quotes of code are JSON, which keeps a lone surrogate as an escape; a TEXT
 * column of node:sqlite would not.
 */
import { readCharacterEscape } from './hidden-characters.ts';
import { decodePathBytes, encodePathText, ESCAPE_BASE, hasOddBytes } from './path-codec.ts';
import { parseRepoPath, type InvalidRepoPath, type RepoPath } from './repo-path.tiny.ts';
import { err, ok, type Result } from './result.ts';
import { escapedRepoPath, type EscapedPath } from './escaped-path.tiny.ts';

export { escapedRepoPath, type EscapedPath };
export { decodePathBytes, encodePathText, hasOddBytes };

/** A path from git's bytes, exact whatever the bytes are. */
export function repoPathFromBytes(bytes: Uint8Array): Result<RepoPath, InvalidRepoPath> {
	return parseRepoPath(decodePathBytes(bytes));
}

/** The path's bytes exactly as git stores them, to read the file from a tree. */
export function repoPathBytes(path: RepoPath): Uint8Array {
	return encodePathText(path);
}

/**
 * The path an escaped form stands for (`escapedRepoPath`), or undefined when it
 * stands for no valid path.
 *
 * - Text with no backslash is a plain path.
 * - Text whose every backslash starts `\\`, `\xHH` (HH from 80 to FF, either
 *   case) or the escape of a character that cannot be seen, as a person is
 *   shown it (`\u200B`, `\x07`, `\r`, `\u{E0001}`: `readCharacterEscape`), is
 *   an escaped or shown form, and is read back. Odd bytes that turn out to
 *   spell valid UTF-8 are read as that text, which is the path those bytes are.
 *   A path whose characters cannot be seen, sent as they are, has no backslash
 *   to read, so it is the path itself.
 * - Any other text with a backslash, such as `src\app.ts`, is the escaped form of
 *   no path, so it is taken as the literal path, as a person would mean it.
 */
export function resolveEscapedPath(text: string): RepoPath | undefined {
	const read = readEscapes(text);
	const path = parseRepoPath(read === undefined ? text : decodePathBytes(encodePathText(read)));
	return path.ok ? path.value : undefined;
}

/** The text with its escapes read, or undefined when a backslash starts no escape. */
function readEscapes(text: string): string | undefined {
	let out = '';
	for (let i = 0; i < text.length; i += 1) {
		const c = text[i] ?? '';
		if (c !== '\\') {
			out += c;
			continue;
		}
		const next = text[i + 1];
		const hex = text.slice(i + 2, i + 4);
		const hidden = readCharacterEscape(text.slice(i, i + 11));
		if (next === '\\') {
			out += '\\';
			i += 1;
		} else if (next === 'x' && /^[89A-Fa-f][0-9A-Fa-f]$/.test(hex)) {
			out += String.fromCharCode(ESCAPE_BASE + Number.parseInt(hex, 16));
			i += 3;
		} else if (hidden !== undefined) {
			out += hidden.character;
			i += hidden.length - 1;
		} else {
			return undefined;
		}
	}
	return out;
}

/**
 * Every path a path an agent sent may stand for, each once, the first being
 * what `resolveEscapedPath` reads. An agent is shown a path with a backslash
 * or a quote only as a JSON string (`agentPath`), so it may send that string
 * quoted, what the string holds, or the text between its quotes without them;
 * the last two can name different paths, as `a\\\\b` names `a\\b` read as
 * the escaped form and `a\b` read as the text of a JSON string. So:
 *
 * - the text as an escaped or shown form, or as a plain path;
 * - text in quotes, read as a JSON string, then as an escaped form;
 * - text with a backslash, read as what a JSON string with those characters
 *   between its quotes holds, then as an escaped form.
 *
 * Text with no backslash and no quote has one reading, itself.
 */
export function agentPathReadings(text: string): readonly RepoPath[] {
	const first = resolveEscapedPath(text);
	if (!mayReadManyWays(text)) return first === undefined ? [] : [first];
	const readings = new Set<RepoPath>();
	if (first !== undefined) readings.add(first);
	const asJson = (json: string): void => {
		const value = jsonStringValue(json);
		const path = value === undefined ? undefined : resolveEscapedPath(value);
		if (path !== undefined) readings.add(path);
	};
	if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) asJson(text);
	if (text.includes('\\')) asJson(`"${text}"`);
	return [...readings];
}

/**
 * Whether a path an agent sent may be read more than one way
 * (`agentPathReadings`): only one with a backslash or a quote may.
 */
export function mayReadManyWays(text: string): boolean {
	return text.includes('\\') || text.includes('"');
}

function jsonStringValue(text: string): string | undefined {
	try {
		const value: unknown = JSON.parse(text);
		return typeof value === 'string' ? value : undefined;
	} catch {
		return undefined;
	}
}

/** Which of a path's readings (`agentPathReadings`) the agent meant, or why none. */
export type PathReadingChoice =
	| { readonly kind: 'found'; readonly path: RepoPath }
	/** No reading names a path that is there; `readings` are all of them. */
	| { readonly kind: 'none'; readonly readings: readonly RepoPath[] }
	/** More than one reading names a path that is there. */
	| { readonly kind: 'several'; readonly paths: readonly RepoPath[] };

/**
 * The one reading of a path that names a path that is there, so a tool never
 * acts on another file than the one meant: a text with one reading is taken
 * as it is when it is there, and one with several only when exactly one of
 * them is there. `exists` is asked about each reading, in order.
 */
export function choosePathReading(
	readings: readonly RepoPath[],
	exists: (path: RepoPath) => boolean
): PathReadingChoice {
	const there = readings.filter(exists);
	const [path] = there;
	if (path === undefined) return { kind: 'none', readings };
	return there.length === 1 ? { kind: 'found', path } : { kind: 'several', paths: there };
}

/** Text that is not a path as `escapedRepoPath` writes one. */
export interface InvalidEscapedPath {
	readonly kind: 'InvalidEscapedPath';
	readonly value: string;
}

/**
 * Reads a path in its escaped form back as one, such as a path sent to the page:
 * the text must be exactly what `escapedRepoPath` writes for some path.
 */
export function parseEscapedPath(text: string): Result<EscapedPath, InvalidEscapedPath> {
	const path = resolveEscapedPath(text);
	const escaped = path === undefined ? undefined : escapedRepoPath(path);
	return escaped === text ? ok(escaped) : err({ kind: 'InvalidEscapedPath', value: text });
}
