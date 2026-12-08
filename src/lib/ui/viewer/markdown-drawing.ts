/**
 * The blocks of a changed Markdown file as the page draws them (DESIGN 8.4),
 * each with its HTML and the block removed it stands for, from the rich
 * diff (`core/markdown/rich-diff.ts`) and the renderer (`markdown-render.ts`).
 *
 * A block added that took a removed block's place is drawn with the words
 * it added and removed marked, where they can be, and the block removed is
 * then left out. Whether they can be is found first, on headings counted
 * apart, so the HTML of every block is made in the order it is drawn, and
 * two headings that read the same get their ids in that order.
 *
 * A block added stands for the block removed it was paired with whenever
 * that block is not drawn on its own, words marked or not, so what is on
 * the lines it lost is on its marker.
 */
import type { MarkdownBlock } from '#lib/core/markdown/blocks.ts';
import { HeadingSlugs } from '#lib/core/markdown/markdown-url.ts';
import type { RichBlock } from '#lib/core/markdown/rich-diff.ts';
import type { RenderContext, WordChange, markdownRenderer } from './markdown-render.ts';

export interface DrawnItem {
	readonly item: RichBlock;
	readonly html: string;
	/** The block removed whose lines it also stands for, when that is not drawn itself. */
	readonly standsFor: MarkdownBlock | undefined;
}

/** What a block is drawn with, but the headings counted so far, which the drawing keeps. */
export type ContextOf = (item: RichBlock) => Omit<RenderContext, 'slugs'> | undefined;

export function drawnBlocks(
	renderer: ReturnType<typeof markdownRenderer>,
	items: readonly RichBlock[],
	contextOf: ContextOf
): DrawnItem[] {
	// First, which blocks after can be drawn with their words marked, on headings counted apart,
	// each with the words it changed and its HTML, kept for drawing it.
	const worded = new Map<MarkdownBlock, Worded>();
	for (const item of items) {
		const was = item.replaces;
		if (item.side !== 'new' || item.mark !== 'added' || was === undefined) continue;
		if (item.block.tokens[0]?.type === 'code') continue;
		const removed = contextOf({ side: 'old', block: was, mark: 'removed' });
		const added = contextOf(item);
		if (removed === undefined || added === undefined) continue;
		const compared = renderer.compareChanged(
			{ tokens: was.tokens, context: { ...removed, slugs: new HeadingSlugs() } },
			{ tokens: item.block.tokens, context: { ...added, slugs: new HeadingSlugs() } }
		);
		if (compared !== undefined) worded.set(item.block, { ...compared, replaces: was });
	}
	/** Whether a block before is drawn as the block it became, and so not on its own. */
	const drawnAsBecome = (item: RichBlock): boolean =>
		item.becomes !== undefined && worded.get(item.becomes)?.replaces === item.block;
	const drawnOld = new Set<MarkdownBlock>();
	for (const item of items) {
		if (item.side === 'old' && !drawnAsBecome(item)) drawnOld.add(item.block);
	}

	// Then every block, in order, its headings counted as it is drawn.
	const slugs = { old: new HeadingSlugs(), new: new HeadingSlugs() };
	const drawn: DrawnItem[] = [];
	for (const item of items) {
		if (item.side === 'old' && !drawnOld.has(item.block)) continue;
		const standsFor =
			item.replaces !== undefined && !drawnOld.has(item.replaces) ? item.replaces : undefined;
		const context = contextOf(item);
		let html: string | undefined;
		const words = worded.get(item.block);
		if (words !== undefined && context !== undefined) {
			// Its HTML is the same unless it has a heading, whose id counts the headings drawn before it.
			if (!HEADING.test(words.html)) html = words.html;
			else {
				const counted = slugs.new.copy();
				html = renderer.renderMarked(
					item.block.tokens,
					{ ...context, slugs: counted },
					words.change
				);
				if (html !== undefined) slugs.new = counted;
			}
		}
		html ??=
			context === undefined
				? ''
				: renderer.render(item.block.tokens, { ...context, slugs: slugs[item.side] });
		drawn.push({ item, html, standsFor });
	}
	return drawn;
}

/** A block after drawn with its words marked, from the first pass. */
interface Worded {
	readonly change: WordChange;
	readonly html: string;
	readonly replaces: MarkdownBlock;
}

const HEADING = /<h[1-6][\s>]/;
