/**
 * A Markdown file's blocks as the HTML the page draws (DESIGN 8.4): read as
 * GitHub-flavoured Markdown by `marked`, with the file's own HTML kept only
 * within a safe subset by DOMPurify, and then every address made safe in a
 * document of its own, which loads nothing, before any of it reaches the page.
 *
 * - No `style`, `id`, `class`, event handler or `data-` attribute of the
 *   file's survives, and no element outside `ALLOWED_TAGS`.
 * - A picture of the repository is read through diff delver's image route, by
 *   its path in the same side of the same version; any other picture is never
 *   loaded, and is drawn as a small box with its words and where it is.
 * - A link to a file of the repository opens it in the file reader; one to a
 *   heading of the file goes to it, whose id is in a space of its own; any
 *   other opens in a new tab, with nothing of the page passed to it.
 *
 * Unlike the agent's prose (`agent-markdown.ts`), whose links and pictures go
 * nowhere on purpose, this is the author's file drawn as GitHub draws it.
 */
import createDOMPurify, { type WindowLike } from 'dompurify';
import { Marked, type Token } from 'marked';
import { escapedRepoPath, type EscapedPath } from '#lib/core/path-bytes.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { wordDiff, wordTokens, type WordStep } from '#lib/core/markdown/word-diff.ts';
import {
	pictureProblem,
	resolveMarkdownUrl,
	type HeadingSlugs
} from '#lib/core/markdown/markdown-url.ts';

/** The elements of the file's own HTML that are kept, as GitHub keeps them. */
export const ALLOWED_TAGS: readonly string[] = [
	'a',
	'abbr',
	'b',
	'bdi',
	'bdo',
	'blockquote',
	'br',
	'caption',
	'cite',
	'code',
	'col',
	'colgroup',
	'dd',
	'del',
	'details',
	'dfn',
	'div',
	'dl',
	'dt',
	'em',
	'figcaption',
	'figure',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'hr',
	'i',
	'img',
	'input',
	'ins',
	'kbd',
	'li',
	'mark',
	'ol',
	'p',
	'picture',
	'pre',
	'q',
	'rp',
	'rt',
	'ruby',
	's',
	'samp',
	'small',
	'span',
	'strike',
	'strong',
	'sub',
	'summary',
	'sup',
	'table',
	'tbody',
	'td',
	'tfoot',
	'th',
	'thead',
	'time',
	'tr',
	'tt',
	'u',
	'ul',
	'var',
	'wbr'
];

/**
 * The attributes kept. `href` and `src` only reach the page once made safe
 * below; `srcset` is not kept, so a `<picture>` draws its `<img>`.
 */
export const ALLOWED_ATTR: readonly string[] = [
	'abbr',
	'align',
	'alt',
	'checked',
	'colspan',
	'datetime',
	'dir',
	'disabled',
	'height',
	'href',
	'lang',
	'open',
	'reversed',
	'rowspan',
	'scope',
	'span',
	'src',
	'start',
	'title',
	'type',
	'width'
];

/** What a block is drawn for: the side's own path, and how its addresses are made. */
export interface RenderContext {
	/** The path of the file on the side the block was written on. */
	readonly filePath: RepoPath;
	/** The address of a picture of the same side and version, by its path. */
	readonly pictureAddress: (path: RepoPath) => string;
	/** The page's address of a file of the repository in the file reader. */
	readonly fileAddress: (path: EscapedPath, line: LineNumber | undefined) => string;
	/**
	 * The id of a heading, by its slug, in a space of its own on the page, or
	 * undefined for headings that are no link's target, as a removed block's.
	 */
	readonly headingId: ((slug: string) => string) | undefined;
	/** The headings of the file drawn so far, so two that read the same get different ids. */
	readonly slugs: HeadingSlugs;
}

/** Marks the page reads on what it drew, to answer a press. */
export const MARKS = {
	/** On a link to a file of the repository: its path in the escaped form, and the line. */
	file: 'data-file',
	line: 'data-line',
	/** On a link to a heading: the heading's id. */
	heading: 'data-heading',
	/** On a picture of the repository: its words, for when it cannot be shown. */
	picture: 'data-picture'
} as const;

const markdown = new Marked({ async: false, gfm: true, breaks: false });

/** Makes the renderer for a window, the page's or, in tests, one of their own. */
export function markdownRenderer(window: WindowLike & { readonly document: Document }) {
	const purify = createDOMPurify(window);
	const draw = (tokens: readonly Token[], context: RenderContext): HTMLElement => {
		let html: string;
		try {
			html = markdown.parser([...tokens]);
		} catch {
			html = '';
		}
		const clean = purify.sanitize(html, {
			ALLOWED_TAGS: [...ALLOWED_TAGS],
			ALLOWED_ATTR: [...ALLOWED_ATTR],
			ALLOW_DATA_ATTR: false,
			ALLOW_ARIA_ATTR: false,
			ALLOW_UNKNOWN_PROTOCOLS: false,
			RETURN_TRUSTED_TYPE: false
		});
		// A document of its own, which loads nothing and runs nothing, for making the addresses safe.
		const inert = window.document.implementation.createHTMLDocument('');
		const body = inert.body;
		body.innerHTML = clean;
		madeSafe(inert, body, context);
		return body;
	};
	return {
		/** A block's HTML. */
		render: (tokens: readonly Token[], context: RenderContext): string =>
			draw(tokens, context).innerHTML,
		/**
		 * A block that took a removed block's place, with the words it added
		 * marked and the words removed shown where they were, and the words it
		 * changed, which `renderMarked` marks again; undefined when the two are
		 * too different to mark word by word.
		 */
		compareChanged: (
			before: { readonly tokens: readonly Token[]; readonly context: RenderContext },
			after: { readonly tokens: readonly Token[]; readonly context: RenderContext }
		): { readonly change: WordChange; readonly html: string } | undefined => {
			const body = draw(after.tokens, after.context);
			const change = wordChange(draw(before.tokens, before.context), body);
			if (change === undefined) return undefined;
			applyWords(change, body);
			return { change, html: body.innerHTML };
		},
		/** The block drawn again, as for other headings counted, with the words found before marked. */
		renderMarked: (
			tokens: readonly Token[],
			context: RenderContext,
			change: WordChange
		): string | undefined => {
			const body = draw(tokens, context);
			return applyWords(change, body) ? body.innerHTML : undefined;
		}
	};
}

/** Classes of the marks on words, which the page's styles colour. */
export const WORD_MARKS = { added: 'word-added', removed: 'word-removed' } as const;

interface PlacedToken {
	readonly text: string;
	readonly node: Node;
	readonly start: number;
	readonly end: number;
}

/**
 * The words of a block's text, each in the text node it is in, so no word
 * crosses an element. Text of white space alone, as between a list's items,
 * is passed over.
 */
function placedTokens(body: HTMLElement): PlacedToken[] {
	const tokens: PlacedToken[] = [];
	const walker = body.ownerDocument.createTreeWalker(body, SHOW_TEXT);
	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const data = node.textContent ?? '';
		if (data.trim() === '') continue;
		let at = 0;
		for (const text of wordTokens(data)) {
			tokens.push({ text, node, start: at, end: at + text.length });
			at += text.length;
		}
	}
	return tokens;
}

/** `NodeFilter.SHOW_TEXT`, which a test's window may not have as a global. */
const SHOW_TEXT = 4;

/** What is done to one text node: ranges of it marked added, and words removed put in at a place. */
interface NodeMarks {
	readonly added: [number, number][];
	readonly removed: { readonly at: number; readonly text: string }[];
}

/** The words of a block before, and the steps from them to the words of the block after. */
export interface WordChange {
	readonly old: readonly string[];
	readonly now: readonly string[];
	readonly steps: readonly WordStep[];
}

/** The words two blocks differ by, or undefined when they are too different to mark word by word. */
function wordChange(before: HTMLElement, after: HTMLElement): WordChange | undefined {
	const old = placedTokens(before).map((t) => t.text);
	const now = placedTokens(after).map((t) => t.text);
	const steps = wordDiff(old, now);
	return steps === undefined ? undefined : { old, now, steps };
}

/**
 * Marks in the block after the words it added, and puts the words the block
 * before had and it has not where they were, as text; false, changing
 * nothing, when its words are not those the change was found on.
 */
function applyWords(change: WordChange, after: HTMLElement): boolean {
	const old = change.old;
	const now = placedTokens(after);
	if (now.length !== change.now.length || now.some((t, at) => t.text !== change.now[at]))
		return false;
	const steps = change.steps;
	const marks = new Map<Node, NodeMarks>();
	const marksOf = (node: Node): NodeMarks => {
		const found = marks.get(node);
		if (found !== undefined) return found;
		const made: NodeMarks = { added: [], removed: [] };
		marks.set(node, made);
		return made;
	};
	let removed = '';
	let last: PlacedToken | undefined;
	const putRemoved = (node: Node, at: number): void => {
		if (removed === '') return;
		marksOf(node).removed.push({ at, text: removed });
		removed = '';
	};
	/** Words removed after the element they followed, put there once the text is marked. */
	const afterElements: { readonly element: Element; readonly text: string }[] = [];
	/** Puts the words removed after the token they followed, outside every element it is in that the next is not. */
	const putAfter = (previous: PlacedToken, next: PlacedToken | undefined): void => {
		if (removed === '') return;
		const outside = outermostAround(previous.node, next?.node, after);
		if (outside === undefined) putRemoved(previous.node, previous.end);
		else {
			afterElements.push({ element: outside, text: removed });
			removed = '';
		}
	};
	for (const step of steps) {
		if (step.kind === 'removed') {
			removed += old[step.old] ?? '';
			continue;
		}
		const token = now[step.new];
		if (token === undefined) continue;
		if (step.kind === 'added') {
			putRemoved(token.node, token.start);
			const ranges = marksOf(token.node).added;
			const previous = ranges.at(-1);
			if (previous !== undefined && previous[1] === token.start) previous[1] = token.end;
			else ranges.push([token.start, token.end]);
		} else if (last === undefined) putRemoved(token.node, token.start);
		else putAfter(last, token);
		last = token;
	}
	if (removed !== '') {
		if (last !== undefined) putAfter(last, undefined);
		else {
			const into = after.firstElementChild ?? after;
			into.append(wordMark(after.ownerDocument, 'removed', removed));
		}
	}
	const document = after.ownerDocument;
	for (const [node, { added, removed: words }] of marks) {
		const data = node.textContent ?? '';
		const fragment = document.createDocumentFragment();
		let at = 0;
		let next = 0;
		for (const [start, end] of added) {
			for (; next < words.length && (words[next]?.at ?? 0) <= start; next += 1) {
				const word = words[next];
				if (word === undefined) continue;
				fragment.append(data.slice(at, word.at), wordMark(document, 'removed', word.text));
				at = word.at;
			}
			fragment.append(data.slice(at, start), wordMark(document, 'added', data.slice(start, end)));
			at = end;
		}
		for (const word of words.slice(next)) {
			fragment.append(data.slice(at, word.at), wordMark(document, 'removed', word.text));
			at = word.at;
		}
		fragment.append(data.slice(at));
		node.parentNode?.replaceChild(fragment, node);
	}
	const placedAfter = new Map<Element, Element>();
	for (const { element, text } of afterElements) {
		const mark = wordMark(document, 'removed', text);
		(placedAfter.get(element) ?? element).after(mark);
		placedAfter.set(element, mark);
	}
	return true;
}

/** Elements words sit within, which words removed after them are kept out of. */
const INLINE = new Set([
	'A',
	'ABBR',
	'B',
	'BDI',
	'BDO',
	'CITE',
	'CODE',
	'DEL',
	'DFN',
	'EM',
	'I',
	'INS',
	'KBD',
	'MARK',
	'Q',
	'S',
	'SAMP',
	'SMALL',
	'SPAN',
	'STRIKE',
	'STRONG',
	'SUB',
	'SUP',
	'TIME',
	'TT',
	'U',
	'VAR'
]);

/**
 * The outermost element of words, such as a link or code, that holds the
 * node and not the next one, within the block; undefined when the node is
 * in none, so words removed after it go straight after its text.
 */
function outermostAround(node: Node, next: Node | undefined, within: Element): Element | undefined {
	let outside: Element | undefined;
	for (
		let parent = node.parentElement;
		parent !== null && parent !== within;
		parent = parent.parentElement
	) {
		if (!INLINE.has(parent.tagName) || (next !== undefined && parent.contains(next))) break;
		outside = parent;
	}
	return outside;
}

/**
 * Words marked added or removed, with what a screen reader says of them in
 * words, since the colours say it only to the eye.
 */
function wordMark(document: Document, kind: 'added' | 'removed', text: string): Element {
	const mark = document.createElement(kind === 'added' ? 'ins' : 'del');
	mark.setAttribute('class', WORD_MARKS[kind]);
	const opening = document.createElement('span');
	opening.setAttribute('class', 'visually-hidden');
	opening.textContent = ` (${kind}: `;
	const closing = document.createElement('span');
	closing.setAttribute('class', 'visually-hidden');
	closing.textContent = ') ';
	mark.append(opening, text, closing);
	return mark;
}

function madeSafe(inert: Document, body: HTMLElement, context: RenderContext): void {
	// Only a task list's tick box is kept, ticked or not, which nothing can change.
	for (const input of body.querySelectorAll('input')) {
		if (input.getAttribute('type') !== 'checkbox') {
			input.remove();
			continue;
		}
		for (const name of input.getAttributeNames()) {
			if (name !== 'type' && name !== 'checked') input.removeAttribute(name);
		}
		input.setAttribute('disabled', '');
	}
	for (const heading of body.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
		const slug = context.slugs.slug(heading.textContent);
		if (context.headingId !== undefined) {
			heading.setAttribute('id', context.headingId(slug));
			heading.setAttribute('tabindex', '-1');
		}
	}
	for (const link of body.querySelectorAll('a')) {
		const href = link.getAttribute('href');
		link.removeAttribute('href');
		if (href === null) continue;
		const target = resolveMarkdownUrl(href, context.filePath);
		switch (target.kind) {
			case 'heading':
				if (context.headingId !== undefined) {
					const id = context.headingId(target.slug);
					link.setAttribute('href', `#${id}`);
					link.setAttribute(MARKS.heading, id);
				}
				break;
			case 'repository': {
				const escaped = escapedRepoPath(target.path);
				link.setAttribute('href', context.fileAddress(escaped, target.line));
				link.setAttribute(MARKS.file, escaped);
				if (target.line !== undefined) link.setAttribute(MARKS.line, String(target.line));
				break;
			}
			case 'web':
				link.setAttribute('href', target.address);
				link.setAttribute('target', '_blank');
				link.setAttribute('rel', 'noopener noreferrer external');
				break;
			case 'embedded':
			case 'refused':
				break;
		}
	}
	for (const picture of body.querySelectorAll('img')) {
		const src = picture.getAttribute('src') ?? '';
		const words = (picture.getAttribute('alt') ?? '').trim();
		picture.removeAttribute('src');
		const target = resolveMarkdownUrl(src, context.filePath);
		switch (target.kind) {
			case 'repository':
				picture.setAttribute('src', context.pictureAddress(target.path));
				picture.setAttribute(MARKS.picture, words);
				picture.setAttribute('loading', 'lazy');
				break;
			case 'web':
				picture.replaceWith(pictureBox(inert, picture, words, target.host, target.address));
				break;
			case 'embedded':
				picture.replaceWith(pictureBox(inert, picture, words, 'held in the file', undefined));
				break;
			case 'heading':
			case 'refused':
				picture.replaceWith(
					missingPicture(
						inert,
						words,
						pictureProblem(target.kind === 'refused' ? target.why : 'folder')
					)
				);
				break;
		}
	}
}

/**
 * The box drawn in place of a picture that is not loaded: its words and where
 * it is, a link that opens it in a new tab, unless it is already in a link.
 */
function pictureBox(
	inert: Document,
	picture: Element,
	words: string,
	where: string,
	address: string | undefined
): Element {
	const inLink = picture.closest('a') !== null;
	const box = inert.createElement(address === undefined || inLink ? 'span' : 'a');
	box.setAttribute('class', 'picture-box');
	if (box.tagName === 'A' && address !== undefined) {
		box.setAttribute('href', address);
		box.setAttribute('target', '_blank');
		box.setAttribute('rel', 'noopener noreferrer external');
	}
	const label = inert.createElement('span');
	label.setAttribute('class', 'picture-words');
	label.textContent = words === '' ? 'A picture' : words;
	const host = inert.createElement('span');
	host.setAttribute('class', 'picture-where');
	host.textContent = address === undefined ? `picture ${where}` : `picture on ${where}, not loaded`;
	box.append(label, ' ', host);
	return box;
}

/** A picture of the repository that cannot be shown: its words, and why. */
export function missingPicture(inert: Document, words: string, why: string): Element {
	const box = inert.createElement('span');
	box.setAttribute('class', 'picture-box missing');
	const label = inert.createElement('span');
	label.setAttribute('class', 'picture-words');
	label.textContent = words === '' ? 'A picture' : words;
	const reason = inert.createElement('span');
	reason.setAttribute('class', 'picture-where');
	reason.textContent = `not shown: ${why}`;
	box.append(label, ' ', reason);
	return box;
}
