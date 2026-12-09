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
import type { TokenKind } from '#lib/core/highlight/colour-run.ts';
import { fenceLines, fenceOf } from '#lib/core/markdown/fences.ts';
import {
	FOOTNOTE,
	FOOTNOTE_REFERENCE,
	footnoteDefinitionOf,
	footnoteReferenceOf
} from '#lib/core/markdown/footnotes.ts';
import { escapedRepoPath, type EscapedPath } from '#lib/core/path-bytes.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { wordDiff, wordTokens, type WordStep } from '#lib/core/diff/word-diff.ts';
import {
	pictureProblem,
	resolveMarkdownUrl,
	type HeadingSlugs
} from '#lib/core/markdown/markdown-url.ts';
import { safeHtml, type SafeHtml } from '#lib/core/safe-html.tiny.ts';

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
	/**
	 * The id of a footnote or a reference to one, by its name (`fn:…`,
	 * `fnref:…`), in the same space as the headings', or undefined where
	 * there is nothing to go to, as in a removed block.
	 */
	readonly footnoteId: ((name: string) => string) | undefined;
}

/** A run of colour on a line of code: from `start`, `length` characters, of a kind. */
export interface FenceRun {
	readonly start: number;
	readonly length: number;
	readonly kind: TokenKind;
}

/** Each line of a fenced code block's runs, by its index from 0; a line not there is plain. */
export type FenceRuns = ReadonlyMap<number, readonly FenceRun[]>;

/** Marks the page reads on what it drew, to answer a press. */
export const MARKS = {
	/** On a link to a file of the repository: its path in the escaped form, and the line. */
	file: 'data-file',
	line: 'data-line',
	/** On a link to a heading: the heading's id. */
	heading: 'data-heading',
	/** On a picture of the repository: its words, for when it cannot be shown. */
	picture: 'data-picture',
	/** On a fenced code block's `code`: its number in the side, by which `colourFences` colours it. */
	fence: 'data-fence',
	/** On a fenced code block's `code` once `colourFences` coloured it. */
	coloured: 'data-coloured'
} as const;

/**
 * What a block being drawn marks for drawing once it is sanitised: footnotes
 * and fenced code, each written as an element whose `lang` holds a word made
 * for this drawing and its place here. The file's own HTML cannot guess the
 * word, so it cannot pass for one of these.
 */
let marking: { readonly word: string; readonly tokens: Token[] } | undefined;

function marked(tag: string, token: Token, inside: string): string {
	if (marking === undefined) return inside;
	marking.tokens.push(token);
	return `<${tag} lang="${marking.word} ${String(marking.tokens.length - 1)}">${inside}</${tag}>`;
}

/** Text as HTML, as `marked` writes code. */
function escaped(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

const markdown = new Marked({ async: false, gfm: true, breaks: false }).use({
	extensions: [
		{
			name: FOOTNOTE_REFERENCE,
			renderer(token) {
				return marked('sup', token, '');
			}
		},
		{
			name: FOOTNOTE,
			renderer(token) {
				return marked('div', token, this.parser.parse(token.tokens ?? []));
			}
		},
		{
			name: 'code',
			renderer(token) {
				if (fenceOf(token) === undefined) return false;
				const text = String(Reflect.get(token, 'text')).replace(/\n$/, '');
				return `${marked('pre', token, `<code>${escaped(text)}\n</code>`)}\n`;
			}
		}
	]
});

/** A word that names this drawing's marks, which nothing in the file can know. */
function markingWord(): string {
	const values = globalThis.crypto.getRandomValues(new Uint32Array(4));
	return `marked-${[...values].map((n) => n.toString(36)).join('')}`;
}

/** Makes the renderer for a window, the page's or, in tests, one of their own. */
export function markdownRenderer(window: WindowLike & { readonly document: Document }) {
	const purify = createDOMPurify(window);
	/**
	 * A block drawn, and the ways back from its footnotes to their
	 * references, which `addBackLinks` adds once any words are marked, so
	 * they are never taken for words the block changed.
	 */
	const draw = (
		tokens: readonly Token[],
		context: RenderContext
	): { readonly body: HTMLElement; readonly addBackLinks: () => void } => {
		let html: string;
		const marks: { readonly word: string; readonly tokens: Token[] } = {
			word: markingWord(),
			tokens: []
		};
		marking = marks;
		try {
			html = markdown.parser([...tokens]);
		} catch {
			html = '';
		} finally {
			marking = undefined;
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
		const later = drawMarked(inert, body, context, marks);
		return {
			body,
			addBackLinks: () => {
				for (const add of later) add();
			}
		};
	};
	return {
		/** A block's HTML. */
		render: (tokens: readonly Token[], context: RenderContext): SafeHtml => {
			const { body, addBackLinks } = draw(tokens, context);
			addBackLinks();
			return safeHtml(body.innerHTML);
		},
		/**
		 * A block that took a removed block's place, with the words it added
		 * marked and the words removed shown where they were, and the words it
		 * changed, which `renderMarked` marks again; undefined when the two are
		 * too different to mark word by word.
		 */
		compareChanged: (
			before: { readonly tokens: readonly Token[]; readonly context: RenderContext },
			after: { readonly tokens: readonly Token[]; readonly context: RenderContext }
		): { readonly change: WordChange; readonly html: SafeHtml } | undefined => {
			const { body, addBackLinks } = draw(after.tokens, after.context);
			const change = wordChange(draw(before.tokens, before.context).body, body);
			if (change === undefined) return undefined;
			applyWords(change, body);
			addBackLinks();
			return { change, html: safeHtml(body.innerHTML) };
		},
		/** The block drawn again, as for other headings counted, with the words found before marked. */
		renderMarked: (
			tokens: readonly Token[],
			context: RenderContext,
			change: WordChange
		): SafeHtml | undefined => {
			const { body, addBackLinks } = draw(tokens, context);
			if (!applyWords(change, body)) return undefined;
			addBackLinks();
			return safeHtml(body.innerHTML);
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
	const steps = wordDiff(old, now, 'prose');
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

/** Classes of what is drawn for footnotes and fenced code, which the page's styles lay out. */
export const FOOTNOTE_CLASSES = {
	reference: 'footnote-ref',
	definition: 'footnote',
	number: 'footnote-number',
	body: 'footnote-body',
	back: 'footnote-back',
	code: 'fenced-code'
} as const;

/** A footnote's or a reference's name, made of its label so that no two are alike. */
function footnoteName(kind: 'fn' | 'fnref', key: string, occurrence = 1): string {
	const label = encodeURIComponent(key);
	return occurrence === 1 ? `${kind}:${label}` : `${kind}:${label}:${String(occurrence)}`;
}

/**
 * Draws what the block marked, once sanitised: a reference as its footnote's
 * number, a link to it; a footnote with its number and a way back to each
 * reference, which it gives back to be added later; and fenced code, marked
 * with its number for `colourFences`.
 */
function drawMarked(
	inert: Document,
	body: HTMLElement,
	context: RenderContext,
	marks: { readonly word: string; readonly tokens: readonly Token[] }
): (() => void)[] {
	const later: (() => void)[] = [];
	const prefix = `${marks.word} `;
	for (const element of body.querySelectorAll('[lang]')) {
		const lang = element.getAttribute('lang') ?? '';
		if (!lang.startsWith(prefix)) continue;
		element.removeAttribute('lang');
		const token = marks.tokens[Number(lang.slice(prefix.length))];
		if (token === undefined) continue;
		const reference = footnoteReferenceOf(token);
		if (reference !== undefined) {
			drawReference(inert, element, reference, context);
			continue;
		}
		const definition = footnoteDefinitionOf(token);
		if (definition !== undefined) {
			const backLinks = drawDefinition(inert, element, definition, context);
			if (backLinks !== undefined) later.push(backLinks);
			continue;
		}
		const fence = fenceOf(token);
		if (fence !== undefined) {
			const code = element.querySelector('code');
			if (code === null) continue;
			code.setAttribute('class', FOOTNOTE_CLASSES.code);
			code.setAttribute(MARKS.fence, String(fence.fence));
		}
	}
	return later;
}

function drawReference(
	inert: Document,
	element: Element,
	reference: { readonly key: string; readonly number: number; readonly occurrence: number },
	context: RenderContext
): void {
	element.setAttribute('class', FOOTNOTE_CLASSES.reference);
	const number = String(reference.number);
	if (context.footnoteId === undefined) {
		element.textContent = number;
		return;
	}
	// Within a link, as in `[see [^1]](…)`, a link of its own would be inside another: the number
	// alone is drawn, still the place its footnote's back-link goes to, so it takes the keyboard.
	if (element.closest('a') !== null) {
		element.setAttribute(
			'id',
			context.footnoteId(footnoteName('fnref', reference.key, reference.occurrence))
		);
		element.setAttribute('tabindex', '-1');
		element.textContent = number;
		return;
	}
	const target = context.footnoteId(footnoteName('fn', reference.key));
	const link = inert.createElement('a');
	link.setAttribute(
		'id',
		context.footnoteId(footnoteName('fnref', reference.key, reference.occurrence))
	);
	link.setAttribute('href', `#${target}`);
	link.setAttribute(MARKS.heading, target);
	link.setAttribute('aria-label', `Footnote ${number}`);
	link.textContent = number;
	element.append(link);
}

function drawDefinition(
	inert: Document,
	element: Element,
	definition: {
		readonly key: string;
		readonly number: number | undefined;
		readonly references: number;
	},
	context: RenderContext
): (() => void) | undefined {
	element.setAttribute('class', FOOTNOTE_CLASSES.definition);
	const inside = inert.createElement('div');
	inside.setAttribute('class', FOOTNOTE_CLASSES.body);
	inside.append(...element.childNodes);
	const number = inert.createElement('span');
	number.setAttribute('class', FOOTNOTE_CLASSES.number);
	number.textContent = definition.number === undefined ? '' : `${String(definition.number)}.`;
	element.append(number, inside);
	const footnoteId = context.footnoteId;
	if (footnoteId === undefined || definition.number === undefined) return undefined;
	const shown = definition.number;
	element.setAttribute('id', footnoteId(footnoteName('fn', definition.key)));
	element.setAttribute('tabindex', '-1');
	element.setAttribute('role', 'group');
	element.setAttribute('aria-label', `Footnote ${String(shown)}`);
	return () => {
		const last = inside.lastElementChild;
		const into = last?.tagName === 'P' ? last : inside.appendChild(inert.createElement('p'));
		for (let occurrence = 1; occurrence <= definition.references; occurrence += 1) {
			into.append(' ', backLink(inert, footnoteId, definition.key, shown, occurrence));
		}
	};
}

/** The way back from footnote `number` to its `occurrence`th reference. */
function backLink(
	inert: Document,
	footnoteId: (name: string) => string,
	key: string,
	number: number,
	occurrence: number
): Element {
	const target = footnoteId(footnoteName('fnref', key, occurrence));
	const back = inert.createElement('a');
	back.setAttribute('class', FOOTNOTE_CLASSES.back);
	back.setAttribute('href', `#${target}`);
	back.setAttribute(MARKS.heading, target);
	const which = occurrence === 1 ? String(number) : `${String(number)}-${String(occurrence)}`;
	back.setAttribute('aria-label', `Back to reference ${which}`);
	back.textContent = '↑';
	if (occurrence > 1) {
		const count = inert.createElement('sup');
		count.textContent = String(occurrence);
		back.append(count);
	}
	return back;
}

/**
 * Colours the fenced code drawn in `within`, in place, so nothing else drawn
 * there changes, as a `<details>` opened or a link with the keyboard: each
 * block's lines by `runsOf` its number, each run as text in an element of its
 * kind's class, while its text is still the block's own (code whose words are
 * marked stays plain), and back to plain text where `runsOf` gives none.
 */
export function colourFences(
	within: ParentNode,
	runsOf: (fence: number) => FenceRuns | undefined
): void {
	for (const code of within.querySelectorAll(`code[${MARKS.fence}]`)) {
		const runs = runsOf(Number(code.getAttribute(MARKS.fence)));
		const coloured = code.hasAttribute(MARKS.coloured);
		if (runs === undefined) {
			if (coloured) {
				code.replaceChildren(code.textContent);
				code.removeAttribute(MARKS.coloured);
			}
			continue;
		}
		if (coloured || code.childNodes.length !== 1 || code.firstChild?.nodeType !== TEXT_NODE)
			continue;
		colourCode(code, runs);
	}
}

const TEXT_NODE = 3;

function colourCode(code: Element, runs: FenceRuns): void {
	const document = code.ownerDocument;
	const lines = fenceLines(code.textContent);
	const fragment = document.createDocumentFragment();
	lines.forEach((line, index) => {
		let at = 0;
		for (const run of runs.get(index) ?? []) {
			if (run.start < at || run.start + run.length > line.length) continue;
			if (run.start > at) fragment.append(line.slice(at, run.start));
			const piece = document.createElement('span');
			piece.setAttribute('class', `code-${run.kind}`);
			piece.textContent = line.slice(run.start, run.start + run.length);
			fragment.append(piece);
			at = run.start + run.length;
		}
		fragment.append(`${line.slice(at)}\n`);
	});
	code.replaceChildren(fragment);
	code.setAttribute(MARKS.coloured, '');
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
