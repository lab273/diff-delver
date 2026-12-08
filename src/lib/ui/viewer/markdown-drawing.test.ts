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
		expect(blocks.map((b) => [b.item.side, b.item.block.first, b.standsFor?.first])).toEqual([
			['new', 1, undefined],
			['new', 3, undefined],
			['new', 5, 3]
		]);
	});

	it('has a block that only lost lines stand for what it was', () => {
		const blocks = drawn(side(['- a', '- b', '- c'], [2]), side(['- a', '- c'], []));
		expect(blocks.map((b) => [b.item.mark, b.standsFor?.first])).toEqual([['lines-removed', 1]]);
	});

	it('draws a block removed on its own when the words of what took its place cannot be marked', () => {
		const blocks = drawn(
			side(['The cat sat quietly on the warm mat.'], [1]),
			side(['A dog ran far across a wide open field today.'], [1])
		);
		expect(blocks.map((b) => [b.item.side, b.standsFor?.first])).toEqual([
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

	it('draws every block after once, and every block removed or the block it became', () => {
		const words = ['tea', 'cake', 'shop', 'open', 'daily', 'pay', 'here'];
		const block = fc.oneof(
			fc
				.array(fc.constantFrom(...words), { minLength: 1, maxLength: 3 })
				.map((w) => `## ${w.join(' ')}`),
			fc
				.array(fc.constantFrom(...words), { minLength: 1, maxLength: 6 })
				.map((w) => `${w.join(' ')}.`),
			fc.constantFrom('- tea', '- cake', '- shop')
		);
		const file = fc.array(block, { maxLength: 8 }).map((blocks) => blocks.flatMap((b) => [b, '']));
		fc.assert(
			fc.property(file, file, (before, after) => {
				const [oldChanged, newChanged] = changedLines(before, after);
				const items = richDiff(side(before, oldChanged), side(after, newChanged));
				const blocks = drawnBlocks(renderer, items, contextOf);
				const drawnNew = blocks.filter((b) => b.item.side === 'new').map((b) => b.item.block);
				expect(drawnNew.map((b) => b.first)).toEqual(markdownBlocks(after).map((b) => b.first));
				for (const item of items) {
					if (item.side !== 'old') continue;
					if (blocks.some((b) => b.item === item)) continue;
					const standing = blocks.filter((b) => b.item.replaces === item.block);
					expect(standing).toHaveLength(1);
					expect(standing[0]?.standsFor).toBe(item.block);
				}
			})
		);
	});
});

/** The lines of each side a line diff, by their longest common run, deletes and adds. */
function changedLines(before: readonly string[], after: readonly string[]): [number[], number[]] {
	const n = before.length;
	const m = after.length;
	const longest = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
	for (let i = n - 1; i >= 0; i -= 1) {
		for (let j = m - 1; j >= 0; j -= 1) {
			const row = longest[i];
			if (row === undefined) continue;
			row[j] =
				before[i] === after[j]
					? (longest[i + 1]?.[j + 1] ?? 0) + 1
					: Math.max(longest[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
		}
	}
	const removed: number[] = [];
	const added: number[] = [];
	let i = 0;
	let j = 0;
	while (i < n || j < m) {
		if (i < n && j < m && before[i] === after[j]) {
			i += 1;
			j += 1;
		} else if (j < m && (i >= n || (longest[i]?.[j + 1] ?? 0) >= (longest[i + 1]?.[j] ?? 0))) {
			added.push(j + 1);
			j += 1;
		} else {
			removed.push(i + 1);
			i += 1;
		}
	}
	return [removed, added];
}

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
