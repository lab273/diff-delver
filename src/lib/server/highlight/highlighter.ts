/** The highlighting worker loads a parser and its query once per grammar.
 * It also handles fenced code and code inside markup, without asking the
 * repository index for declarations or retaining a file's syntax tree. */
import { readFile } from 'node:fs/promises';
import { Language as ParserLanguage, Parser, Query, type Node } from 'web-tree-sitter';
import { grammarOf, highlightingGrammar, type HighlightLanguage } from '#lib/core/code/grammars.ts';
import { languageOfFence, type Language } from '#lib/core/highlight/language.ts';
import { longestLineToColour } from '#lib/core/highlight/limits.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { grammarFilesFor } from '../code/grammar-files.ts';
import { colourRows, queryForPack, treeTokens } from '../code/tree-colours.ts';
import { colourQuery } from './queries.ts';

const files = grammarFilesFor(import.meta.url);
let runtime: Promise<void> | undefined;
export function prepareHighlighter(): Promise<void> {
	runtime ??= readFile(files.runtime).then((bytes) =>
		Parser.init({ wasmBinary: bytes, locateFile: () => files.runtime })
	);
	return runtime;
}

interface Engine {
	readonly parser: Parser;
	readonly query: Query;
}
const loaded = new Map<string, Promise<Engine>>();
function engine(language: HighlightLanguage): Promise<Engine> {
	const grammar = highlightingGrammar(language);
	const found = loaded.get(grammar.name);
	if (found) return found;
	const made = (async () => {
		await prepareHighlighter();
		const syntax = await ParserLanguage.load(await readFile(files.grammar(grammar)));
		const pack = language === 'markdown_inline' ? undefined : grammarOf(language);
		const query = new Query(
			syntax,
			pack ? queryForPack(syntax, pack.name) : colourQuery(syntax, grammar.name)
		);
		const parser = new Parser();
		parser.setLanguage(syntax);
		return { parser, query };
	})();
	loaded.set(grammar.name, made);
	void made.catch(() => loaded.delete(grammar.name));
	return made;
}

interface Embedded {
	readonly start: number;
	readonly end: number;
	readonly language: HighlightLanguage;
}

/** Keep only offsets across awaits so the outer tree can be freed first. */
function embedded(root: Node, language: HighlightLanguage): Embedded[] {
	const parts: Embedded[] = [];
	function add(node: Node, inner: HighlightLanguage | undefined) {
		if (inner && node.endIndex > node.startIndex)
			parts.push({ start: node.startIndex, end: node.endIndex, language: inner });
	}
	if (language === 'markdown') {
		for (const node of root.descendantsOfType(['code_fence_content', 'inline', 'html_block'])) {
			if (node.type === 'inline') {
				add(node, 'markdown_inline');
				continue;
			}
			if (node.type === 'html_block') {
				add(node, 'html');
				continue;
			}

			const info = node.parent?.namedChildren.find((child) => child.type === 'info_string');
			add(node, languageOfFence(info?.text));
		}
	} else if (language === 'svelte' || language === 'html' || language === 'vue') {
		for (const node of root.descendantsOfType(['raw_text', 'svelte_raw_text'])) {
			const parent = node.parent;
			if (parent?.type === 'script_element' || parent?.type === 'style_element') {
				const tag = parent.firstNamedChild?.text ?? '';
				const lang = /\slang\s*=\s*["']?([\w-]+)/i.exec(tag)?.[1];
				add(
					node,
					lang ? languageOfFence(lang) : parent.type === 'script_element' ? 'javascript' : 'css'
				);
			} else if (node.type === 'svelte_raw_text' || parent?.type === 'interpolation')
				add(node, 'typescript');
		}
	}
	return parts;
}

async function paint(
	source: string,
	language: HighlightLanguage,
	turn: () => void,
	depth: number
): Promise<Uint8Array> {
	const { parser, query } = await engine(language);
	turn();
	const tree = parser.parse(source);
	if (!tree) throw new Error('No syntax tree for ' + language);
	let tokens: Uint8Array;
	let parts: Embedded[];
	try {
		tokens = treeTokens(tree.rootNode, source, query);
		// A Markdown fence may itself contain markup with a script or style.
		parts = depth < 2 ? embedded(tree.rootNode, language) : [];
	} finally {
		tree.delete();
	}
	for (const { start, end, language: inner } of parts) {
		const child = await paint(source.slice(start, end), inner, turn, depth + 1);
		if (inner === 'markdown_inline') {
			// An unstyled part of a heading keeps its outer colour.
			for (const [offset, token] of child.entries())
				if (token !== 0) tokens[start + offset] = token;
		} else tokens.set(child, start);
	}
	return tokens;
}

export async function colourLines(
	lines: readonly LineText[],
	language: Language,
	turn: () => void = () => undefined
) {
	const tokens = await paint(lines.join('\n'), language, turn, 0);
	return colourRows(tokens, lines, longestLineToColour(language));
}
