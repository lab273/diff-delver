/**
 * Characters that are not seen, or change how the text around them is drawn
 * (DESIGN 8.3): control characters, zero-width spaces, the controls that
 * reverse text direction, a byte-order mark, line and paragraph separators,
 * and code points with no character. Code and paths are shown with each of
 * them written as an escape, so neither reads differently from what it is.
 *
 * One rule for both: `\r` for a carriage return, `\xHH` for any other
 * character below U+0080, `\uHHHH` up to U+FFFF and `\u{HHHHH}` past it, so
 * an escape never looks like the `\xHH` (80 to FF) a path uses for a byte that
 * is not valid UTF-8 (`escaped-path.tiny.ts`), and where one escape ends is
 * never in doubt: `\uE0001` could otherwise be U+E000 followed by `1`.
 * `readCharacterEscape` reads one back.
 *
 * A line of code that is not valid UTF-8 holds each odd byte as U+DC80 to
 * U+DCFF, as a path does (`path-codec.ts`); that is written as the byte,
 * `\x80` to `\xFF`, as a path's is, never as the surrogate it is held as.
 */
import { ESCAPE_BASE, isEscape } from './path-codec.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}]/u;

/** Whether one character (one code point) is hidden, as above. */
export function isHiddenCharacter(character: string): boolean {
	return HIDDEN.test(character);
}

/**
 * A hidden character written as an escape: `\x07`, `\r`, `\u202E`, `\u{E0001}`,
 * and an odd byte held as U+DCE9 as `\xE9`.
 */
export function escapeCharacter(character: string): string {
	if (character === '\r') return '\\r';
	const code = character.codePointAt(0) ?? 0;
	if (isEscape(code)) return `\\x${(code - ESCAPE_BASE).toString(16).toUpperCase()}`;
	const hex = code.toString(16).toUpperCase();
	if (code < 0x80) return `\\x${hex.padStart(2, '0')}`;
	return code <= 0xffff ? `\\u${hex.padStart(4, '0')}` : `\\u{${hex}}`;
}

const CHARACTER_ESCAPE = /^\\(?:r|x[0-7][0-9A-Fa-f]|u[0-9A-Fa-f]{4}|u\{[0-9A-Fa-f]{5,6}\})/;

/**
 * The hidden character an escape at the start of `text` stands for, with the
 * escape's length, or undefined when the text starts with no escape
 * `escapeCharacter` writes (hex digits in either case). An escape of a
 * character that is not hidden, such as `\x41`, or of a surrogate, is none.
 */
export function readCharacterEscape(
	text: string
): { readonly character: string; readonly length: number } | undefined {
	const escape = CHARACTER_ESCAPE.exec(text)?.[0];
	if (escape === undefined) return undefined;
	const code = escape === '\\r' ? 0x0d : Number.parseInt(escape.slice(2).replace(/[{}]/g, ''), 16);
	if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined;
	const character = String.fromCodePoint(code);
	if (!isHiddenCharacter(character)) return undefined;
	if (escapeCharacter(character).toUpperCase() !== escape.toUpperCase()) return undefined;
	return { character, length: escape.length };
}

/** A piece of text as it is shown: as it is, or a character that cannot be seen, written as its escape. */
export type TextPiece =
	| { readonly kind: 'text'; readonly text: string }
	| { readonly kind: 'escape'; readonly shown: string };

/**
 * Text in the pieces it is shown in: runs of characters drawn as they are, and
 * each hidden character as its own escape, so a page can mark the escapes as
 * code's are. Joined, the pieces are `visibleText`.
 */
export function textPieces(text: string): readonly TextPiece[] {
	const pieces: TextPiece[] = [];
	let plain = '';
	for (const character of text) {
		if (!isHiddenCharacter(character)) {
			plain += character;
			continue;
		}
		if (plain !== '') pieces.push({ kind: 'text', text: plain });
		plain = '';
		pieces.push({ kind: 'escape', shown: escapeCharacter(character) });
	}
	if (plain !== '') pieces.push({ kind: 'text', text: plain });
	return pieces;
}

/**
 * Text, such as a folder's name, with each hidden character written as its
 * escape. For a repository path, `shownPath` (`shown-path.tiny.ts`) also keeps
 * names that are not valid UTF-8 and backslashes apart.
 */
export function visibleText(text: string): string {
	let out = '';
	for (const character of text)
		out += isHiddenCharacter(character) ? escapeCharacter(character) : character;
	return out;
}
