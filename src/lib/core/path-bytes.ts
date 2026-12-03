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
 * form too, and `assign` and every other tool that takes a path accept both.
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
