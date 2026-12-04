import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseLineText, type LineText } from '../line-text.tiny.ts';
import { escapedRepoPath, repoPathBytes } from '../path-bytes.ts';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { findIn, searchedForm } from './find-text.ts';
import {
	byFile,
	describeRepositorySearch,
	GrepRecordCount,
	grepPathspec,
	MOST_PATHSPEC_CHARACTERS,
	pathspecBatches,
	readGrepOutput,
	shownMatchLine,
	SHOWN_LINE_CHARACTERS
} from './repository-search.ts';
import { parseSearchText, type SearchText } from './search-text.tiny.ts';

const TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

function text(value: string): LineText {
	const line = parseLineText(value);
	if (!line.ok) throw new Error(value);
	return line.value;
}

function query(value: string): SearchText {
	const parsed = parseSearchText(value);
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

function path(value: string): RepoPath {
	const parsed = parseRepoPath(value);
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

/** One record as `git grep -n -z` writes it, from a path's exact bytes. */
function record(pathBytes: Uint8Array, number: number, line: Uint8Array): Uint8Array {
	const encoder = new TextEncoder();
	return Uint8Array.from([
		...encoder.encode(`${TREE}:`),
		...pathBytes,
		0,
		...encoder.encode(String(number)),
		0,
		...line,
		10
	]);
}

const encode = (value: string): Uint8Array => new TextEncoder().encode(value);

describe("reading git grep's output", () => {
	it('reads each line with its file and number', () => {
		const output = Uint8Array.from([
			...record(encode('a.txt'), 1, encode('hello World')),
			...record(encode('d/b.txt'), 12, encode('-x hello\r'))
		]);
		const read = readGrepOutput(output, TREE);
		expect(read).toEqual({
			ok: true,
			value: [
				{ path: 'a.txt', number: 1, text: 'hello World' },
				{ path: 'd/b.txt', number: 12, text: '-x hello\r' }
			]
		});
	});

	it('reads a path that is not UTF-8 from its exact bytes, and a line that is not with its bytes kept', () => {
		const odd = Uint8Array.from([...encode('odd'), 0xff, ...encode('.txt')]);
		const line = Uint8Array.from([...encode('caf'), 0xe9, ...encode(' hello')]);
		const read = readGrepOutput(record(odd, 3, line), TREE);
		if (!read.ok) throw new Error(read.error.detail);
		const [found] = read.value;
		expect(found?.text).toBe('caf\udce9 hello');
		expect(found === undefined ? '' : escapedRepoPath(found.path)).toBe('odd\\xFF.txt');
		expect(found === undefined ? [] : [...repoPathBytes(found.path)]).toEqual([...odd]);
	});

	it('reads a path with a newline, and a line with a NUL in it', () => {
		const output = record(
			encode('two\nlines.txt'),
			2,
			Uint8Array.from([...encode('a'), 0, ...encode('b')])
		);
		const read = readGrepOutput(output, TREE);
		expect(read.ok && read.value.map((l) => [l.path, l.number, l.text])).toEqual([
			['two\nlines.txt', 2, 'a\u0000b']
		]);
	});

	it('leaves out a record cut short, and refuses one of another tree', () => {
		const whole = record(encode('a.txt'), 1, encode('hello'));
		const output = Uint8Array.from([...whole, ...whole.subarray(0, whole.length - 3)]);
		const read = readGrepOutput(output, TREE);
		expect(read.ok && read.value.length).toBe(1);
		expect(readGrepOutput(whole, '0'.repeat(40)).ok).toBe(false);
		const badNumber = Uint8Array.from([
			...encode(`${TREE}:a.txt`),
			0,
			...encode('x'),
			0,
			...encode('y'),
			10
		]);
		expect(readGrepOutput(badNumber, TREE).ok).toBe(false);
	});

	it('counts whole records however the output is cut into pieces', () => {
		const records = fc.array(
			fc.record({
				path: fc.uint8Array({ minLength: 1, maxLength: 8 }).map((b) => b.map((x) => x || 1)),
				number: fc.integer({ min: 1, max: 99999 }),
				line: fc.uint8Array({ maxLength: 12 }).map((b) => b.map((x) => (x === 10 ? 11 : x)))
			}),
			{ maxLength: 6 }
		);
		fc.assert(
			fc.property(records, fc.array(fc.nat(), { maxLength: 5 }), (found, cuts) => {
				const output = Uint8Array.from(found.flatMap((r) => [...record(r.path, r.number, r.line)]));
				const count = new GrepRecordCount();
				const at = [...new Set(cuts.map((c) => c % (output.length + 1)))].sort((a, b) => a - b);
				let from = 0;
				for (const cut of [...at, output.length]) {
					count.take(output.subarray(from, cut));
					from = cut;
				}
				expect(count.count).toBe(found.length);
				expect(count.bytes).toBe(output.length);
			})
		);
	});
});

describe('a matching line as it is shown', () => {
	it('shows a short line whole, with every match', () => {
		const shown = shownMatchLine(text('a Total and a total'), query('total'), false);
		expect(shown).toEqual({
			text: 'a Total and a total',
			cutBefore: false,
			cutAfter: false,
			marks: [
				{ start: 2, length: 5 },
				{ start: 14, length: 5 }
			]
		});
		expect(shownMatchLine(text('a Total'), query('total'), true).marks).toEqual([]);
	});

	it('shortens a long line around its first match, which it keeps in the middle', () => {
		const line = text(`${'x'.repeat(1000)}needle${'y'.repeat(1000)}`);
		const shown = shownMatchLine(line, query('needle'), true);
		expect(shown.text.length).toBe(SHOWN_LINE_CHARACTERS);
		expect(shown.cutBefore).toBe(true);
		expect(shown.cutAfter).toBe(true);
		expect(shown.marks).toEqual([{ start: 97, length: 6 }]);
		const start = shownMatchLine(text(`needle${'y'.repeat(1000)}`), query('needle'), true);
		expect(start.cutBefore).toBe(false);
		expect(start.marks).toEqual([{ start: 0, length: 6 }]);
	});

	it('never splits a character written as two code units', () => {
		const line = text(`${'😀'.repeat(300)}needle${'😀'.repeat(300)}`);
		const shown = shownMatchLine(line, query('needle'), true);
		expect(shown.text.includes('needle')).toBe(true);
		expect(shown.text.isWellFormed()).toBe(true);
	});

	it('keeps an odd byte of a line that is not UTF-8 where the line is cut', () => {
		const odd = '\udce9';
		const line = text(`${odd.repeat(1000)}needle${odd.repeat(1000)}`);
		const shown = shownMatchLine(line, query('needle'), true);
		expect(shown.text.length).toBe(SHOWN_LINE_CHARACTERS);
		expect(shown.text.startsWith(odd)).toBe(true);
		expect(shown.marks).toEqual([{ start: 97, length: 6 }]);
	});

	it('always holds its first match when it fits, its marks matching what is shown', () => {
		fc.assert(
			fc.property(
				fc.string({ maxLength: 600 }),
				fc
					.string({ minLength: 1, maxLength: 20 })
					.filter((q) => !/[\n\0]/.test(q) && q.isWellFormed()),
				fc.string({ maxLength: 600 }),
				fc.boolean(),
				(before, q, after, matchCase) => {
					const line = parseLineText(`${before}${q}${after}`.replaceAll('\n', ' '));
					const searched = parseSearchText(q);
					if (!line.ok || !searched.ok) return;
					const shown = shownMatchLine(line.value, searched.value, matchCase);
					expect(shown.text.length).toBeLessThanOrEqual(SHOWN_LINE_CHARACTERS);
					expect(shown.marks.length).toBeGreaterThan(0);
					const form = searchedForm(shown.text, matchCase);
					const wanted = searchedForm(q, matchCase);
					for (const mark of shown.marks) {
						expect(wanted.includes(form.slice(mark.start, mark.start + mark.length))).toBe(true);
					}
					const whole = findIn(shown.text, wanted, matchCase);
					expect(whole.length).toBeGreaterThan(0);
				}
			)
		);
	});
});

describe('lines grouped by file', () => {
	it('keeps each file once, in the order it came, apart by side', () => {
		const a = path('a.ts');
		const b = path('b.ts');
		const grouped = byFile([
			{ path: a, side: 'new' as const, n: 1 },
			{ path: b, side: 'new' as const, n: 2 },
			{ path: a, side: 'new' as const, n: 3 },
			{ path: a, side: 'old' as const, n: 4 }
		]);
		expect(grouped.map((f) => [f.path, f.side, f.lines.map((l) => l.n)])).toEqual([
			['a.ts', 'new', [1, 3]],
			['b.ts', 'new', [2]],
			['a.ts', 'old', [4]]
		]);
	});
});

describe('what the search box says', () => {
	it('says what was found, and where it stopped', () => {
		expect(describeRepositorySearch({ lines: 0, files: 0, stopped: undefined })).toBe(
			'No matches in the repository.'
		);
		expect(describeRepositorySearch({ lines: 1, files: 1, stopped: undefined })).toBe(
			'1 matching line in 1 file.'
		);
		expect(describeRepositorySearch({ lines: 500, files: 12, stopped: 'lines' })).toBe(
			'Showing the first 500 matching lines, in 12 files. Search for something longer to see fewer.'
		);
		expect(describeRepositorySearch({ lines: 1, files: 1, stopped: 'lines' })).toBe(
			'Showing the first 1 matching line, in 1 file. Search for something longer to see fewer.'
		);
		expect(describeRepositorySearch({ lines: 37, files: 4, stopped: 'time' })).toBe(
			'Stopped after 5 seconds: showing the 37 matching lines found by then, in 4 files.'
		);
		expect(describeRepositorySearch({ lines: 0, files: 0, stopped: 'time' })).toBe(
			'Stopped after 5 seconds with no matches found yet. Search for something longer, or try again.'
		);
	});
});

describe('a pathspec for one file', () => {
	it('names the path, its glob characters escaped and its odd bytes as any one byte', () => {
		expect(grepPathspec(path('src/a.ts'))).toBe(':(glob)src/a.ts');
		expect(grepPathspec(path('a*b?[c]\\d'))).toBe(':(glob)a\\*b\\?\\[c\\]\\\\d');
		expect(grepPathspec(path('odd\uDCFF.txt'))).toBe(':(glob)odd?.txt');
	});

	it('splits many files into batches short enough for one command line, keeping their order', () => {
		const paths = Array.from({ length: 5000 }, (_, i) => path(`vendor/lib/file-${String(i)}.js`));
		const batches = pathspecBatches(paths);
		expect(batches.length).toBeGreaterThan(1);
		expect(batches.flat()).toEqual(paths);
		for (const batch of batches) {
			const length = batch.reduce((sum, p) => sum + grepPathspec(p).length, 0);
			expect(length).toBeLessThanOrEqual(MOST_PATHSPEC_CHARACTERS);
		}
		expect(pathspecBatches([])).toEqual([]);
		const huge = path('x'.repeat(MOST_PATHSPEC_CHARACTERS + 1));
		expect(pathspecBatches([paths[0] ?? huge, huge])).toEqual([[paths[0]], [huge]]);
	});
});
