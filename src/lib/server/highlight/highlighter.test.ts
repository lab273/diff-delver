/**
 * Colouring whole files with the bundled grammars: what is inside a comment or
 * a string that opened many lines before is coloured as such, however the
 * work was sliced, a CRLF file is coloured as any other, and a C++ raw string
 * delimited glsl, whose grammar is left out of the build, as any other raw string.
 */
import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '#lib/core/highlight/language.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { colourLines } from './highlighter.ts';

function linesOf(...texts: string[]): readonly LineText[] {
	return texts.map((text) => {
		const parsed = parseLineText(text);
		if (!parsed.ok) throw new Error(text);
		return parsed.value;
	});
}

describe('colouring a whole file', () => {
	it('keeps what a comment or a string opened, thousands of lines on', async () => {
		const inside = Array.from({ length: 3_000 }, (_, i) => `still inside ${String(i)}`);
		const coloured = await colourLines(
			linesOf('/*', ...inside, '*/', 'const a = `', ...inside, '`;', 'let b = 1;'),
			'typescript'
		);
		expect(coloured[2_500]).toEqual([{ start: 0, length: 17, kind: 'comment' }]);
		expect(coloured[3_002 + 2_900]?.map((r) => r.kind)).toEqual(['string']);
		expect(coloured.at(-1)?.map((r) => r.kind)).toContain('keyword');
		expect(coloured).toHaveLength(6_005);
	});

	it('colours a line the same with a CRLF ending as without', async () => {
		const plain = await colourLines(linesOf('const a = "x";'), 'typescript');
		const crlf = await colourLines(linesOf('const a = "x";\r'), 'typescript');
		expect(crlf).toEqual(plain);
	});

	it('colours a C++ raw string delimited glsl as any other raw string, its grammar left out', async () => {
		const literal = 'R"glsl(void main() { float x = 1.0; })glsl"';
		const coloured = await colourLines(
			linesOf(`auto s = ${literal};`, 'int main() { return 0; }'),
			'cpp'
		);
		expect(coloured[0]?.find((run) => run.kind === 'string')).toEqual({
			start: 9,
			length: literal.length,
			kind: 'string'
		});
		expect(coloured[1]?.map((run) => run.kind)).toEqual([
			'keyword',
			'function',
			'keyword',
			'constant'
		]);
	});

	it('has a grammar for every language it names', async () => {
		for (const language of LANGUAGES) {
			expect(await colourLines(linesOf('x'), language)).toHaveLength(1);
		}
	});
});
