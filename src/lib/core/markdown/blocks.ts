/**
 * A Markdown file as the blocks GitHub draws, each with the lines of the file
 * it was written on (DESIGN 8.4), so a rendered block can be marked by the
 * diff's lines and can lead to them.
 *
 * The file is read as GitHub-flavoured Markdown by `marked`'s lexer, whose
 * top-level tokens, laid end to end, are the whole text: each token's lines
 * are counted from the newlines before it. Blank lines and link definitions
 * draw nothing, so they are no block. Raw HTML that opens an element that
 * holds Markdown and closes it further on, as `<details>` around Markdown
 * does, is one block with everything up to where it closes, so it is drawn
 * whole; one never closed is no such block.
 */
import { Marked, type Token } from 'marked';
import { lineNumberOf, type LineNumber } from '../line-number.tiny.ts';
import { footnoteExtension, numberFootnotes } from './footnotes.ts';

/** One block as drawn: its tokens, and the first and last line it was written on. */
export interface MarkdownBlock {
	readonly first: LineNumber;
	readonly last: LineNumber;
	readonly tokens: readonly Token[];
}

/**
 * Elements that hold Markdown across blank lines, as `<details>` around a
 * list does: only these keep a block of raw HTML open until they close. Any
 * other, such as `<p align="center">`, whose end tag may be left out, ends
 * with its HTML block at a blank line, as CommonMark says.
 */
const HOLDING_ELEMENTS: ReadonlySet<string> = new Set([
	'article',
	'aside',
	'blockquote',
	'center',
	'details',
	'div',
	'dl',
	'figure',
	'footer',
	'header',
	'main',
	'nav',
	'ol',
	'section',
	'table',
	'ul'
]);

/**
 * How many elements that hold Markdown a piece of raw HTML leaves open, less
 * those it closes; comments and every other element are passed over.
 */
export function openedElements(html: string): number {
	let depth = 0;
	const tags = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g;
	for (const tag of html.matchAll(tags)) {
		const [, closing, name, selfClosed] = tag;
		if (name === undefined || !HOLDING_ELEMENTS.has(name.toLowerCase())) continue;
		if (closing === '/') depth -= 1;
		else if (selfClosed !== '/') depth += 1;
	}
	return depth;
}

/** The text marked reads, from a file's lines: each line's carriage return taken out. */
export function markdownSource(lines: readonly string[]): string {
	// A carriage return anywhere would start a line of its own for marked, so
	// the blocks' lines would no longer be the file's: one ending a line goes,
	// and any other is read as a space.
	return lines.map((line) => line.replace(/\r$/, '').replaceAll('\r', ' ')).join('\n');
}

function newlines(text: string): number {
	let count = 0;
	for (const character of text) if (character === '\n') count += 1;
	return count;
}

const reader = new Marked({ gfm: true, breaks: false }).use(footnoteExtension());

/**
 * The tokens of GitHub-flavoured Markdown, as GitHub reads a file: no line
 * breaks of its own, and footnotes (`footnotes.ts`), numbered in the order
 * they are first referred to. Each fenced code block is given its number in
 * the file, from 0 in the order they are met (`fenceOf`), by which its
 * colours are asked for and found. Text that only looks like a footnote,
 * such as a definition whose label has a space, is its own text, never a
 * link to what it names.
 */
export function markdownTokens(source: string): Token[] {
	const tokens = reader.lexer(source);
	const all: Token[] = [];
	void reader.walkTokens(tokens, (token) => {
		all.push(token);
	});
	numberFootnotes(all);
	let fences = 0;
	for (const token of all) {
		if (token.type === 'def' && String(token['tag']).startsWith('^')) {
			const text = token.raw.replace(/\n+$/, '');
			Object.assign(token, {
				type: 'paragraph',
				text,
				tokens: [{ type: 'text', raw: text, text }]
			});
		} else if (token.type === 'link' && /\[\^[^\]]*\]$/.test(token.raw)) {
			Object.assign(token, { type: 'text', text: token.raw, tokens: undefined });
		} else if (token.type === 'code' && token['codeBlockStyle'] !== 'indented') {
			Object.assign(token, { fence: fences });
			fences += 1;
		}
	}
	return tokens;
}

/** A file's blocks, from its lines, in order. */
export function markdownBlocks(lines: readonly string[]): readonly MarkdownBlock[] {
	const tokens = markdownTokens(markdownSource(lines));
	const blocks: MarkdownBlock[] = [];
	/** Newlines before the token being read. */
	let before = 0;
	let group:
		| {
				first: number;
				last: number;
				tokens: Token[];
				open: number;
				/** Each drawn token alone, for when what it opened never closes. */
				alone: MarkdownBlock[];
		  }
		| undefined;
	for (const token of tokens) {
		const raw = token.raw;
		const leading = /^\n*/.exec(raw)?.[0].length ?? 0;
		const body = raw.slice(leading).replace(/\n+$/, '');
		const first = before + leading + 1;
		const last = first + newlines(body);
		before += newlines(raw);
		const draws = token.type !== 'space' && token.type !== 'def' && body !== '';
		if (group !== undefined) {
			group.tokens.push(token);
			if (draws) {
				group.last = last;
				group.alone.push(blockOf({ first, last, tokens: [token] }));
			}
			if (token.type === 'html') group.open += openedElements(raw);
			if (group.open <= 0) {
				blocks.push(blockOf(group));
				group = undefined;
			}
			continue;
		}
		if (!draws) continue;
		const open = token.type === 'html' ? openedElements(raw) : 0;
		const alone = blockOf({ first, last, tokens: [token] });
		if (open > 0) group = { first, last, tokens: [token], open, alone: [alone] };
		else blocks.push(alone);
	}
	// HTML that never closes holds nothing: its tokens are blocks of their own.
	if (group !== undefined) blocks.push(...group.alone);
	return blocks;
}

function blockOf(group: {
	readonly first: number;
	readonly last: number;
	readonly tokens: readonly Token[];
}): MarkdownBlock {
	return {
		first: lineNumberOf(group.first),
		last: lineNumberOf(Math.max(group.first, group.last)),
		tokens: group.tokens
	};
}
