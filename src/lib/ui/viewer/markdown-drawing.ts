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
 * the lines it lost is on its marker, and for every other block before
 * that lost lines and goes on in it (`RichBlock.joined`). Its words are not
 * marked then: they come from several blocks, and compared with one of them
 * the others' words would read as added.
 *
 * Footnotes are gathered at the end, under Footnotes, as GitHub draws them:
 * those of the side after the change in the order they are numbered, those
 * no reference names after them in their order in the file, and each
 * footnote the change removed after the one it followed in the rich diff
 * (`footnotesLast`). Each is still a block of its own lines, marked as any
 * block is.
 */
import type { MarkdownBlock } from '#lib/core/markdown/blocks.ts';
import { footnoteDefinitionOf } from '#lib/core/markdown/footnotes.ts';
import { HeadingSlugs } from '#lib/core/markdown/markdown-url.ts';
import type { RichBlock } from '#lib/core/markdown/rich-diff.ts';
import { NO_HTML, type SafeHtml } from '#lib/core/safe-html.tiny.ts';
import type { RenderContext, WordChange, markdownRenderer } from './markdown-render.ts';

export interface DrawnItem {
	readonly item: RichBlock;
	readonly html: SafeHtml;
	/** The blocks before whose lines it also stands for, those not drawn themselves, if any. */
	readonly standsFor: readonly MarkdownBlock[] | undefined;
	/** Whether it is the first footnote, which Footnotes is drawn above. */
	readonly firstFootnote: boolean;
}

/** The footnote a block is, if it is one alone. */
function footnoteOf(item: RichBlock): ReturnType<typeof footnoteDefinitionOf> {
	const [only, ...more] = item.block.tokens;
	return only === undefined || more.length > 0 ? undefined : footnoteDefinitionOf(only);
}

/**
 * The blocks in the order they are drawn: every block but footnotes as the
 * rich diff has them, then the footnotes, those after the change by their
 * numbers, those no reference names after them, and each one removed after
 * the footnote it followed; the number of blocks before the footnotes.
 */
export function footnotesLast(items: readonly RichBlock[]): {
	readonly items: readonly RichBlock[];
	readonly footnotesFrom: number;
} {
	const rest: RichBlock[] = [];
	/** Each footnote after the change with the removed ones that follow it; the first has none. */
	const groups: { readonly lead: RichBlock | undefined; readonly removed: RichBlock[] }[] = [
		{ lead: undefined, removed: [] }
	];
	for (const item of items) {
		const footnote = footnoteOf(item);
		if (footnote === undefined) rest.push(item);
		else if (item.side === 'new') groups.push({ lead: item, removed: [] });
		else groups.at(-1)?.removed.push(item);
	}
	const [first, ...led] = groups;
	const numberOf = (item: RichBlock | undefined): number =>
		(item === undefined ? undefined : footnoteOf(item)?.number) ?? Infinity;
	led.sort((a, b) => numberOf(a.lead) - numberOf(b.lead));
	const footnotes = [
		...(first?.removed ?? []),
		...led.flatMap(({ lead, removed }) => (lead === undefined ? removed : [lead, ...removed]))
	];
	return { items: [...rest, ...footnotes], footnotesFrom: rest.length };
}

/** What a block is drawn with, but the headings counted so far, which the drawing keeps. */
export type ContextOf = (item: RichBlock) => Omit<RenderContext, 'slugs'> | undefined;

export function drawnBlocks(
	renderer: ReturnType<typeof markdownRenderer>,
	inFileOrder: readonly RichBlock[],
	contextOf: ContextOf
): DrawnItem[] {
	const { items, footnotesFrom } = footnotesLast(inFileOrder);
	// First, which blocks after can be drawn with their words marked, on headings counted apart,
	// each with the words it changed and its HTML, kept for drawing it.
	const worded = new Map<MarkdownBlock, Worded>();
	for (const item of items) {
		const was = item.replaces;
		if (item.side !== 'new' || item.mark !== 'added' || was === undefined) continue;
		if (item.joined !== undefined) continue;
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
	let footnotesDrawn = false;
	for (const [index, item] of items.entries()) {
		if (item.side === 'old' && !drawnOld.has(item.block)) continue;
		const firstFootnote = index >= footnotesFrom && !footnotesDrawn;
		if (firstFootnote) footnotesDrawn = true;
		const standing = [
			...(item.replaces !== undefined && !drawnOld.has(item.replaces) ? [item.replaces] : []),
			...(item.joined ?? [])
		];
		const standsFor = standing.length === 0 ? undefined : standing;
		const context = contextOf(item);
		let html: SafeHtml | undefined;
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
				? NO_HTML
				: renderer.render(item.block.tokens, { ...context, slugs: slugs[item.side] });
		drawn.push({ item, html, standsFor, firstFootnote });
	}
	return drawn;
}

/** A block after drawn with its words marked, from the first pass. */
interface Worded {
	readonly change: WordChange;
	readonly html: SafeHtml;
	readonly replaces: MarkdownBlock;
}

const HEADING = /<h[1-6][\s>]/;
