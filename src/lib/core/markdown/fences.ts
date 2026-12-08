/**
 * The fenced code blocks of a Markdown file, coloured by the language their
 * fence names, as the diff's code is (DESIGN 8.3, 8.4). The daemon colours
 * each from the side it reads, and the page draws the colours on the block it
 * drew from the same lines: both find them by the same reading of the file
 * (`markdownTokens`), each by its number in the file.
 */
import { Marked, type Token } from 'marked';
import { languageOfFence, type Language } from '../highlight/language.ts';
import { markdownSource, markdownTokens } from './blocks.ts';

/**
 * The most fenced code blocks of one side that are coloured: the first 200;
 * any after them are drawn plain. A side is at most `MOST_MARKDOWN_BYTES`, so
 * this bounds how many files the highlighting worker is given for one file.
 */
export const MOST_FENCES_COLOURED = 200;

/** A fenced code block: its number in the file, from 0, and the language its fence names. */
export interface Fence {
	readonly fence: number;
	readonly language: Language | undefined;
	/** Its code, line by line, as it is drawn. */
	readonly lines: readonly string[];
}

/** The lines of a code block's text, as drawn: a newline at its end starts no line. */
export function fenceLines(text: string): string[] {
	return text.replace(/\n$/, '').split('\n');
}

/** A fenced code block's token as a fence, or undefined for any other token. */
export function fenceOf(token: Token): Fence | undefined {
	if (token.type !== 'code') return undefined;
	const fence: unknown = Reflect.get(token, 'fence');
	const lang: unknown = Reflect.get(token, 'lang');
	const text: unknown = Reflect.get(token, 'text');
	if (typeof fence !== 'number' || typeof text !== 'string') return undefined;
	return {
		fence,
		language: languageOfFence(typeof lang === 'string' ? lang : undefined),
		lines: fenceLines(text)
	};
}

const walker = new Marked();

/** The fenced code blocks among tokens and the tokens they hold, in order. */
export function fencesIn(tokens: readonly Token[]): Fence[] {
	const found: Fence[] = [];
	void walker.walkTokens([...tokens], (token) => {
		const fence = fenceOf(token);
		if (fence !== undefined) found.push(fence);
	});
	return found;
}

/** The fenced code blocks of a file read from its lines, in order, that name a language diff delver colours. */
export function colouredFences(lines: readonly string[]): readonly Fence[] {
	return fencesIn(markdownTokens(markdownSource(lines))).filter(
		(fence) => fence.language !== undefined && fence.fence < MOST_FENCES_COLOURED
	);
}
