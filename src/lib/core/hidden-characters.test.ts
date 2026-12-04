import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
	escapeCharacter,
	isHiddenCharacter,
	readCharacterEscape,
	visibleText
} from './hidden-characters.ts';

describe('hidden characters', () => {
	it('are written as escapes, \\x below U+0080 and \\u from there up', () => {
		expect([escapeCharacter('\u0007'), escapeCharacter('\r'), escapeCharacter('\u0085')]).toEqual([
			'\\x07',
			'\\r',
			'\\u0085'
		]);
		expect(isHiddenCharacter('a')).toBe(false);
		expect(visibleText('shop‮gnp.exe')).toBe('shop\\u202Egnp.exe');
	});

	it('writes a byte that is not UTF-8, held as U+DC80 to U+DCFF, as the byte', () => {
		expect(escapeCharacter('\udce9')).toBe('\\xE9');
		expect(escapeCharacter('\udc80')).toBe('\\x80');
		expect(visibleText('caf\udce9')).toBe('caf\\xE9');
		// Any other lone surrogate stands for no byte, and is written as itself.
		expect(escapeCharacter('\ud800')).toBe('\\uD800');
		expect(escapeCharacter('\udc7f')).toBe('\\uDC7F');
	});

	it('writes a character past U+FFFF in braces', () => {
		expect(escapeCharacter('\u{E0001}')).toBe('\\u{E0001}');
		expect(visibleText('\u{E0001}2')).not.toBe(visibleText('\uE00012'));
	});

	it('reads each escape it writes back, and no other', () => {
		const hidden = fc
			.integer({ min: 0, max: 0x10ffff })
			.filter((code) => code < 0xd800 || code > 0xdfff)
			.map((code) => String.fromCodePoint(code))
			.filter(isHiddenCharacter);
		fc.assert(
			fc.property(hidden, fc.constantFrom('', 'a', '0', '}'), (character, after) => {
				const escape = escapeCharacter(character);
				expect(readCharacterEscape(`${escape}${after}`)).toEqual({
					character,
					length: escape.length
				});
				expect(readCharacterEscape(escape.toLowerCase())?.character).toBe(character);
			})
		);
		for (const none of [
			'\\x41',
			'\\x0D',
			'\\u0041',
			'\\uD800',
			'\\u{0E0001}',
			'\\u{110000}',
			'x'
		]) {
			expect(readCharacterEscape(none)).toBeUndefined();
		}
	});
});
