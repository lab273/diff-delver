/**
 * A changed Markdown file's blocks as drawn (DESIGN 8.4), in a document of
 * jsdom's: headings get their ids in the order they are drawn, and a block
 * stands for the block removed it was paired with whenever that is not
 * drawn itself.
 */
import fc from 'fast-check';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { markdownBlocks } from '#lib/core/markdown/blocks.ts';
import { richDiff, type MarkdownSide } from '#lib/core/markdown/rich-diff.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { drawnBlocks, type ContextOf } from './markdown-drawing.ts';
import { markdownRenderer } from './markdown-render.ts';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
const renderer = markdownRenderer(window);

function side(lines: readonly string[], changed: readonly number[]): MarkdownSide {
	return { lines, blocks: markdownBlocks(lines), changed: (line) => changed.includes(line) };
}

const contextOf: ContextOf = (item) => {
	const filePath = parseRepoPath('README.md');
	if (!filePath.ok) return undefined;
	return {
		filePath: filePath.value,
		pictureAddress: (path) => `/image?path=${path}`,
		fileAddress: (path) => `/file?path=${path}`,
		headingId: item.mark === 'removed' ? undefined : (slug) => `markdown-1:${slug}`,
		footnoteId: item.mark === 'removed' ? undefined : (name) => `markdown-1:${name}`
	};
};

function drawn(before: MarkdownSide, after: MarkdownSide) {
	return drawnBlocks(renderer, richDiff(before, after), contextOf);
}

describe('a changed Markdown file drawn', () => {
	it('gives headings that read the same their ids in the order they are drawn', () => {
		const blocks = drawn(
			side(['Intro.', '', '## Usage old'], [3]),
			side(['Intro.', '', '> ## Usage', '', '## Usage'], [3, 4, 5])
		);
		const html = blocks.map((b) => b.html).join('');
		const fragment = window.document.createRange().createContextualFragment(html);
		expect([...fragment.querySelectorAll('[id]')].map((h) => h.id)).toEqual([
			'markdown-1:usage',
			'markdown-1:usage-1'
		]);
		expect(fragment.querySelector('h2 del.word-removed')?.textContent).toContain('old');
		// The heading removed is drawn as the heading it became, not on its own.
		expect(
			blocks.map((b) => [b.item.side, b.item.block.first, b.standsFor?.map((s) => s.first)])
		).toEqual([
			['new', 1, undefined],
			['new', 3, undefined],
			['new', 5, [3]]
		]);
	});

	it('has a block that only lost lines stand for what it was', () => {
		const blocks = drawn(side(['- a', '- b', '- c'], [2]), side(['- a', '- c'], []));
		expect(blocks.map((b) => [b.item.mark, b.standsFor?.map((s) => s.first)])).toEqual([
			['lines-removed', [1]]
		]);
	});

	it('draws a block removed on its own when the words of what took its place cannot be marked', () => {
		const blocks = drawn(
			side(['The cat sat quietly on the warm mat.'], [1]),
			side(['A dog ran far across a wide open field today.'], [1])
		);
		expect(blocks.map((b) => [b.item.side, b.standsFor?.map((s) => s.first)])).toEqual([
			['old', undefined],
			['new', undefined]
		]);
	});

	it('draws a block removed when another removed block took the block it became', () => {
		const items = richDiff(
			side(['## Install', '', '## Usage'], [1, 3]),
			side(['## Intro', '', '## Install now'], [1, 3])
		);
		const blocks = drawnBlocks(renderer, items, contextOf);
		expect(blocks.map((b) => [b.item.side, b.item.block.first])).toContainEqual(['old', 3]);
	});

	it('has a block that two blocks which lost lines go on in stand for both, its words unmarked', () => {
		// Two paragraphs joined, each losing a line.
		const paragraphs = drawn(
			side(['Tea is hot.', 'Gone one.', '', 'Gone two.', 'Cake is sweet.'], [2, 3, 4]),
			side(['Tea is hot.', 'Cake is sweet.'], [])
		);
		expect(
			paragraphs.map((b) => [b.item.side, b.item.mark, b.standsFor?.map((s) => s.first)])
		).toEqual([['new', 'lines-removed', [1, 4]]]);
		// Two lists joined into one that also gained an item, the paragraph between them removed:
		// compared with only the first, the second's items would read as added, so no words are marked.
		const lists = drawn(
			side(['- tea', '- gone', '', 'Text.', '', '- cake', '- gone too'], [2, 3, 4, 5, 7]),
			side(['- tea', '- cake', '- new'], [3])
		);
		expect(lists.map((b) => [b.item.side, b.item.mark, b.standsFor?.map((s) => s.first)])).toEqual([
			['new', 'added', [1, 6]],
			['old', 'removed', undefined]
		]);
		expect(lists[0]?.html).not.toContain('word-');
	});

	it('has a block of another kind that gained lines stand for the block that lost lines into it', () => {
		const items = richDiff(
			side(['- tea', '', 'Cake is sweet.', 'Gone.'], [2, 4]),
			side(['- tea', 'Cake is sweet.', '- new'], [3])
		);
		expect(
			items.map((d) => [
				d.side,
				d.block.first,
				d.block.tokens[0]?.type,
				d.mark,
				d.replaces?.first,
				d.joined?.map((b) => b.first)
			])
		).toEqual([['new', 1, 'list', 'added', undefined, [3]]]);
		const blocks = drawnBlocks(renderer, items, contextOf);
		expect(blocks.map((b) => b.standsFor?.map((s) => s.first))).toEqual([[3]]);
	});

	it('draws a block as removed when none of its lines left is in a block after', () => {
		const blocks = drawn(
			side(['Intro.', '[x]: http://a', 'Gone.'], [1, 3]),
			side(['[x]: http://a'], [])
		);
		expect(blocks.map((b) => [b.item.side, b.item.block.first, b.item.mark])).toEqual([
			['old', 1, 'removed']
		]);
	});

	it('finds what a block became by the first of its lines left that is in a block after', () => {
		const blocks = drawn(
			side(['Gone.', '[x]: http://a', 'Tea is hot.'], [1]),
			side(['[x]: http://a', 'Tea is hot.'], [])
		);
		expect(
			blocks.map((b) => [
				b.item.side,
				b.item.block.first,
				b.item.mark,
				b.standsFor?.map((s) => s.first)
			])
		).toEqual([['new', 2, 'lines-removed', [1]]]);
	});

	it('draws every block after once, and every block before that lost lines or stands for it', () => {
		const words = ['tea', 'cake', 'shop', 'open', 'daily', 'pay', 'here'];
		const sentence = (most: number) =>
			fc
				.array(fc.constantFrom(...words), { minLength: 1, maxLength: most })
				.map((w) => `${w.join(' ')}.`);
		const block = fc.oneof(
			fc
				.array(fc.constantFrom(...words), { minLength: 1, maxLength: 3 })
				.map((w) => [`## ${w.join(' ')}`]),
			sentence(6).map((line) => [line]),
			// A paragraph on more than one line, and a list of more than one item, can lose some.
			{ arbitrary: fc.array(sentence(3), { minLength: 2, maxLength: 3 }), weight: 3 },
			fc.array(fc.constantFrom('- tea', '- cake', '- shop'), { minLength: 1, maxLength: 3 })
		);
		const file = fc
			.array(block, { maxLength: 8 })
			.map((blocks) => blocks.flatMap((lines) => [...lines, '']));
		// The side after keeps some of the lines before, blank ones among them, so blocks join and
		// split, and puts new lines in, each marked as the diff marks them.
		const added = fc.constantFrom('', 'new words.', '- new', '## new', '[x]: http://a');
		const change = file.chain((before) =>
			fc.record({
				before: fc.constant(before),
				kept: fc.array(fc.boolean(), { minLength: before.length, maxLength: before.length }),
				put: fc.array(fc.array(added, { maxLength: 2 }), {
					minLength: before.length + 1,
					maxLength: before.length + 1
				})
			})
		);
		fc.assert(
			fc.property(change, ({ before, kept, put }) => {
				const after: string[] = [];
				const newChanged: number[] = [];
				const oldChanged: number[] = [];
				const add = (lines: readonly string[]) => {
					for (const line of lines) {
						after.push(line);
						newChanged.push(after.length);
					}
				};
				before.forEach((line, index) => {
					add(put[index] ?? []);
					if (kept[index] === true) after.push(line);
					else oldChanged.push(index + 1);
				});
				add(put[before.length] ?? []);
				const oldSide = side(before, oldChanged);
				const items = richDiff(oldSide, side(after, newChanged));
				const blocks = drawnBlocks(renderer, items, contextOf);
				const drawnNew = blocks.filter((b) => b.item.side === 'new').map((b) => b.item.block);
				expect(drawnNew.map((b) => b.first)).toEqual(markdownBlocks(after).map((b) => b.first));
				// Every block before with a line deleted is drawn, or stood for by exactly one block.
				for (const was of oldSide.blocks) {
					let lost = false;
					for (let line: number = was.first; line <= was.last; line += 1) {
						if (oldChanged.includes(line) && (before[line - 1] ?? '').trim() !== '') lost = true;
					}
					if (!lost) continue;
					const drawnOld = blocks.filter((b) => b.item.side === 'old' && b.item.block === was);
					const standing = blocks.filter((b) => b.standsFor?.includes(was) === true);
					expect(drawnOld.length + standing.length).toBe(1);
				}
			}),
			// Enough that blocks of each kind join, and still within an integration test's time.
			{ numRuns: 300 }
		);
	});
});

describe('footnotes drawn', () => {
	it('gathers them at the end, by their numbers, each removed one after the one it followed', () => {
		const before = [
			'See[^b] and[^a] and[^gone].',
			'',
			'[^a]: Alpha.',
			'[^gone]: Gone.',
			'[^b]: Beta.'
		];
		const after = [
			'See[^b] and[^a].',
			'',
			'[^a]: Alpha.',
			'[^b]: Beta.',
			'[^lone]: Never referred to.',
			'',
			'The end.'
		];
		const blocks = drawn(side(before, [1, 4]), side(after, [1, 5, 6, 7]));
		expect(
			blocks.map(({ item, firstFootnote }) => [
				item.side,
				item.block.first,
				item.mark,
				firstFootnote
			])
		).toEqual([
			['new', 1, 'added', false],
			['new', 7, 'added', false],
			['new', 4, 'none', true],
			['new', 3, 'none', false],
			['old', 4, 'removed', false],
			['new', 5, 'added', false]
		]);
	});
	it('marks a reworded footnote’s words, never its way back to its reference', () => {
		const blocks = drawn(
			side(['See[^a].', '', '[^a]: Alpha old.'], [3]),
			side(['See[^a].', '', '[^a]: Alpha new.'], [3])
		);
		const footnote = blocks.find(({ item }) => item.side === 'new' && item.block.first === 3);
		const fragment = window.document.createRange().createContextualFragment(footnote?.html ?? '');
		const marked = (kind: string) =>
			[...fragment.querySelectorAll(`.word-${kind}`)].map((m) => m.textContent.trim());
		expect(marked('added')).toEqual(['(added: new)']);
		expect(marked('removed')).toEqual(['(removed: old)']);
		const back = fragment.querySelector('a.footnote-back');
		expect(back?.getAttribute('aria-label')).toBe('Back to reference 1');
		expect(back?.querySelector('.word-added, .word-removed')).toBeNull();
		expect(back?.closest('.word-added, .word-removed')).toBeNull();
	});
});
