import { describe, expect, it } from 'vitest';
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { Marked, type Token } from 'marked';
import { colouredFences, fenceLines } from './fences.ts';
import { footnoteDefinitionOf, footnoteReferenceOf } from './footnotes.ts';
import { markdownBlocks, markdownTokens, openedElements } from './blocks.ts';
import { isMarkdownPath, otherMarkdownView } from './markdown-file.ts';
import { HeadingSlugs, pictureProblem, resolveMarkdownUrl } from './markdown-url.ts';
import { richDiff, type MarkdownSide } from './rich-diff.ts';

function path(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function spans(lines: readonly string[]): [number, number, string][] {
	return markdownBlocks(lines).map((b) => [b.first, b.last, b.tokens.map((t) => t.type).join('+')]);
}

function side(lines: readonly string[], changed: readonly number[]): MarkdownSide {
	const set = new Set(changed);
	return { lines, blocks: markdownBlocks(lines), changed: (line) => set.has(line) };
}

describe('which files are Markdown', () => {
	it('knows them by .md and .markdown, in any case', () => {
		expect(isMarkdownPath('README.md')).toBe(true);
		expect(isMarkdownPath('docs/Guide.MARKDOWN')).toBe(true);
		expect(isMarkdownPath('notes.Md')).toBe(true);
		expect(isMarkdownPath('src/md')).toBe(false);
		expect(isMarkdownPath('docs/.md')).toBe(false);
		expect(isMarkdownPath('readme.mdx')).toBe(false);
		expect(isMarkdownPath('a.md/b.txt')).toBe(false);
	});

	it('switches between the two ways', () => {
		expect(otherMarkdownView('source')).toBe('rendered');
		expect(otherMarkdownView('rendered')).toBe('source');
	});
});

describe('the blocks of a file', () => {
	it('gives each block the lines it was written on, passing over blank lines and definitions', () => {
		expect(
			spans([
				'# Title',
				'',
				'A paragraph',
				'on two lines.',
				'',
				'- one',
				'- two',
				'',
				'[home]: https://example.com',
				'',
				'```js',
				'const a = 1;',
				'',
				'```',
				'| a | b |',
				'|---|---|',
				'| 1 | 2 |'
			])
		).toEqual([
			[1, 1, 'heading'],
			[3, 4, 'paragraph'],
			[6, 7, 'list'],
			[11, 14, 'code'],
			[15, 17, 'table']
		]);
	});

	it('keeps raw HTML that holds Markdown as one block, to where it closes', () => {
		expect(
			spans([
				'Before.',
				'',
				'<details>',
				'<summary>More</summary>',
				'',
				'Hidden *words*.',
				'</details>',
				'',
				'After.'
			])
		).toEqual([
			[1, 1, 'paragraph'],
			[3, 7, 'html+space+paragraph+html'],
			[9, 9, 'paragraph']
		]);
	});

	it('draws HTML never closed as the blocks it holds', () => {
		expect(spans(['<div>', '', 'Inside.'])).toEqual([
			[1, 1, 'html'],
			[3, 3, 'paragraph']
		]);
	});

	it('ends an element whose end tag may be left out with its HTML block, at a blank line', () => {
		expect(
			spans([
				'<p align=center>',
				'<img src=x>',
				'',
				'# Title',
				'',
				'para',
				'',
				'## Two',
				'',
				'more'
			])
		).toEqual([
			[1, 2, 'html'],
			[4, 4, 'heading'],
			[6, 6, 'paragraph'],
			[8, 8, 'heading'],
			[10, 10, 'paragraph']
		]);
	});

	it('reads the definition of a footnote as a block of its own lines, with its further lines', () => {
		expect(
			spans([
				'Text[^1] and more[^note].',
				'',
				'[^1]: A note',
				'that carries on.',
				'',
				'[^note]: Another,',
				'    indented.',
				'',
				'    With a second paragraph.',
				'',
				'After.'
			])
		).toEqual([
			[1, 1, 'paragraph'],
			[3, 4, 'footnote'],
			[6, 9, 'footnote'],
			[11, 11, 'paragraph']
		]);
	});

	it('numbers footnotes in the order they are first referred to, in any case', () => {
		const tokens = markdownTokens(
			['B[^b] then A[^A] and B again[^B].', '', '[^a]: First defined.', '[^b]: Second.'].join('\n')
		);
		const all: Token[] = [];
		void new Marked().walkTokens(tokens, (t) => {
			all.push(t);
		});
		expect(all.flatMap((t) => footnoteReferenceOf(t) ?? [])).toEqual([
			{ key: 'b', number: 1, occurrence: 1 },
			{ key: 'a', number: 2, occurrence: 1 },
			{ key: 'b', number: 1, occurrence: 2 }
		]);
		expect(all.flatMap((t) => footnoteDefinitionOf(t) ?? [])).toEqual([
			{ key: 'a', number: 2, references: 1 },
			{ key: 'b', number: 1, references: 2 }
		]);
	});

	it('keeps as its own text a reference to a label with no definition, and a definition no reference names', () => {
		const tokens = markdownTokens('Text[^none] here.\n\n[^lone]: Never referred to.');
		const all: Token[] = [];
		void new Marked().walkTokens(tokens, (t) => {
			all.push(t);
		});
		expect(all.some((t) => t.type === 'footnoteRef')).toBe(false);
		expect(all.flatMap((t) => footnoteDefinitionOf(t) ?? [])).toEqual([
			{ key: 'lone', number: undefined, references: 0 }
		]);
		const html = new Marked({ gfm: true }).parser([tokens[0] ?? { type: 'space', raw: '' }]);
		expect(html).toContain('Text[^none] here.');
	});

	it('takes a second definition of a label as its own text', () => {
		expect(spans(['A[^1].', '', '[^1]: One.', '', '[^1]: Again.'])).toEqual([
			[1, 1, 'paragraph'],
			[3, 3, 'footnote'],
			[5, 5, 'paragraph']
		]);
	});

	it('counts no reference written inside a second definition of a label', () => {
		const tokens = markdownTokens(['x [^z]', '', '[^z]: a', '', '[^z]: dup [^z]'].join('\n'));
		const all: Token[] = [];
		void new Marked().walkTokens(tokens, (t) => {
			all.push(t);
		});
		expect(all.flatMap((t) => footnoteReferenceOf(t) ?? [])).toEqual([
			{ key: 'z', number: 1, occurrence: 1 }
		]);
		expect(all.flatMap((t) => footnoteDefinitionOf(t) ?? [])).toEqual([
			{ key: 'z', number: 1, references: 1 }
		]);
	});

	it('ends a definition at a line that starts a block of its own', () => {
		expect(spans(['A[^1].', '', '[^1]: One.', '# Heading', '[^2]: Two.'])).toEqual([
			[1, 1, 'paragraph'],
			[3, 3, 'footnote'],
			[4, 4, 'heading'],
			[5, 5, 'footnote']
		]);
	});

	it('draws text that only looks like a footnote as its own text, never a link', () => {
		const html = new Marked({ gfm: true }).parser(markdownTokens('Text[^a b]\n\n[^a b]: note'));
		expect(html).not.toContain('<a');
		expect(html).toContain('Text[^a b]');
		expect(html).toContain('[^a b]: note');
	});

	it('numbers fenced code blocks, and names the language of each that diff delver colours', () => {
		const lines = [
			'```ts',
			'const a = 1;',
			'```',
			'',
			'    indented();',
			'',
			'- a list',
			'',
			'  ~~~Python {.numbers}',
			'  print(1)',
			'  ~~~',
			'',
			'```',
			'plain',
			'```',
			'',
			'```klingon',
			'Qapla!',
			'```'
		];
		expect(colouredFences(lines)).toEqual([
			{ fence: 0, language: 'typescript', lines: ['const a = 1;'] },
			{ fence: 1, language: 'python', lines: ['print(1)'] }
		]);
		expect(fenceLines('one\ntwo\n')).toEqual(['one', 'two']);
		expect(fenceLines('')).toEqual(['']);
	});

	it('counts lines whatever their endings', () => {
		expect(spans(['# One\r', '\r', 'Two\r', 'and\rthree'])).toEqual([
			[1, 1, 'heading'],
			[3, 4, 'paragraph']
		]);
	});

	it('counts what raw HTML leaves open', () => {
		expect(openedElements('<details><summary>x</summary>')).toBe(1);
		expect(openedElements('<p align="center"><img src="a.png"><br/></p>')).toBe(0);
		expect(openedElements('<!-- <div> -->')).toBe(0);
		expect(openedElements('</div>')).toBe(-1);
		expect(openedElements('<p><li><td><tr><dd><dt><option>')).toBe(0);
		expect(openedElements('<table><tr><td>')).toBe(1);
	});
});

describe('the rich diff', () => {
	const before = ['# Title', '', 'Old words.', '', '## Gone', '', 'Kept.', '', '- a', '- b', '- c'];
	const after = ['# Title', '', 'New words.', '', 'Kept.', '', '- a', '- c'];

	it('marks added blocks, places removed ones where they were and marks lines removed within', () => {
		const drawn = richDiff(side(before, [3, 5, 10]), side(after, [3]));
		expect(drawn.map((d) => [d.side, d.block.first, d.mark])).toEqual([
			['new', 1, 'none'],
			['old', 3, 'removed'],
			['new', 3, 'added'],
			['old', 5, 'removed'],
			['new', 5, 'none'],
			['new', 7, 'lines-removed']
		]);
	});

	it('pairs a block rewritten with the block it became, and draws one put in its place as removed', () => {
		const renamed = richDiff(
			side(['## Install', '', 'Text.'], [1]),
			side(['## Installing', '', 'Text.'], [1])
		);
		expect(renamed.map((d) => [d.side, d.block.first, d.mark])).toEqual([
			['old', 1, 'removed'],
			['new', 1, 'added'],
			['new', 3, 'none']
		]);
		expect(renamed[0]?.becomes).toBe(renamed[1]?.block);
		expect(renamed[1]?.replaces).toBe(renamed[0]?.block);
		expect(renamed[2]?.replaces).toBeUndefined();
		const another = richDiff(
			side(['Words.', '', 'Text.'], [1]),
			side(['- a list', '', 'Text.'], [1])
		);
		expect(another.map((d) => [d.side, d.block.first, d.mark])).toEqual([
			['old', 1, 'removed'],
			['new', 1, 'added'],
			['new', 3, 'none']
		]);
		expect(another.some((d) => d.becomes !== undefined || d.replaces !== undefined)).toBe(false);
	});

	it('pairs a block rewritten with the block of its kind that shares most words', () => {
		const drawn = richDiff(
			side(['# A', '', 'A shop that sells tea.'], [3]),
			side(['# A', '', 'A badge.', '', 'A shop that sells tea and cake.'], [3, 4, 5])
		);
		expect(
			drawn.map((d) => [d.side, d.block.first, d.becomes?.first ?? d.replaces?.first])
		).toEqual([
			['new', 1, undefined],
			['old', 3, 5],
			['new', 3, undefined],
			['new', 5, 3]
		]);
	});

	it('pairs a block rewritten with the next of its kind when a later one shares only common words', () => {
		const drawn = richDiff(
			side(['# A', '', 'The cat sat quietly on the warm mat today.'], [3]),
			side(['# A', '', 'The dog ran.', '', 'A bird sat on the wire.'], [3, 4, 5])
		);
		expect(
			drawn.map((d) => [d.side, d.block.first, d.becomes?.first ?? d.replaces?.first])
		).toEqual([
			['new', 1, undefined],
			['old', 3, 3],
			['new', 3, 3],
			['new', 5, undefined]
		]);
	});

	it('never pairs two removed blocks with one block', () => {
		const drawn = richDiff(
			side(['## Install', '', '## Usage'], [1, 3]),
			side(['## Intro', '', '## Install now'], [1, 3])
		);
		const became = drawn.flatMap((d) => (d.becomes === undefined ? [] : [d.becomes.first]));
		expect(new Set(became).size).toBe(became.length);
		expect(
			drawn.map((d) => [d.side, d.block.first, d.becomes?.first ?? d.replaces?.first])
		).toEqual([
			['old', 1, 3],
			['new', 1, undefined],
			['old', 3, undefined],
			['new', 3, 1]
		]);
	});

	it('pairs no block removed with a block after a kept line, even one inside a block', () => {
		const drawn = richDiff(
			side(['# P', '# Why', '- a', '', 'Q.', '', '- b'], [1, 2, 5]),
			side(['# X', '- a', '', '- NEW', '', '- b', '', '# Why now', '', 'Z new.'], [1, 4, 8, 10])
		);
		const gone = drawn.find((d) => d.side === 'old' && d.block.first === 5);
		expect(gone).toBeDefined();
		expect(gone?.becomes).toBeUndefined();
		// Nor `# Why`, across the kept `- a` inside the list the run reads first.
		const why = drawn.find((d) => d.side === 'old' && d.block.first === 2);
		expect(why?.becomes).toBeUndefined();
	});

	it('lets no block removed take a block that is a block before that lost lines', () => {
		const drawn = richDiff(side(['- a', '- b', '', '- c'], [2, 4]), side(['- a', '- d'], [2]));
		expect(drawn.filter((d) => d.side === 'new').map((d) => d.replaces?.first)).toEqual([1]);
	});

	it('pairs a block that only lost lines with what it was', () => {
		const drawn = richDiff(side(['- a', '- b', '- c'], [2]), side(['- a', '- c'], []));
		expect(drawn.map((d) => [d.side, d.mark, d.replaces?.first])).toEqual([
			['new', 'lines-removed', 1]
		]);
	});

	it('pairs a block that lost lines and gained some with what it was', () => {
		const drawn = richDiff(
			side(['- a', '- b', '- c'], [2]),
			side(['- a', '- b and more', '- c'], [2])
		);
		expect(drawn.map((d) => [d.side, d.mark, d.replaces?.first])).toEqual([['new', 'added', 1]]);
	});

	it('pairs two paragraphs joined with the first and has it stand for the second', () => {
		const drawn = richDiff(
			side(['Tea is hot.', 'Gone one.', '', 'Gone two.', 'Cake is sweet.'], [2, 3, 4]),
			side(['Tea is hot.', 'Cake is sweet.'], [])
		);
		expect(
			drawn.map((d) => [d.side, d.mark, d.replaces?.first, d.joined?.map((b) => b.first)])
		).toEqual([['new', 'lines-removed', 1, [4]]]);
	});

	it('pairs two lists joined with the first and has it stand for the other', () => {
		// The paragraph between them is removed whole, and the list gained an item.
		const lists = richDiff(
			side(['- tea', '- gone', '', 'Text.', '', '- cake', '- gone too'], [2, 3, 4, 5, 7]),
			side(['- tea', '- cake', '- new'], [3])
		);
		expect(
			lists.map((d) => [
				d.side,
				d.block.first,
				d.mark,
				d.replaces?.first,
				d.joined?.map((b) => b.first)
			])
		).toEqual([
			['new', 1, 'added', 1, [6]],
			['old', 4, 'removed', undefined, undefined]
		]);
	});

	it('places a block removed from the top, and one from the end', () => {
		const drawn = richDiff(
			side(['Top.', '', 'Middle.', '', 'End.'], [1, 2, 4, 5]),
			side(['Middle.'], [])
		);
		expect(drawn.map((d) => [d.side, d.block.first, d.mark])).toEqual([
			['old', 1, 'removed'],
			['new', 1, 'none'],
			['old', 5, 'removed']
		]);
	});

	it('takes no notice of blank lines', () => {
		// A blank line the diff paired with another inside a code block leaves it removed.
		const drawn = richDiff(
			side(['```', 'one', '', 'two', '```', '', 'Text.'], [1, 2, 4, 5, 6]),
			side(['Text.', '', 'More.', ''], [2, 3, 4])
		);
		expect(drawn.map((d) => [d.side, d.block.first, d.mark])).toEqual([
			['old', 1, 'removed'],
			['new', 1, 'none'],
			['new', 3, 'added']
		]);
	});

	it('draws an added file whole, unmarked, and a deleted one whole, removed', () => {
		expect(richDiff(undefined, side(['# A', '', 'B'], [1, 2, 3])).map((d) => d.mark)).toEqual([
			'none',
			'none'
		]);
		expect(
			richDiff(side(['# A', '', 'B'], [1, 2, 3]), undefined).map((d) => [d.side, d.mark])
		).toEqual([
			['old', 'removed'],
			['old', 'removed']
		]);
	});
});

describe('where an address leads', () => {
	const readme = path('docs/README.md');

	it('reads paths from the file’s folder, or from the top with /', () => {
		expect(resolveMarkdownUrl('images/logo.png', readme)).toEqual({
			kind: 'repository',
			path: 'docs/images/logo.png',
			line: undefined
		});
		expect(resolveMarkdownUrl('./a%20b.png?raw=true', readme)).toEqual({
			kind: 'repository',
			path: 'docs/a b.png',
			line: undefined
		});
		expect(resolveMarkdownUrl('../src/app.ts#L12', readme)).toEqual({
			kind: 'repository',
			path: 'src/app.ts',
			line: 12
		});
		expect(resolveMarkdownUrl('/LICENSE', readme)).toEqual({
			kind: 'repository',
			path: 'LICENSE',
			line: undefined
		});
	});

	it('refuses a path out of the repository, a folder, and other kinds of address', () => {
		expect(resolveMarkdownUrl('../../secret.png', readme)).toEqual({
			kind: 'refused',
			why: 'outside'
		});
		expect(resolveMarkdownUrl('/../x.png', readme)).toEqual({ kind: 'refused', why: 'outside' });
		expect(resolveMarkdownUrl('images/', readme)).toEqual({ kind: 'refused', why: 'folder' });
		expect(resolveMarkdownUrl('..', readme)).toEqual({ kind: 'refused', why: 'folder' });
		expect(resolveMarkdownUrl('javascript:alert(1)', readme)).toEqual({
			kind: 'refused',
			why: 'scheme'
		});
		expect(resolveMarkdownUrl('file:///etc/passwd', readme)).toEqual({
			kind: 'refused',
			why: 'scheme'
		});
		expect(resolveMarkdownUrl('%E0%A4%A', readme)).toEqual({ kind: 'refused', why: 'unreadable' });
	});

	it('knows headings, the web and pictures in the address', () => {
		expect(resolveMarkdownUrl('#Getting-Started', readme)).toEqual({
			kind: 'heading',
			slug: 'getting-started'
		});
		expect(resolveMarkdownUrl('README.md#usage', readme)).toEqual({
			kind: 'heading',
			slug: 'usage'
		});
		expect(resolveMarkdownUrl('https://user@img.shields.io:443/badge?x=1', readme)).toEqual({
			kind: 'web',
			address: 'https://user@img.shields.io:443/badge?x=1',
			host: 'img.shields.io'
		});
		expect(resolveMarkdownUrl('//cdn.example.com/a.png', readme)).toEqual({
			kind: 'web',
			address: 'https://cdn.example.com/a.png',
			host: 'cdn.example.com'
		});
		expect(resolveMarkdownUrl('mailto:me@example.com', readme)).toEqual({
			kind: 'web',
			address: 'mailto:me@example.com',
			host: 'example.com'
		});
		expect(resolveMarkdownUrl('data:image/png;base64,AAAA', readme)).toEqual({ kind: 'embedded' });
	});

	it('says why a picture is not shown', () => {
		expect(pictureProblem('outside')).toBe('its path leads out of the repository');
		expect(pictureProblem('PathNotFound')).toBe('there is no such file in this version');
		expect(pictureProblem('NotAnImage')).toBe('that file is not a picture diff delver shows');
	});
});

describe('heading ids', () => {
	it('gives ids as GitHub does', () => {
		const slugs = new HeadingSlugs();
		expect(slugs.slug('Getting Started!')).toBe('getting-started');
		expect(slugs.slug('Getting Started')).toBe('getting-started-1');
		expect(slugs.slug('Getting Started')).toBe('getting-started-2');
		expect(slugs.slug('Über `code` & more')).toBe('über-code--more');
	});

	it('counts on a copy without changing what it was copied from', () => {
		const slugs = new HeadingSlugs();
		expect(slugs.slug('Usage')).toBe('usage');
		const tried = slugs.copy();
		expect(tried.slug('Usage')).toBe('usage-1');
		expect(slugs.slug('Usage')).toBe('usage-1');
		expect(tried.slug('Usage')).toBe('usage-2');
	});
});
