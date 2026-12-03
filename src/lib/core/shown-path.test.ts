import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveEscapedPath } from './path-bytes.ts';
import { decodePathBytes } from './path-codec.ts';
import { parseRepoPath, type RepoPath } from './repo-path.tiny.ts';
import { escapedRepoPath } from './escaped-path.tiny.ts';
import { pathPieces, shownRepoPath } from './shown-path.tiny.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

describe('a path as a person is shown it', () => {
	it('writes what cannot be seen, or turns text round, as escapes', () => {
		expect(shownRepoPath(path('report‮txt.exe'))).toBe('report\\u202Etxt.exe');
		expect(shownRepoPath(path('a​b.txt'))).toBe('a\\u200Bb.txt');
		expect(shownRepoPath(path('bell\u0007.txt'))).toBe('bell\\x07.txt');
		expect(shownRepoPath(path('src/app.ts'))).toBe('src/app.ts');
		expect(pathPieces(escapedRepoPath(path('a​b')))).toEqual([
			{ kind: 'text', text: 'a' },
			{ kind: 'escape', shown: '\\u200B' },
			{ kind: 'text', text: 'b' }
		]);
	});

	it('keeps the escaped form of names that are not valid UTF-8, and of backslashes', () => {
		const latin1 = path(decodePathBytes(new Uint8Array([0x63, 0x61, 0x66, 0xe9])));
		expect(shownRepoPath(latin1)).toBe('caf\\xE9');
		expect(shownRepoPath(path('src\\app.ts'))).toBe('src\\\\app.ts');
		// A C1 control is valid UTF-8, so it is never shown as an odd byte's \xHH.
		expect(shownRepoPath(path('a\u0085b'))).toBe('a\\u0085b');
	});

	it('writes a character past U+FFFF with braces, so where its escape ends is plain', () => {
		// Without them, U+E0001 then "2" and U+E000 then "12" would both be \uE00012.
		expect(shownRepoPath(path('\u{E0001}2'))).toBe('\\u{E0001}2');
		expect(shownRepoPath(path('\uE00012'))).toBe('\\uE00012');
	});

	it('reads what a person is shown back as the path, and the path sent as it is too', () => {
		for (const text of ['report‮txt.exe', 'a​b.txt', 'bell\u0007.txt', 'cr\r', '\u{E0001}2']) {
			expect(resolveEscapedPath(shownRepoPath(path(text)))).toBe(text);
			expect(resolveEscapedPath(text)).toBe(text);
		}
		const odd = path(decodePathBytes(new Uint8Array([0x61, 0x5c, 0xe9, 0xe2, 0x80, 0x8b])));
		expect(shownRepoPath(odd)).toBe('a\\\\\\xE9\\u200B');
		expect(resolveEscapedPath(shownRepoPath(odd))).toBe(odd);
	});

	it('takes an escape a person is never shown as part of a literal path', () => {
		// \x0D is written \r, \u0041 is a letter, \u{0E0001} has a leading zero.
		for (const text of ['a\\x0D', 'a\\u0041', 'a\\u{0E0001}', 'a\\uDC80', 'a\\u{110000}']) {
			expect(resolveEscapedPath(text)).toBe(text);
		}
	});

	it('shows no two paths alike', () => {
		const char = fc.constantFrom(
			'a',
			'/',
			'\\',
			'x',
			'u',
			'2',
			'0',
			'E',
			'‮',
			'​',
			'\u0007',
			'\u0085',
			'\r',
			'{',
			'}',
			'\u{E0001}',
			'\uE000',
			'1',
			'\uDCE9',
			'\uDC80'
		);
		fc.assert(
			fc.property(
				fc.array(char, { minLength: 1, maxLength: 8 }),
				fc.array(char, { minLength: 1, maxLength: 8 }),
				(a, b) => {
					const one = parseRepoPath(a.join(''));
					const two = parseRepoPath(b.join(''));
					if (!one.ok || !two.ok || one.value === two.value) return;
					expect(shownRepoPath(one.value)).not.toBe(shownRepoPath(two.value));
				}
			),
			{ numRuns: 500 }
		);
	});

	it('reads every shown path back as the path it shows', () => {
		const char = fc.constantFrom(
			'a',
			'/',
			'\\',
			'x',
			'u',
			'{',
			'E',
			'0',
			'r',
			'‮',
			'​',
			'\r',
			'\u0007',
			'\u{E0001}',
			'\uDCE9'
		);
		fc.assert(
			fc.property(fc.array(char, { minLength: 1, maxLength: 10 }), (chars) => {
				const parsed = parseRepoPath(chars.join(''));
				if (!parsed.ok) return;
				expect(resolveEscapedPath(shownRepoPath(parsed.value))).toBe(parsed.value);
				expect(resolveEscapedPath(escapedRepoPath(parsed.value))).toBe(parsed.value);
			}),
			{ numRuns: 500 }
		);
	});
});
