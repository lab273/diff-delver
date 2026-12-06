/**
 * Markdown files drawn as GitHub shows them (DESIGN 8.4): which files are
 * Markdown, the two ways one is drawn, and the most of a side that is drawn
 * rendered.
 */
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';

/** Whether a file is Markdown, by its name: `.md` or `.markdown`, in any case. */
export function isMarkdownPath(path: string): boolean {
	const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
	return /.\.(md|markdown)$/.test(name);
}

/**
 * How a changed Markdown file is drawn, the same for every one on the page: its
 * lines, as any file's, or rendered, as GitHub shows it. Source comes first,
 * as the default, since ticks, comments and flags are on lines.
 */
export const MARKDOWN_VIEWS = ['source', 'rendered'] as const;
export type MarkdownView = (typeof MARKDOWN_VIEWS)[number];

/** The way's name, as its button shows it. */
export function markdownViewName(view: MarkdownView): string {
	switch (view) {
		case 'source':
			return 'Source';
		case 'rendered':
			return 'Rendered';
	}
}

/** The other way, which the `m` key switches to. */
export function otherMarkdownView(view: MarkdownView): MarkdownView {
	switch (view) {
		case 'source':
			return 'rendered';
		case 'rendered':
			return 'source';
	}
}

/** The largest side of a Markdown file drawn rendered: 1 MiB. */
export const MOST_MARKDOWN_BYTES: ByteSize = (() => {
	const size = parseByteSize(1024 * 1024);
	if (!size.ok) throw new RangeError('1 MiB is a byte size');
	return size.value;
})();
